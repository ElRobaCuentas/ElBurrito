# Arquitectura: ciclo de tracking y límites

[Volver al documento principal](overview.md).

## 8. Ciclo de Vida del Tracking

### 8.1 Acceso y bus operativo

El [acceso técnico y el PIN](flows.md#57-autenticación-y-publicación-de-piloto) habilitan la pantalla de operación. Sin placa verificada muestra «Por verificar». Un teléfono desbloqueado y sin recorrido ofrece INICIAR RECORRIDO y BLOQUEAR APP. Mientras inicia, envía, recupera el servicio, detiene o tiene una parada fallida, conserva DETENER RECORRIDO aunque el acceso técnico se invalide. La placa se vuelve a comprobar al iniciar.

### 8.2 Secuencia de INICIAR

1. Se comprueba que no haya inicio, reinicio, parada o parada fallida en curso,
   y que el servicio no esté ya activo.
2. Se incrementa la generación, se marca `shouldRun=true` y `starting` con esa
   generación.
3. Se solicitan permisos en este orden exacto: `POST_NOTIFICATIONS` (API 33+),
   `ACCESS_FINE_LOCATION` y `ACCESS_BACKGROUND_LOCATION`. Cada denegación
   devuelve temprano.
4. Se revalida la sesión técnica y se resuelve `/busOperativo`. Una denegación o placa inválida bloquea el inicio; una caída de red solo admite el respaldo de §8.6.
5. Se comprueban nuevamente la sesión y la generación; se fija `trackingIntent.run = { uid, busId }` y se inicia el `BackgroundJob` con las opciones de §9.1.

La revalidación ocurre **después** de los permisos y **antes** de arrancar el
servicio. No se reordena esa secuencia.

### 8.3 GPS, heartbeat y watchdog

`locationTask` ejecuta `Geolocation.watchPosition` con `enableHighAccuracy`,
`distanceFilter:2`, `interval:3000` y `fastestInterval:2000`. El callback
guarda la última posición, emite el pulso local y llama a `writeLocation()`.

`writeLocation()` usa `updateBusLocation(busId, {...coords, timestamp:
Date.now()})`. Fija `lastWriteAt` antes del `await`, para que el heartbeat no se
salte fuegos ni duplique escrituras; en fallo lo reinicia para permitir el
siguiente intento. `timestamp` es el instante del intento de publicación, no el
del fix GPS. Con bus quieto, el heartbeat refresca ese timestamp.

El heartbeat corre cada 8 s dentro del mismo `locationTask`. Solo escribe si ya
hay una `lastLocation` y si pasaron al menos 8 s desde el último intento. Emite
el pulso antes de escribir, incluso si la escritura falla, y no abre una segunda
ruta de escritura. Un `keepAlive` de 1 s verifica que el servicio siga en
ejecución y limpia la ejecución si dejó de estarlo.

El watchdog es un efecto de la pantalla, no del servicio. Se activa mientras
`isSending` es verdadero, revisa cada 10 s y reinicia si pasaron más de 30 s sin
pulso. Antes de reiniciar exige intención/generación vigente y ausencia de
inicio, reinicio o parada en curso. Si el reinicio falla, detiene la UI, emite
un Alert y deja un banner persistente.

El watchdog solo puede actuar mientras la pantalla y el proceso JavaScript
sigan vivos. Al desmontar la pantalla se elimina su intervalo y sus listeners,
pero el motor GPS puede continuar en el foreground service. Al remontar, la UI
restaura el estado si `shouldRun`, `sending` y `BackgroundJob.isRunning()`
siguen vigentes; el watchdog nuevo empieza con un reloj nuevo. No es una
garantía de supervivencia del proceso ni cubre un kill del sistema operativo.

### 8.4 DETENER

DETENER captura la identidad del recorrido antes del primer `await`, invalida
la intención/generación, limpia los recursos locales y serializa la parada
nativa con las demás transiciones.

- Si `BackgroundJob.stop()` falla, la parada local no está confirmada: se
  bloquea INICIAR y se permite reintentar DETENER.
- Si la parada nativa tiene éxito, se solicita `stopBusService(run.busId)`
  (`isActive:false`) antes de liberar INICIAR, sin esperar la confirmación
  remota.
- El resultado de la operación remota solo informa diagnóstico. Un ACK antiguo
  no reescribe el estado local ni cambia la identidad del recorrido nuevo.
- `trackingIntent.run` se libera cuando la parada local se confirma; el
  resultado remoto no decide esa liberación.

`isActive:false` se escribe en la parada funcional. Un kill anormal del proceso,
un crash nativo o una pérdida de ejecución pueden dejar `isActive:true`; el
watchdog dentro del proceso no cubre ese caso. No hay `onDisconnect`.

### 8.5 Relevos y sustitución del vehículo

El teléfono compartido mantiene la sesión técnica durante los relevos. Tocar un nombre del directorio mensual solo cambia una selección visual local y opcional: no escribe identidad, no detiene el GPS y no inicia otro recorrido. BLOQUEAR APP vuelve al PIN sin cerrar sesión cuando el motor está libre.

Para continuar el servicio en otro vehículo, detener el recorrido local, seleccionar la nueva placa en CENTRAL y volver a iniciar en PILOTO con conexión para comprobarla. Cambiar `/busOperativo` no requiere transferir la autorización ni confirmar una parada en CENTRAL; tampoco mueve el foreground service ni cambia el destino de DETENER de una ejecución en curso. La aceptación local de DETENER no confirma por sí sola `isActive:false` remoto; si la escritura anterior no llega, PULSO puede observar ambas placas marcadas como activas.

### 8.6 Identidad I08 y respaldo offline

GPS y DETENER usan la placa fijada al iniciar, incluso si la pantalla se remonta. `createPilotTripAccess` conserva en memoria la última placa verificada para el mismo UID técnico y día de Lima. Solo permite iniciar con ese respaldo si ya se observó conexión y `.info/connected` confirma desconexión; el `false` inicial del SDK o un timeout aislado no bastan. Una denegación o placa inválida descarta el respaldo. No persiste entre procesos ni conoce cambios administrativos durante la desconexión.

### 8.7 I07: idempotencia, restauración y HeadlessJS

El foreground service se implementa con `react-native-background-actions` 4.1.0
y `RNBackgroundActionsTask`. En la configuración actual, la Activity y el Service
comparten el proceso Android, pero tienen ciclos de vida distintos.

`trackingIntent` comparte intención, generación y transiciones entre montajes.
DETENER invalida antes del primer `await`. Cada ejecución de GPS tiene identidad
propia y un `dispose` idempotente para su watch, heartbeat y keepAlive. Las
guardas de callbacks y continuaciones impiden que una ejecución cancelada vuelva
a publicar o altere a su sucesora.

Un fallo de `stop()` no es éxito: conserva el error, bloquea INICIAR y permite
reintentar DETENER. Tras el éxito nativo, la solicitud remota se emite antes de
liberar INICIAR, sin esperar confirmación. Los ACK antiguos solo informan
diagnóstico como operación anterior.

Al re-montar, `SendCoordinates` recupera el estado compartido y escucha
`PRO_TRACKING_STATE` para operaciones iniciadas antes del remontaje. No basta
`isRunning()`: se exige intención vigente y envío activo, sin inicio o
recuperación en curso. Una parada cancelada no revive; un recorrido legítimo se
restaura sin crear otro motor. El desmontaje no detiene por sí mismo el
servicio.

La promesa de usuario de `locationTask` queda pendiente al limpiar para evitar
el `stop()` global automático del wrapper al resolverla. En esa versión, entregas
tardías pueden sobrescribir el resolver global y dejar envolturas pendientes. Los
tests caracterizan ese residual; no hay dos motores GPS
completos simultáneos. Ver `../diagnostics/resolved-bugs/driverapp.md` (CASO 020).

### 8.8 Persistencia y estado de la UI

La persistencia en disco no está activada: no se llama a
`database().setPersistenceEnabled(true)` (ADR-003). Desactivar la persistencia
en disco no elimina las escrituras pendientes en memoria del SDK durante una
desconexión: pueden confirmarse al reconectar. No se garantiza que cada intento
offline se descarte. I07 no agrega cola propia ni cancela escrituras ya
solicitadas; separa su confirmación del cierre local.

La etiqueta «Servicio de ubicación activo» describe el servicio Android local en
ejecución. No afirma que la última posición se haya publicado en RTDB ni
distingue conectado/desconectado. `DriverApp` escucha `.info/connected` para el respaldo técnico de inicio, no para certificar publicación.

## 9. Consideraciones de Implementación y Límites

### 9.1 Android 14 y foreground service

`foregroundServiceType` debe declararse en tres lugares coherentes:

1. `AndroidManifest.xml`: `<service android:foregroundServiceType="location" />`.
2. Permiso: `FOREGROUND_SERVICE_LOCATION` (además de `FOREGROUND_SERVICE`,
   `ACCESS_BACKGROUND_LOCATION` y `POST_NOTIFICATIONS`).
3. Opciones JS de `getBackgroundOptions()`:
   `foregroundServiceType: ['location' as const]`.

La configuración actual también usa `android:stopWithTask="false"` para que
cerrar la tarea no detenga el servicio. Eso no cubre un kill del proceso ni una
restricción del fabricante.

Un faltante de configuración puede producir excepciones específicas como
`MissingForegroundServiceTypeException` o `SecurityException`; no todas las
causas producen la misma `InvalidForegroundServiceTypeException`. Un inicio
desde background puede ser rechazado con
`ForegroundServiceStartNotAllowedException`, que la app informa al conductor.

El foreground service reduce la suspensión mientras está correctamente
configurado y autorizado, pero no garantiza ejecución ilimitada, inmunidad a
Doze, una cadencia exacta ni supervivencia a la terminación del proceso. Sin el
servicio, `watchPosition` puede detenerse al minimizar la app. No se debe
atribuir al sistema una garantía que el código no controla.

### 9.2 Multi-bus, caducidad y deuda pendiente

La selección de un solo bus, la caducidad y el estado `offline` se explican en
§5.3. El render multi-marcador completo sigue pendiente (`../planning/roadmap.md`, T4.4) y no debe
presentarse como implementado.

### 9.3 Geofencing y Haversine

`calculateDistance()` está en `User/src/features/map/utils/geo.ts` y lo usa
`burritoLocationStore.ts` para la clasificación de movimiento. No está en
`Map.tsx`.

La arquitectura actual no incorpora geofencing, cierre automático de vueltas ni
escritura a `/recorridos`. Su planificación está en `../planning/roadmap.md`, T4.3. Haversine ya
se utiliza; geofencing sigue pendiente.

### 9.4 Índices de RTDB

PILOTO ya no consulta asignaciones diarias y R11 retira su índice por `choferId`. Los accesos vigentes se detallan en el [esquema Firebase](firebase-schema.md#8-índices-requeridos).

### 9.5 Compatibilidad iOS

PILOTO no está probada ni soportada en iOS: el foreground service
depende de APIs nativas de Android.

En El Burrito existe configuración iOS, pero el soporte funcional **no está
acreditado**. La inspección encontró un `Podfile` con target
`BurritoFeatureTest`, un `AppDelegate.swift` que registra el módulo
`BurritoFeatureTest`, un `app.json` con nombre `BurritoUserApp` y referencias
heredadas a `MapsApp` en el proyecto Xcode. No se encontró un
`GoogleService-Info.plist` versionado ni la inicialización de Firebase en el
AppDelegate inspeccionado. Esto no autoriza a declarar soporte iOS completo ni a
reparar esa configuración desde este documento.

### 9.6 Productores y simulación

El productor actual acreditado en el código es PILOTO, que escribe en
`/ubicacion_buses/{busId}`. No se acreditó en esta revisión un script Python
versionado, una carpeta de simulación ni una integración actual que escriba a
otro path como segundo productor. Si existe una herramienta externa de
simulación, debe documentarse por separado con su ruta, propósito y estado; no
se presenta aquí como parte de la topología productiva.

