## CASO 006 — Sesión de Google Auth sin persistencia real ni validación de token
Síntoma
Al cerrar y reabrir la app, un usuario autenticado con Google podía quedar en un estado inconsistente: el teléfono recordaba que estaba logueado (o no), pero nunca se validaba si el token de Firebase seguía activo. Adicionalmente, si un administrador eliminaba la cuenta desde la consola de Firebase, el usuario seguía entrando al mapa con normalidad porque el teléfono no sabía que su sesión había muerto.
Diagnóstico
El problema tenía dos capas. Primera: se confundió "dónde guardar la sesión" — un Context de React no sirve porque muere cuando la app se cierra; se necesita almacenamiento permanente en el teléfono. Segunda: aunque se usara almacenamiento permanente, nunca se cruzaba ese dato local con el estado real de Firebase Auth, creando un "usuario fantasma" que el teléfono creía activo pero Firebase ya no reconocía. El idToken de Google (JWT de 1 hora) no necesita guardarse manualmente — Firebase Auth lo gestiona internamente. Lo que sí necesita guardarse es el estado de sesión del usuario (nombre, avatar, uuid) para no pedirlo en cada arranque.
Solución
Dos piezas complementarias. Primera: userStore.ts con Zustand + middleware persist conectado a AsyncStorage — guarda el estado del usuario en el teléfono de forma permanente y lo recupera instantáneamente al abrir la app, sin depender de red. Segunda: un Watchdog silencioso en App.tsx usando auth().onAuthStateChanged con dependencias vacías [] — lee el estado de Firebase Auth desde la memoria local del dispositivo (sin llamada de red) y, si detecta que Firebase ya no reconoce la sesión pero Zustand todavía dice isLoggedIn: true, ejecuta logout() automáticamente antes de que el usuario llegue al mapa.
Archivo
userStore.ts, App.tsx
Estado
Resuelto — validación local.

La implementación actual reconcilia el estado persistido con `firebaseUser` mediante `auth().onAuthStateChanged`, sin consultar la red. No verifica remotamente la vigencia, revocación o eliminación de la cuenta: una cuenta eliminada en Firebase Console no se detecta de forma inmediata por este watchdog. Su alcance es evitar sesiones locales huérfanas, no validar el token contra el servidor.

Lección
Un Context de React vive mientras la app está abierta — es memoria volátil. AsyncStorage es el disco duro del teléfono — persiste entre sesiones. Firebase Auth ya gestiona la persistencia del token de Google internamente; no hay que guardarlo manualmente. La arquitectura correcta es: AsyncStorage como caché de arranque rápido (sin red) + Firebase Auth como árbitro final de validez de sesión (local, sin red). Nunca bloquear el splash con llamadas a la base de datos — el watchdog debe correr en segundo plano sin detener la experiencia del usuario.

**Evolución:** lo anterior conserva la solución histórica. Para la restauración
vigente mediante Firebase Auth y caché de perfil asociada al UID, consulte
[Arquitectura de El Burrito §4](../../architecture/overview.md#4-arquitectura-de-el-burrito).


## CASO 007 — Google Sign-In falla en APK release por SHA-1 no registrado
Síntoma
El inicio de sesión con Google funcionaba perfectamente en el emulador pero fallaba en el APK release instalado en un celular físico. El usuario completaba el flujo de verificación de Google (elegía cuenta, confirmaba identidad), pero al regresar a la app aparecía el mensaje "Error con Google. No se pudo iniciar sesión."
Diagnóstico
Firebase verifica la identidad de la app que solicita autenticación mediante el certificado SHA-1 con el que fue firmada. El emulador usa el debug.keystore de Android — cuyo SHA-1 ya estaba registrado en Firebase. El APK release usa un keystore propio creado para producción — cuyo SHA-1 nunca fue registrado. Para Firebase, el APK release era un desconocido intentando usar su sistema de autenticación, por lo que rechazaba el token aunque Google lo hubiera generado correctamente. El error ocurre en el paso firebaseAuth.signInWithCredential(), no en el flujo de Google.
Solución
Obtener el SHA-1 del keystore de release con keytool -list -v -keystore android/app/burrito-release.keystore -alias burrito, registrarlo en Firebase Console → Project Settings → com.burritouserapp → Add fingerprint, y descargar el google-services.json actualizado para reemplazarlo en android/app/ y recompilar el APK.
Archivo
android/app/google-services.json
Estado
Resuelto — procedimiento histórico; nombres actuales en la nota de vigencia.

> Nota de vigencia (rebranding): el procedimiento anterior conserva los nombres usados cuando se resolvió el caso. Hoy el `applicationId` es `com.sythor.burritoapp` (`android/app/build.gradle:30-32`) y el keystore de release presente en `android/app/` es `my-release-key.keystore`; la ruta efectiva de firma se toma de `keystore.properties`, que no se inspeccionó por ser sensible. Para una release actual, el SHA-1 debe obtenerse y registrarse para esos nombres; `burrito-release.keystore` y `com.burritouserapp` son históricos. Tampoco se inspeccionó `google-services.json`.

Lección
Existen 3 entornos con SHA-1 distintos que deben registrarse por separado en Firebase: (1) Debug — debug.keystore automático de Android, obtenido con ./gradlew signingReport; (2) Release — el keystore propio del proyecto, obtenido con keytool; (3) Play Store — Google re-firma el APK con su propio certificado al publicarlo, el SHA-1 se obtiene desde Google Play Console → App signing. Los tres deben estar registrados en Firebase antes del lanzamiento. El google-services.json se compila dentro del APK, por lo que cualquier cambio en Firebase que lo afecte requiere recompilar.




## CASO 011 — Colisión de Animaciones (Overlap) 

Síntoma
El movimiento del bus se veía "entrecortado" o pesado. A veces el ícono parecía vibrar intensamente en lugar de deslizarse suavemente.  
Diagnóstico
El intervalo de envío (3s) era igual a la duración de la animación (3s). Si un dato llegaba con un ligero retraso de red, la nueva animación comenzaba antes de que la anterior terminara. Al haber dos animaciones peleando por el mismo valor (latAnim y lngAnim), el bus intentaba ir a dos lugares a la vez. 
Solución
(1) Uso de latAnim.stopAnimation() para matar cualquier movimiento previo antes de iniciar el nuevo. (2) Desincronización de tiempos: Animación de 2000ms para un intervalo de datos de 3000ms, dejando 1 segundo de "respiro" para el motor gráfico. 
Archivos
Map.tsx 
Estado
Resuelto
Lección
La duración de la animación siempre debe ser menor al intervalo de llegada de los datos para evitar la acumulación de frames en el buffer. 











## CASO 012 — SnapToRoute "Ciego" (Vértice vs Segmento) 

Síntoma
El bus se teletransportaba a paraderos anteriores o se deslizaba por la polyline de forma errática cuando el bus real giraba en una esquina.   
Diagnóstico
La función snapToRoute original solo comparaba la posición del bus contra los vértices (puntos fijos) del GeoJSON. Si el bus estaba a mitad de una calle larga, el vértice más cercano podía ser el de atrás, forzando al bus a retroceder visualmente aunque el GPS estuviera bien. 
Solución
Se desactivó temporalmente para depuración de GPS crudo y se determinó que la solución final requiere una proyección geométrica sobre el segmento de línea (polyline), no solo una búsqueda del punto más cercano en el array. 
Archivos
Map.tsx 
Estado
Desactivado — sin implementación planificada (estado histórico: "Desactivado / Pendiente").

La funcionalidad sigue desactivada (`snapToRoute` está comentado en `Map.tsx`). No existe una tarea de implementación registrada en `ROADMAP.md` ni en `MVP.md`; no debe presentarse como trabajo activo. La condición técnica histórica —proyección geométrica sobre segmentos de la polyline— se conserva como referencia, no como tarea aprobada.

Lección
El "ajuste a la ruta" es peligroso si los datos de entrada tienen ruido. Primero estabiliza el GPS, luego aplica la restricción geométrica.

## CASO 013 — Crash inmediato al iniciar recorrido en Android 14  

> Nota (revisión 2026-10-16): este caso pertenece a la **DriverApp**
> (`SendCoordinates.tsx`, Foreground Service), no a la UserApp; quedó
> registrado aquí por error. El archivo afectado es
> `Driver/src/screen/SendCoordinates.tsx`. El número CASO 013 también está
> usado en `driverapp.md` (CASO 013 — C4.7), que corresponde a la
> numeración de la DriverApp.

Síntoma
Al presionar ‘INICIAR RECORRIDO’, la aplicación se cerraba inmediatamente. Luego de 1-2 segundos me aparecia un popup de que la app no responde (me daba opción para cerrar la app).
  
Diagnóstico
Inicialmente se sospechó de un ANR, pero la instrumentación completa del flujo demostró que el proceso avanzaba correctamente hasta startForeground(). Android 14 rechazaba el servicio porque react-native-background-actions iniciaba el Foreground Service con tipo "none", aunque el Manifest ya declaraba "location". Esto provocaba una InvalidForegroundServiceTypeException y Android cerraba inmediatamente la aplicación. 
Solución
Se agregó foregroundServiceType: ['location' as const] dentro de getBackgroundOptions() para que el tipo enviado en tiempo de ejecución coincidiera con el declarado en AndroidManifest.xml. 
Archivos
SendCoordinates.tsx 
Estado
En Observación (DriverApp; referencia histórica, no caso funcional de UserApp).

Se conserva la nota de revisión del 2026-10-16: el incidente pertenece a la DriverApp y quedó registrado aquí por error. No se elimina ni se renumera; tampoco computa en el inventario funcional de la UserApp.

Lección
En Android 14 no basta con declarar foregroundServiceType en el Manifest. El mismo tipo debe enviarse también al iniciar el Foreground Service; de lo contrario, Android finaliza el proceso aunque todos los permisos estén correctamente configurados. 



## CASO 016 — El tracking seguía vivo tras desmontar MapScreen: listener y intervalo "fantasma" (C4.4)

Síntoma:
Tras cerrar sesión (logout) desde el drawer, la UserApp seguía escuchando
Firebase: el listener RTDB de `/ubicacion_buses` y el intervalo de 2s de
`burritoLocationStore` quedaban activos aunque MapScreen ya estaba destruido.
La app seguía consumiendo recursos y recibiendo deltas de ubicación sin que el
usuario estuviera en el mapa.

Causa Raíz:
El `useEffect` de montaje de `MapScreen` llamaba a `actions.startTracking()`
pero su cleanup solo hacía `clearTimeout(timer)`, nunca `actions.stopTracking()`.
`stopTracking()` ya existía en el store (desuscribe el listener y limpia el
intervalo) y estaba cubierto por tests, pero tenía **cero call sites** de
producción: nadie lo invocaba. Al desmontar la pantalla, el listener RTDB y el
`onlineInterval` de 2s quedaban vivos (fuga de suscripción).

Solución (tarea C4.4):
`MapScreen.tsx` — el cleanup ahora detiene el tracking:
```
return () => {
  clearTimeout(timer);
  actions.stopTracking();
};
```
Sin cambios en `startTracking()`, `stopTracking()`, `MapService` ni el store.
`map_service.ts` y `burritoLocationStore.ts` quedaron intactos.

Validación (Motorola G24 Power, instrumentación temporal `[C4.4]` luego
eliminada):
- Login → `START_TRACKING` → `LISTENER_ADJUNTO n=1` → `HEARTBEAT` cada 2s
  (contador de listeners adjuntos).
- Logout → `STOP_TRACKING` → `LISTENER_DESADJUNTO n=0` → silencio absoluto
  (sin `HEARTBEAT` durante 15s de espera).
- Re-login → `LISTENER_ADJUNTO n=1`, nunca `n=2`: no quedan listeners
  "fantasma" ni doble suscripción.
- 3 ciclos completos login/logout: el contador nunca acumuló (1→0→1→0→1).
- Regresión background (~50s con la app minimizada): el `HEARTBEAT` continuó —
  el tracking NO debe cortarse al minimizar (MapScreen no se desmonta).
- `npx tsc --noEmit` exit 0; `npm test` 19/19; `npm run lint` sin errores
  nuevos.

Archivo:
User/src/features/map/screen/MapScreen.tsx

Estado:
Resuelto — PR #5 integrado en `main` (`0e700ec`, 2026-08-05).

Estado histórico al cierre: "PR #5 (merge pendiente)". El cleanup actual de `MapScreen.tsx` invoca `actions.stopTracking()` al desmontar, según lo validado en este caso.

Lección:
El patrón `startTracking` en el montaje exige su contraparte en el cleanup.
Una función de detención correcta y testeada es inútil si ningún call site la
invoca. Validar el ciclo de vida con un contador de listeners adjuntos
(`n`) permite detectar fugas que los tests unitarios solos no ven.


## CASO 017 — Pérdida de red durante la sesión no detectada: última posición congelada (límite C4.5 → C4.8/C4.6)

Síntoma:
Con la app abierta en el mapa, al cortar el internet (modo avión) y esperar,
no pasa nada: no aparece el overlay "Sin conexión" ni REINTENTAR, y el bus (si
se estaba mostrando) queda congelado en la última posición recibida.

Causa Raíz:
`CONNECTION_TIMEOUT_MS = 10000` (burritoLocationStore.ts) solo protege el
**primer snapshot**: se arma un `setTimeout` al arrancar `startTracking()` y
se limpia en cuanto llega el primer dato. Durante la sesión no existe ningún
watchdog: si Firebase deja de responder, el `onError` de
`ref.on('value', …, onError)` **no se dispara** ante cortes de red, así que la
UI sigue esperando silenciosamente. El timeout mezcla dos preguntas distintas:
"¿hay Internet?" y "¿Firebase responde?".

Solución:
Fuera de alcance de C4.5 (cubría fallos del listener y estados vacíos de
arranque). La detección de conectividad en sesión se abordará en C4.8
(NetInfo a nivel de dispositivo); la decisión de UX del estado degradado, en
C4.6.

Validación (G24 Power):
- Caso 3 (arranque sin internet): timeout 10s → overlay "Sin conexión" +
  REINTENTAR. Correcto (C4.5).
- Caso 4 (recuperación automática): abrir sin internet → overlay →
  restaurar internet → el overlay desaparece solo, sin REINTENTAR, vuelven el
  radar y el bus. Correcto (C4.5).
- Caso 5 (pérdida durante la sesión): NO implementado → trasladado a
  C4.8/C4.6.

Archivo:
User/src/store/burritoLocationStore.ts (límite documentado)

Estado:
C4.5 resuelto para fallos del listener y estados vacíos de arranque.

C4.6 mitiga el síntoma de posición congelada al ocultar el bus cuando el timestamp supera los 30 s; no detecta conectividad ni muestra un overlay de red durante la sesión.

C4.8 (NetInfo) no está implementado ni figura como tarea planificada en `ROADMAP.md` ni en `MVP.md`. El estado histórico era "Resuelto (C4.5) / Límite trasladado a C4.8 y C4.6"; se conserva como antecedente, no como tarea vigente.

Lección:
El timeout de arranque y la conectividad son dos conceptos distintos. Un
timeout que solo cubre el primer snapshot protege el arranque, no la sesión.
Para detectar pérdida de red durante la sesión se necesita un sensor de
conectividad del SO (NetInfo), no el error callback de Firebase, que no se
dispara ante cortes de red.


## CASO 018 — Doble capa de splash y "flash cian" en la transición splash → Welcome (rebranding)

Síntoma:
Al arrancar la UserApp, la transición del splash hacia `WelcomeScreen`
mostraba un destello de color (fondo cian `#00AEEF`) y el `StatusBar`
cambiaba de color de golpe. Visualmente la app "parpadeaba" antes de
mostrar la primera pantalla.

Causa Raíz:
Existían dos capas de splash superpuestas: el tema nativo de arranque
(`BootTheme` de `react-native-bootsplash`) y un overlay JS
(`AnimatedSplash.tsx`, animación Lottie) montado en `App.tsx` con
`zIndex: 999` sobre `StyleSheet.absoluteFill`. Al terminar la animación
JS, `onFinish` desmontaba el overlay y el fondo cian del
`GestureHandlerRootView` quedaba expuesto en el instante previo al
primer paint de `WelcomeScreen`. El `StatusBar` además dependía de
`showAnimatedSplash`, forzando un cambio de color abrupto.

Solución:
Eliminar `AnimatedSplash.tsx` y dejar el splash nativo como capa única.
En `App.tsx` el splash se oculta en `onReady` del `NavigationContainer`:

```
<NavigationContainer
  onReady={() => {
    requestAnimationFrame(() => BootSplash.hide({ fade: true }));
  }}
>
```

El splash nativo cubre arranque, hidratación y primer paint; el fade
oculta la última capa cuando la navegación ya está lista. Se eliminó el
`useState` de `showAnimatedSplash`, el overlay absoluto y el control de
color del `StatusBar` ligado al splash.

Archivos:
src/app/App.tsx, src/app/screen/AnimatedSplash.tsx (eliminado),
android/app/src/main/res/values/styles.xml,
android/app/src/main/res/drawable-*/bootsplash_logo.png

Estado:
Resuelto e integrado en `main` mediante `81d5462` (2026-08-10), que incorpora `c644622` de `feat/rebranding/newlogo`.

La app actual usa solo el splash nativo (`BootSplash`); `AnimatedSplash.tsx` no existe. El estado histórico al cierre era "Resuelto — rama feat/rebranding/newlogo".

Lección:
Un splash gestionado desde JS por encima del splash nativo crea una
doble capa que siempre termina exponiendo un flash al desmontarse.
El splash debe ocultarse con un evento del ciclo de vida real del árbol
de navegación (`onReady`), no con un temporizador ni con `onFinish` de
una animación.

## CASO 019 — Timestamp de mañana bloqueaba ubicaciones posteriores (I06-B)

**Fecha:** 03/11/2026.

**Síntoma y causa:** `MapService` admitía cualquier entero positivo de
timestamp. Una publicación +24 h llegaba al store y el filtro de orden
rechazaba las publicaciones normales posteriores por ser «anteriores».
Se reprodujo con código real en memoria: `futureAccepted: true` y
`subsequentValidLocationDiscarded: true`.

**Solución:** rechazar en `MapService` timestamps mayores que hora de
recepción + 300 000 ms; límite exacto aceptado. Una referencia horaria por
snapshot. No se recorta el timestamp ni se cambia el store, la caducidad o
el movimiento. Los respaldos ausentes/null de I06-A se conservan según lo
acordado el 30/10 y ratificado el 03/11; no son un defecto nuevo de auditoría.

**Archivos:** `User/src/features/map/services/map_service.ts`,
`User/__tests__/map_service.test.ts`, `User/__tests__/map_service.store.test.ts`.

**Verificación:** 11 nuevas pruebas aprobadas; suite completa 124/124,
diez suites. Incluye +24 h/+300 001 ms rechazados, +300 000 ms aceptados,
detenciones y dos secuencias con MapService/store reales y solo Firebase
simulado. La fecha futura no entra ni reemplaza posición previa y la
siguiente publicación normal sí se almacena. TypeScript pasa; lint global
mantiene 21 errores/50 warnings previos, cero diagnósticos en archivos tocados.

**Estado:** corregido y verificado localmente en `011a4b6`
(`fix/i06-future-timestamps`). El estado registrado el 03/11 era "pendiente
de revisión, integración/push y APK actualizado"; a la fecha está integrado
y publicado en `main`/`origin/main`. La validación del APK/Android no está
acreditada: no se desplegó ni se probó en Android esta corrección; la
jornada de ~8 h sigue pendiente.

**Límite:** tolerancia autorizada, no sincronización horaria. Desfases
persistentes pueden descartar datos, y adelantos dentro del margen pueden
demorar datos posteriores. Ver ADR-030 y `ARCHITECTURE.md` §5 y §9.

