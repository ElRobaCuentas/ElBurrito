import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    AppState, PermissionsAndroid, Platform,
    Pressable, StyleSheet, Text, View,
    DeviceEventEmitter, Alert, Linking
} from 'react-native';
// T11: Importamos las nuevas funciones dinámicas y la base de datos
import { updateBusLocation, stopBusService } from '../services/firebase_service';
import auth from '@react-native-firebase/auth';
import BackgroundJob from 'react-native-background-actions';
import Geolocation from '@react-native-community/geolocation';
import MaterialCommunityIcons from 'react-native-vector-icons/MaterialCommunityIcons';
import { COLORS } from '../shared/theme/colors';
import { TYPOGRAPHY } from '../shared/theme/typography';
import crashlytics from '@react-native-firebase/crashlytics';
import type { PilotStart } from '../services/pilotTripAccess';
import { receiveRemoteStop, type StopOutcome } from '../services/remoteStop';
import { MonthlyDrivers } from './MonthlyDrivers';

type Props = {
    technical: {
        uid?: string;
        busId: string | null;
        resolveStart: () => Promise<PilotStart>;
        onLock: () => void;
    };
};

const sendLog = (text: string, type: 'info' | 'error' | 'success' | 'warning' = 'info') => {
    const timestamp = new Date().toLocaleTimeString();
    DeviceEventEmitter.emit('PRO_DEBUG_LOG', {
        id: Math.random(),
        t: `[${timestamp}] ${text}`,
        type
    });
};

// C3: Constantes del watchdog de reinicio automático
const PULSE_TIMEOUT_MS = 30000;
const WATCHDOG_INTERVAL_MS = 10000;

// T4.1: Heartbeat de presencia. Cuando el GPS no emite (bus quieto, sin
// superar distanceFilter), el heartbeat mantiene fresco el timestamp en RTDB
// escribiendo la última posición conocida. Menor que PULSE_TIMEOUT_MS para
// que el watchdog no interprete el bus estacionado como servicio muerto.
const HEARTBEAT_INTERVAL_MS = 8000;

// I07: autoridad del recorrido compartida entre montajes, no recursos del GPS.
const trackingIntent = {
    generation: 0,
    shouldRun: false,
    starting: null as number | null,
    restarting: null as number | null,
    stopping: null as number | null,
    stopFailed: false,
    sending: false,
    recoveryFailed: false,
    // I08: identidad fijada al validar INICIAR.
    run: null as {uid: string; busId: string} | null,
};
// Notifica solo a las pantallas montadas; las operaciones no retienen sus setters.
const publishTrackingState = () => {
    DeviceEventEmitter.emit('PRO_TRACKING_STATE');
    const receiver = remoteStopReceiver;
    if (receiver && !isCurrentRun(receiver.generation)) {
        remoteStopReceiver = null;
        const generation = trackingIntent.generation;
        receiver.close(() => trackingIntent.generation === generation &&
            (trackingIntent.run === receiver.run || trackingIntent.run === null));
    }
};
export const subscribeToTrackingState = (listener: () => void) => {
    const subscription = DeviceEventEmitter.addListener('PRO_TRACKING_STATE', listener);
    return () => subscription.remove();
};
export const isTrackingBusy = () => trackingIntent.shouldRun || trackingIntent.sending ||
    trackingIntent.starting !== null || trackingIntent.restarting !== null ||
    trackingIntent.stopping !== null || trackingIntent.stopFailed || BackgroundJob.isRunning();
const isCurrentRun = (generation: number) =>
    trackingIntent.shouldRun && trackingIntent.generation === generation;
let remoteStopReceiver: {
    generation: number;
    run: NonNullable<typeof trackingIntent.run>;
    close: ReturnType<typeof receiveRemoteStop>;
} | null = null;

interface LocationExecution {
    id: number;
    generation: number;
    cancelled: boolean;
    started: boolean;
    dispose?: () => void;
}
let nextLocationExecution = 0;
let currentLocationExecution: LocationExecution | null = null;
const disposeLocationExecution = (execution = currentLocationExecution) => {
    if (!execution) return;
    execution.cancelled = true;
    execution.dispose?.();
    if (currentLocationExecution === execution) currentLocationExecution = null;
};

// Solo serializa llamadas al servicio; nunca espera escrituras Firebase.
let backgroundTransition: Promise<void> = Promise.resolve();
const runBackgroundTransition = <T,>(operation: () => Promise<T>): Promise<T> => {
    const result = backgroundTransition.then(operation);
    backgroundTransition = result.then(() => undefined, () => undefined);
    return result;
};

const locationTask = async (taskDataArguments: any) => {
    // T11: Rescatamos también el busId inyectado
    const { busId, executionId } = taskDataArguments;

    // El wrapper termina su envoltura con BackgroundJob.stop(). Resolver aquí
    // al limpiar dispararía otro stop global que podría alcanzar al sucesor.
    return new Promise<void>(() => {
        const execution = currentLocationExecution;
        if (!execution || execution.id !== executionId || execution.cancelled ||
            execution.dispose || !isCurrentRun(execution.generation)) return;
        const isActive = () => !execution.cancelled &&
            currentLocationExecution === execution && isCurrentRun(execution.generation);
        let watchId: number | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;
        let keepAlive: ReturnType<typeof setInterval> | undefined;
        let disposed = false;

        // T4.1: Última posición conocida y último intento de escritura a RTDB.
        // lastWriteAt se fija al INTENTAR escribir (antes del await) y se
        // resetea en fallo, para que el heartbeat no descarte fuegos ni
        // duplique escrituras cuando el GPS ya emitió hace poco.
        let lastLocation: { latitude: number; longitude: number; heading: number; speed: number } | null = null;
        let lastWriteAt = 0;

        execution.dispose = () => {
            if (disposed) return;
            disposed = true;
            execution.cancelled = true;
            if (heartbeat !== undefined) clearInterval(heartbeat);
            if (keepAlive !== undefined) clearInterval(keepAlive);
            lastLocation = null;
            if (currentLocationExecution === execution) currentLocationExecution = null;
            if (watchId !== undefined) {
                const id = watchId;
                watchId = undefined;
                try {
                    Geolocation.clearWatch(id);
                } catch (err: any) {
                    sendLog(`❌ Error liberando observador GPS: ${err.message}`, "error");
                }
            }
            sendLog("Limpieza local de recursos GPS procesada", "info");
        };
        sendLog("Preparando seguimiento GPS", "info");

        // T4.1: Única ruta de escritura a RTDB. Tanto el callback del GPS como
        // el heartbeat pasan por aquí para no divergir (una sola
        // responsabilidad de escribir en Firebase).
        const writeLocation = async (coords: { latitude: number; longitude: number; heading: number; speed: number }) => {
            if (!isActive()) return false;
            try {
                // T4.1: lastWriteAt se fija ANTES del await (instante del intento).
                // Antes se fijaba tras el éxito: el siguiente fuego del heartbeat
                // (~8004 ms después) quedaba por debajo de HEARTBEAT_INTERVAL_MS y
                // se descartaba → patrón real escribir → saltar → escribir (≈16 s).
                lastWriteAt = Date.now();
                // T11: Usamos updateBusLocation con la placa dinámica
                const ok = await updateBusLocation(busId, {
                    ...coords,
                    timestamp: Date.now(),
                });
                if (!isActive()) return false;
                if (!ok) {
                    sendLog("❌ FALLO FIREBASE: no se pudo actualizar la ubicación", "error");
                    return false;
                }
                return true;
            } catch (err: any) {
                if (!isActive()) return false;
                // T4.1: El intento fallido no cuenta como escritura reciente:
                // se resetea para que el próximo fuego del heartbeat reintente
                // (≈8 s), sin cola ni escrituras duplicadas.
                lastWriteAt = 0;
                sendLog(`❌ FALLO FIREBASE: ${err.message}`, "error");
                return false;
            }
        };

        watchId = Geolocation.watchPosition(
            async (position) => {
                if (!isActive()) return;
                const { latitude, longitude, heading, speed } = position.coords;
                const coords = {
                    latitude,
                    longitude,
                    heading: heading ?? 0,
                    speed: speed ?? 0,
                };
                lastLocation = coords;
                // C3: Pulso de vida hacia la UI (mismo canal que el debug panel)
                DeviceEventEmitter.emit('PRO_LOCATION_PULSE', { ts: Date.now() });
                sendLog(`GPS recibido: ${latitude.toFixed(5)}, ${longitude.toFixed(5)}`, "info");

                sendLog("Publicación de ubicación solicitada");
                const ok = await writeLocation(coords);
                if (ok && isActive()) {
                    sendLog("Publicación de ubicación confirmada", "success");
                }
            },
            (err) => {
                if (!isActive()) return;
                sendLog(`❌ FALLO GPS: ${err.message}`, "error");
            },
            {
                enableHighAccuracy: true,
                distanceFilter: 2, 
                interval: 3000,    
                fastestInterval: 2000, 
            }
        );

        // T4.1: Heartbeat de presencia. Mantiene fresco el timestamp en RTDB
        // cuando el GPS no emite (bus quieto, sin superar distanceFilter).
        // Escribe la última posición conocida solo si no hubo otra escritura
        // reciente, para no duplicar el trabajo del GPS.
        heartbeat = setInterval(() => {
            if (!isActive()) return;
            if (!lastLocation) {
                return;
            }
            if (Date.now() - lastWriteAt < HEARTBEAT_INTERVAL_MS) {
                return;
            }
            // C3: El pulso también vale como señal de vida hacia la UI,
            // aunque la escritura falle (sin red, por ejemplo).
            DeviceEventEmitter.emit('PRO_LOCATION_PULSE', { ts: Date.now() });
            sendLog(`HEARTBEAT: ${lastLocation.latitude.toFixed(5)}, ${lastLocation.longitude.toFixed(5)}`, "info");
            writeLocation(lastLocation);
        }, HEARTBEAT_INTERVAL_MS);

        keepAlive = setInterval(() => {
            // El wrapper no fija isRunning hasta confirmar el inicio nativo.
            if (!isActive() || (execution.started && !BackgroundJob.isRunning())) {
                execution.dispose?.();
            }
        }, 1000);
    });
};

// T11: Agregamos busId a las opciones
const getBackgroundOptions = (uid: string, busId: string, executionId: number) => ({
    taskName: 'BurritoTracker',
    taskTitle: `El Bus ${busId} está en ruta`,
    taskDesc: 'Transmitiendo ubicación...',
    taskIcon: { name: 'ic_launcher', type: 'mipmap' },
    color: '#2060cd',
    parameters: { uidChofer: uid, busId, executionId },
    ongoing: true,
    foregroundServiceType: ['location' as const],
});

const requestAllPermissions = async (): Promise<boolean> => {
    if (Platform.OS === 'android' && Platform.Version >= 33) {
        sendLog("Solicitando permiso de notificaciones");
        const notifGranted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (notifGranted !== PermissionsAndroid.RESULTS.GRANTED) {
            sendLog("❌ NOTIFICACIONES DENEGADAS", "error");
            Alert.alert("Permiso crítico denegado", "Sin notificaciones, el rastreo se detiene en segundo plano.", [
                { text: "Cancelar", style: "cancel" },
                { text: "Abrir Ajustes", onPress: () => Linking.openSettings() }
            ]);
            return false;
        }
    }
    const fineGranted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
    if (fineGranted !== PermissionsAndroid.RESULTS.GRANTED) {
        sendLog("❌ PERMISO GPS DENEGADO", "error");
        return false;
    }
    const bgGranted = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION);
    if (bgGranted !== PermissionsAndroid.RESULTS.GRANTED) {
        sendLog("❌ PERMISO SEGUNDO PLANO DENEGADO", "error");
        return false;
    }
    return true;
};

const stopProcess = async (): Promise<StopOutcome | undefined> => {
    if (trackingIntent.stopping !== null) return;
    // Una pulsación ya atendida no vuelve a emitir la parada remota pendiente.
    if (!trackingIntent.shouldRun && !trackingIntent.stopFailed && !BackgroundJob.isRunning()) return;
    // Capturar antes del primer await; el estado de la pantalla no decide qué bus detener.
    const run = trackingIntent.run;
    // Prioridad de DETENER: invalida antes del primer await, incluso permisos.
    const generation = ++trackingIntent.generation;
    trackingIntent.shouldRun = false;
    trackingIntent.starting = null;
    trackingIntent.restarting = null;
    trackingIntent.stopping = generation;
    publishTrackingState();
    sendLog("Deteniendo proceso...");
    disposeLocationExecution();
    try {
        try {
            await runBackgroundTransition(() => BackgroundJob.stop());
        } catch (e: any) {
            trackingIntent.stopFailed = true;
            publishTrackingState();
            sendLog(`❌ PARADA LOCAL NO CONFIRMADA: ${e.message}. Reintenta DETENER.`, "error");
            return {localStopped: false};
        }
        let publication: Promise<boolean> | null = null;
        if (run) {
            const label = `operación ${generation}, bus ${run.busId}`;
            const reportRemote = (ok: boolean, error?: unknown) => {
                const previous = trackingIntent.generation !== generation ? ' — operación anterior' : '';
                sendLog(
                    `${ok ? '✅ PARADA REMOTA CONFIRMADA' : '❌ PARADA REMOTA FALLIDA'} (${label})${previous}${error ? `: ${String(error)}` : ''}`,
                    ok ? 'success' : 'error'
                );
            };
            sendLog(`PARADA REMOTA PENDIENTE (${label}): solicitando isActive:false`);
            try {
                // Se invoca antes de liberar INICIAR. El ACK observa esta misma promesa.
                publication = stopBusService(run.busId).then(
                    ok => { reportRemote(ok); return ok; },
                    error => { reportRemote(false, error); return false; }
                );
            } catch (error) {
                reportRemote(false, error);
                publication = Promise.resolve(false);
            }
        }
        // Solo la parada local confirmada libera la identidad; el ACK remoto no la modifica.
        trackingIntent.run = null;
        trackingIntent.stopFailed = false;
        trackingIntent.sending = false;
        publishTrackingState();
        sendLog("PARADA LOCAL COMPLETADA", "success");
        return {localStopped: true, publication};
    } finally {
        if (trackingIntent.stopping === generation) {
            trackingIntent.stopping = null;
            publishTrackingState();
        }
    }
};

export const SendCoordinates = ({ technical }: Props) => {
    const [isSending, setIsSending] = useState(trackingIntent.sending);
    const [isStarting, setIsStarting] = useState(trackingIntent.starting !== null || trackingIntent.restarting !== null);
    const [isStopping, setIsStopping] = useState(trackingIntent.stopping !== null);
    const [stopFailed, setStopFailed] = useState(trackingIntent.stopFailed);
    
    // C3: Estado del watchdog de reinicio automático
    const lastPulseRef = useRef(0);
    const [recoveryFailed, setRecoveryFailed] = useState(trackingIntent.recoveryFailed);
    
    const technicalUidRef = useRef(technical?.uid);
    technicalUidRef.current = technical?.uid;

    useEffect(() => {
        // C3: La UI escucha el pulso del motor para conocer la última posición enviada
        const pulseSubscription = DeviceEventEmitter.addListener('PRO_LOCATION_PULSE', (payload: { ts: number }) => {
            lastPulseRef.current = payload.ts;
        });
        const syncTrackingState = () => {
            setIsSending(trackingIntent.sending);
            setIsStarting(trackingIntent.starting !== null || trackingIntent.restarting !== null);
            setIsStopping(trackingIntent.stopping !== null);
            setStopFailed(trackingIntent.stopFailed);
            setRecoveryFailed(trackingIntent.recoveryFailed);
            // Un inicio que termina tras remontar también inicializa el reloj
            // del watchdog de la pantalla nueva, no el ref del componente viejo.
            if (trackingIntent.sending && trackingIntent.shouldRun) lastPulseRef.current = Date.now();
        };
        const trackingSubscription = DeviceEventEmitter.addListener('PRO_TRACKING_STATE', syncTrackingState);
        syncTrackingState();

        const appStateSub = AppState.addEventListener('change', (state) => {
            sendLog(state === 'active' ? 'App en primer plano' :
                state === 'background' ? 'App en segundo plano' :
                state === 'inactive' ? 'App inactiva' : `Estado de la app: ${state}`);
        });

        // C4.7: Al re-montar, si el servicio sigue activo se restaura el estado visual.
        // Los listeners restauran el estado del motor sin consultar Firebase.
        // isRunning() conserva true cuando el
        // proceso y el singleton JS sobrevivieron al cierre de la app.
        if (trackingIntent.shouldRun && trackingIntent.sending &&
            trackingIntent.starting === null && trackingIntent.restarting === null && BackgroundJob.isRunning()) {
            lastPulseRef.current = Date.now();
            sendLog("Recorrido restaurado: el servicio seguía activo en segundo plano", "success");
        }

        return () => {
            pulseSubscription.remove();
            trackingSubscription.remove();
            appStateSub.remove();
        };
    }, []);

    // C3: Arranca el BackgroundJob (usado por INICIAR y por el reinicio automático)
    const startBackgroundJob = useCallback(async (generation: number) => {
        const run = trackingIntent.run;
        if (!run || !isCurrentRun(generation)) return false;
        return runBackgroundTransition(async () => {
            if (!isCurrentRun(generation)) return false;
            disposeLocationExecution();
            const execution: LocationExecution = {
                id: ++nextLocationExecution, generation, cancelled: false, started: false,
            };
            currentLocationExecution = execution;
            lastPulseRef.current = Date.now();
            // T11: Inyectamos la identidad técnica y el busId al servicio.
            const options = getBackgroundOptions(run.uid, run.busId, execution.id);
            try {
                await BackgroundJob.start(locationTask, options);
            } catch (error) {
                disposeLocationExecution(execution);
                throw error;
            }
            // DETENER ya dejó su stop detrás de este start en la misma exclusión.
            if (!isCurrentRun(generation)) {
                disposeLocationExecution(execution);
                return false;
            }
            execution.started = true;
            trackingIntent.sending = true;
            trackingIntent.recoveryFailed = false;
            publishTrackingState();
            sendLog(`Servicio Android iniciado · bus ${run.busId}`, "success");
            return true;
        });
    }, []);

    // C3: Detecta que el motor se detuvo en silencio y lo reinicia
    const restartBackgroundJob = useCallback(async (generation: number) => {
        if (!isCurrentRun(generation) || trackingIntent.starting !== null ||
            trackingIntent.restarting !== null || trackingIntent.stopping !== null) return;
        trackingIntent.restarting = generation;
        publishTrackingState();
        sendLog("⚠️ Motor sin pulsos: intentando reiniciar el servicio...", "warning");
        try {
            await runBackgroundTransition(async () => {
                if (!isCurrentRun(generation)) return;
                disposeLocationExecution();
                try {
                    await BackgroundJob.stop();
                } catch (e: any) {
                    if (isCurrentRun(generation)) {
                        sendLog(`❌ Error deteniendo servicio previo: ${e.message}`, "error");
                    }
                }
            });
            if (!isCurrentRun(generation)) return;
            const started = await startBackgroundJob(generation);
            if (started && isCurrentRun(generation)) {
                sendLog("Servicio Android reiniciado", "success");
            }
        } catch (e: any) {
            if (!isCurrentRun(generation)) return;
            trackingIntent.shouldRun = false;
            trackingIntent.sending = false;
            trackingIntent.recoveryFailed = true;
            publishTrackingState();
            sendLog(`❌ NO SE PUDO REINICIAR: ${e.message}`, "error");
            crashlytics().recordError(e, 'restartBackgroundJob');
            Alert.alert(
                "Tracking detenido",
                "El envío de ubicación se detuvo y no pudo recuperarse automáticamente. Presiona INICIAR para reintentar."
            );
        } finally {
            if (trackingIntent.restarting === generation) {
                trackingIntent.restarting = null;
                publishTrackingState();
            }
        }
    }, [startBackgroundJob]);

    // C3: Watchdog que vigila los pulsos del motor mientras el recorrido está activo
    useEffect(() => {
        if (!isSending) return;
        const generation = trackingIntent.generation;
        const watchdog = setInterval(() => {
            if (!isCurrentRun(generation) || trackingIntent.starting !== null ||
                trackingIntent.restarting !== null || trackingIntent.stopping !== null) return;
            if (Date.now() - lastPulseRef.current > PULSE_TIMEOUT_MS) {
                restartBackgroundJob(generation);
            }
        }, WATCHDOG_INTERVAL_MS);
        return () => clearInterval(watchdog);
    }, [isSending, restartBackgroundJob]);

    const startProcess = async () => {
        if (trackingIntent.starting !== null || trackingIntent.restarting !== null ||
            trackingIntent.stopping !== null || trackingIntent.stopFailed || BackgroundJob.isRunning()) return;
        const uid = technical?.uid;
        const sameTechnicalSession = () => Boolean(uid && technicalUidRef.current === uid && auth().currentUser?.uid === uid);
        if (technical && !sameTechnicalSession()) return;

        const generation = ++trackingIntent.generation;
        trackingIntent.shouldRun = true;
        trackingIntent.starting = generation;
        publishTrackingState();

        sendLog("Inicio solicitado", "info");

        try {
            const permisosOk = await requestAllPermissions();
            if (!isCurrentRun(generation)) return;
            if (!permisosOk) {
                trackingIntent.shouldRun = false;
                return;
            }

            if (technical) {
                if (!uid || !sameTechnicalSession()) {
                    trackingIntent.shouldRun = false;
                    return;
                }
                const result = await technical.resolveStart();
                if (!isCurrentRun(generation)) return;
                if ('problem' in result) {
                    trackingIntent.shouldRun = false;
                    Alert.alert('No se pudo iniciar', result.problem === 'denied'
                        ? 'El teléfono no está autorizado.' : result.problem === 'invalid-bus'
                            ? 'No hay un bus operativo válido. Comunícate con la oficina.'
                            : 'No se pudo verificar el bus operativo. Revisa la conexión y vuelve a intentarlo.');
                    return;
                }
                if (!sameTechnicalSession()) {
                    trackingIntent.shouldRun = false;
                    return;
                }
                if (result.offline) sendLog('Inicio sin conexión con la última placa verificada hoy.', 'warning');
                // El parámetro histórico del servicio identifica al dispositivo, nunca al conductor visual.
                const run = {uid, busId: result.busId};
                trackingIntent.run = run;
                sendLog("Iniciando servicio Android");
                if (await startBackgroundJob(generation)) {
                    // Solo INICIAR abre el canal. La recuperación reutiliza la generación.
                    Promise.resolve().then(() => {
                        const isCurrent = () => isCurrentRun(generation) && trackingIntent.run === run;
                        if (isCurrent()) {
                            const close = receiveRemoteStop({run, isCurrent, stop: stopProcess});
                            remoteStopReceiver = {run, generation, close};
                        }
                    }).catch(() => {});
                }
                return;
            }

        } catch (e: any) {
            if (!isCurrentRun(generation)) return;
            trackingIntent.shouldRun = false;
            sendLog(`❌ Error al iniciar: ${e.message}`, "error");
            crashlytics().recordError(e, 'startProcess');
        } finally {
            if (trackingIntent.starting === generation) {
                trackingIntent.starting = null;
                publishTrackingState();
            }
        }
    };

    const hasTrackingControls = isSending || isStarting || isStopping || stopFailed || isTrackingBusy();
    const trackingActive = isSending && !isStarting && !isStopping && !stopFailed;
    const showStopFailure = stopFailed && !isStopping;
    const displayedBusId = hasTrackingControls && trackingIntent.run ? trackingIntent.run.busId : technical.busId;

    return (
            <View style={styles.technicalLayout}>
                <View>
                    <View style={[styles.statusSection, showStopFailure && styles.statusSectionError]}>
                        <View style={[styles.statusDot, showStopFailure ? styles.statusDotError : trackingActive ? styles.statusDotActive : styles.statusDotInactive]} />
                        <Text style={[styles.statusText, showStopFailure ? styles.statusTextError : trackingActive ? styles.statusTextActive : styles.statusTextInactive]}>
                            {isStopping ? 'Deteniendo…' : stopFailed ? 'No se pudo completar la detención' : isStarting ? 'Iniciando…' : isSending ? 'Servicio de ubicación activo' : 'Detenido'}
                        </Text>
                    </View>
                    <Text style={styles.operatingPlate}>{displayedBusId || 'Por verificar'}</Text>
                </View>
                <View style={styles.technicalDrivers}>
                    {technical.uid && <MonthlyDrivers key={technical.uid} active={hasTrackingControls} />}
                </View>
                <View style={styles.technicalActions}>
                    {recoveryFailed && <Text style={styles.errorText}>El envío de ubicación se detuvo y no pudo recuperarse automáticamente. Presiona INICIAR para reintentar.</Text>}
                    {hasTrackingControls ? (
                        <Pressable onPress={stopProcess} style={[styles.btnStop, styles.btnStopSecondary]} accessibilityLabel="DETENER RECORRIDO">
                            <MaterialCommunityIcons name="stop" size={20} color={COLORS.danger} style={styles.btnIcon} accessible={false} />
                            <Text style={styles.btnStopSecondaryText}>DETENER RECORRIDO</Text>
                        </Pressable>
                    ) : technical.uid ? <>
                        <Pressable onPress={startProcess} style={[styles.btnStart, styles.technicalStart]} accessibilityLabel="INICIAR RECORRIDO">
                            <MaterialCommunityIcons name="play" size={20} color="#06283D" style={styles.btnIcon} accessible={false} />
                            <Text style={[styles.btnText, styles.btnTextStart]}>INICIAR RECORRIDO</Text>
                        </Pressable>
                        <Pressable onPress={technical.onLock} style={[styles.btnLogout, styles.technicalLock]} accessibilityLabel="BLOQUEAR APP">
                            <MaterialCommunityIcons name="lock-outline" size={20} color={COLORS.textMuted} style={styles.btnIcon} accessible={false} />
                            <Text style={styles.btnLogoutText}>BLOQUEAR APP</Text>
                        </Pressable>
                    </> : null}
                </View>
            </View>
    );
};

const styles = StyleSheet.create({
    technicalLayout: {flex: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 24, backgroundColor: COLORS.surface},
    technicalDrivers: {flexShrink: 1, minHeight: 0},
    technicalActions: {paddingTop: 12},
    technicalStart: {minHeight: 72},
    technicalLock: {minHeight: 56},
    operatingPlate: {
        fontFamily: TYPOGRAPHY.primary.bold,
        fontSize: 30,
        color: COLORS.textTitle,
        textAlign: 'center',
        marginBottom: 20,
    },
    btnStopSecondary: {
        alignSelf: 'center',
        minHeight: 52,
        paddingHorizontal: 22,
        paddingVertical: 12,
        marginTop: 20,
        backgroundColor: COLORS.white,
        borderWidth: 1,
        borderColor: COLORS.danger,
        elevation: 0,
    },
    btnStopSecondaryText: {fontFamily: TYPOGRAPHY.primary.bold, fontSize: 16, color: COLORS.danger},
    container: {
        flex: 1,
        backgroundColor: COLORS.surface,
    },
    scrollContent: {
        flexGrow: 1,
        paddingHorizontal: 24,
        paddingVertical: 24,
    },
    loadingContainer: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    loadingText: {
        marginTop: 12,
        fontFamily: TYPOGRAPHY.primary.medium,
        fontSize: 15,
        color: COLORS.textMuted,
    },
    statusSection: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        alignSelf: 'center',
        maxWidth: '100%',
        paddingHorizontal: 8,
        marginBottom: 20,
    },
    statusSectionError: {
        backgroundColor: COLORS.dangerSoft,
        borderWidth: 1,
        borderColor: COLORS.danger,
        borderRadius: 10,
        paddingVertical: 10,
        paddingHorizontal: 14,
    },
    statusDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        marginRight: 8,
        flexShrink: 0,
    },
    statusDotActive: {
        backgroundColor: COLORS.success,
    },
    statusDotInactive: {
        backgroundColor: '#757575',
    },
    statusDotError: {
        backgroundColor: COLORS.danger,
    },
    statusText: {
        fontFamily: TYPOGRAPHY.primary.semiBold,
        fontSize: 18,
        lineHeight: 24,
        textAlign: 'center',
        flexShrink: 1,
    },
    statusTextActive: {
        color: COLORS.success,
    },
    statusTextInactive: {
        color: COLORS.textMuted,
    },
    statusTextError: {
        color: COLORS.danger,
    },
    infoCard: {
        backgroundColor: COLORS.white,
        borderRadius: 14,
        padding: 18,
        marginBottom: 16,
        borderWidth: 1,
        borderColor: COLORS.border,
        elevation: 1,
        shadowColor: COLORS.shadow,
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.06,
        shadowRadius: 3,
    },
    cardHeader: {
        marginBottom: 12,
        paddingBottom: 10,
        borderBottomWidth: 1,
        borderBottomColor: COLORS.border,
    },
    cardTitle: {
        fontFamily: TYPOGRAPHY.primary.semiBold,
        fontSize: 15,
        color: COLORS.brandDeep,
    },
    infoRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        paddingVertical: 10,
    },
    infoRowStacked: {
        flexDirection: 'column',
        alignItems: 'stretch',
    },
    infoLabel: {
        flexShrink: 0,
        marginRight: 12,
        fontFamily: TYPOGRAPHY.primary.medium,
        fontSize: 13,
        lineHeight: 18,
        color: COLORS.textMuted,
    },
    infoLabelStacked: {
        marginRight: 0,
        marginBottom: 4,
    },
    infoValue: {
        flexShrink: 1,
        textAlign: 'right',
        fontFamily: TYPOGRAPHY.primary.semiBold,
        fontSize: 15,
        lineHeight: 21,
        color: COLORS.textTitle,
    },
    infoValueStacked: {
        textAlign: 'left',
    },
    infoValueMuted: {
        color: COLORS.textMuted,
        fontFamily: TYPOGRAPHY.primary.regular,
    },
    divider: {
        height: 1,
        backgroundColor: COLORS.surface,
        marginVertical: 2,
    },
    errorText: {
        color: COLORS.danger,
        textAlign: 'center',
        marginBottom: 16,
        fontFamily: TYPOGRAPHY.primary.medium,
        fontSize: 13,
        lineHeight: 18,
    },
    // C4.3: Tarjeta visible cuando se agotan los reintentos de carga de asignación
    errorCard: {
        alignItems: 'center',
        marginVertical: 24,
        padding: 20,
        borderRadius: 12,
        backgroundColor: COLORS.dangerSoft,
        borderWidth: 1,
        borderColor: COLORS.danger,
    },
    errorTitle: {
        color: COLORS.danger,
        fontFamily: TYPOGRAPHY.primary.bold,
        fontSize: 16,
        textAlign: 'center',
        marginBottom: 8,
    },
    errorSubtitle: {
        color: COLORS.textMuted,
        fontFamily: TYPOGRAPHY.primary.medium,
        fontSize: 13,
        textAlign: 'center',
        lineHeight: 18,
        marginBottom: 16,
    },
    btnStart: {
        backgroundColor: COLORS.primary,
        flexDirection: 'row',
        justifyContent: 'center',
        borderRadius: 12,
        paddingVertical: 16,
        alignItems: 'center',
        marginBottom: 12,
        elevation: 2,
        shadowColor: COLORS.shadow,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.12,
        shadowRadius: 4,
    },
    btnStop: {
        backgroundColor: COLORS.danger,
        flexDirection: 'row',
        justifyContent: 'center',
        borderRadius: 12,
        paddingVertical: 16,
        alignItems: 'center',
        marginBottom: 12,
        elevation: 2,
        shadowColor: COLORS.shadow,
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.12,
        shadowRadius: 4,
    },
    btnLogout: {
        backgroundColor: COLORS.white,
        borderWidth: 1,
        borderColor: COLORS.border,
        flexDirection: 'row',
        justifyContent: 'center',
        borderRadius: 12,
        paddingVertical: 14,
        alignItems: 'center',
        marginBottom: 12,
    },
    btnDisabled: {
        opacity: 0.5,
    },
    btnText: {
        color: COLORS.white,
        fontFamily: TYPOGRAPHY.primary.bold,
        fontSize: 16,
    },
    btnTextStart: {
        color: '#06283D',
    },
    btnIcon: {
        marginRight: 8,
    },
    btnLogoutText: {
        color: COLORS.textMuted,
        fontFamily: TYPOGRAPHY.primary.bold,
        fontSize: 16,
    },
    debugSection: {
        marginTop: 16,
    },
    debugCard: {
        backgroundColor: COLORS.white,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: COLORS.border,
        overflow: 'hidden',
        elevation: 1,
        shadowColor: COLORS.shadow,
        shadowOffset: { width: 0, height: 1 },
        shadowOpacity: 0.06,
        shadowRadius: 3,
    },
    debugToggle: {
        minHeight: 48,
        justifyContent: 'center',
        flexDirection: 'row',
        paddingVertical: 12,
        paddingHorizontal: 16,
        alignItems: 'center',
    },
    debugToggleText: {
        fontFamily: TYPOGRAPHY.primary.medium,
        fontSize: 14,
        color: COLORS.brandDeep,
    },
    debugChevron: {
        marginLeft: 6,
    },
    debugContainer: {
        paddingHorizontal: 12,
        paddingBottom: 12,
    },
    debugHistoryNote: {
        fontFamily: TYPOGRAPHY.primary.regular,
        fontSize: 12,
        lineHeight: 18,
        color: COLORS.textMuted,
        marginBottom: 8,
    },
    debugReadingToggle: {
        minHeight: 48,
        justifyContent: 'center',
        alignItems: 'center',
    },
    debugEmptyText: {
        paddingVertical: 8,
        fontFamily: TYPOGRAPHY.primary.medium,
        fontSize: 13,
        lineHeight: 18,
        color: COLORS.textMuted,
        textAlign: 'center',
    },
    logEntry: {
        paddingVertical: 8,
        paddingHorizontal: 12,
        borderRadius: 6,
        marginBottom: 6,
    },
    logEntryInfo: {
        backgroundColor: COLORS.surface,
    },
    logEntrySuccess: {
        backgroundColor: COLORS.successSoft,
    },
    logEntryError: {
        backgroundColor: COLORS.dangerSoft,
    },
    logEntryWarning: {
        backgroundColor: COLORS.warningSoft,
    },
    logText: {
        flexShrink: 1,
        fontFamily: 'monospace',
        fontSize: 13,
        lineHeight: 18,
    },
    logTextInfo: {
        color: COLORS.textMuted,
    },
    logTextSuccess: {
        color: COLORS.success,
    },
    logTextError: {
        color: '#C62828',
    },
    logTextWarning: {
        color: '#795400',
    },
});
