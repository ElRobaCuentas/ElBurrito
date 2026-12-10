# Arquitectura: flujos, componentes y servicios

[Volver al documento principal](overview.md).

## 5. Comunicación y Flujo de Datos

Esta sección describe **qué componentes se comunican y con qué contrato**. El
ciclo de vida, las guardas y la recuperación del tracking se detallan en §8.

### 5.1 Pipeline de tracking

```
MapScreen.mount()
    ↓
burritoLocationStore.startTracking()
    ↓
MapService.subscribeToBusLocations() → ref.on('value')
    ↓
Recepción de Record<string, BurritoLocation>
    ↓
Validación I06 + deduplicación I05 + estrategia C experimental
    ↓
store.locations / busMovementStates
    ↓
Map.tsx / MapBranding.tsx → interpolación RNAnimated (~2 s) → render del marcador y estado
```

En el productor, `locationTask` recibe los fixes y los publica:

```
GPS watchPosition ─┐
                   ├─→ writeLocation() ─→ updateBusLocation() ─→ RTDB
Heartbeat (8 s) ───┘
```

`writeLocation()` es la única ruta para publicar posiciones GPS y heartbeat;
no es la única escritura de RTDB del ecosistema. `stopBusService()` escribe
`isActive:false`, y CENTRAL inicializa o elimina `/ubicacion_buses/{placa}` al
gestionar un bus.

Señales distintas que no deben confundirse:

| Señal | Origen | Significado |
|-------|--------|-------------|
| Fix GPS | `watchPosition` | Coordenadas, heading y speed entregados por el dispositivo |
| Intento de publicación | `writeLocation` | Se fija antes del `await`; el `timestamp` se toma al intentar publicar, no en el fix ni en el servidor |
| Pulso local | `PRO_LOCATION_PULSE` | Señal para la UI y el watchdog; se emite antes de intentar escribir y aunque la escritura falle |
| Resultado/ACK de la promesa | `updateBusLocation` / `stopBusService` | Éxito o fallo local de la operación; no certifica que otro cliente lo haya leído ni la frescura remota |
| Recepción | `on('value')` en El Burrito | Snapshot completo del nodo, con una hora de recepción por snapshot |

El heartbeat de 8 s solo publica si ya existe una `lastLocation` y si no hubo
un intento de escritura reciente. Un fallo de escritura reinicia el contador
para permitir el siguiente intento y evitar una cola propia. La lógica completa
está en §8.3.

### 5.2 Recepción RTDB: snapshots completos e I06

`MapService` se suscribe a `/ubicacion_buses` y recibe snapshots completos del
nodo; no recibe deltas independientes por bus. Por cada snapshot toma una hora
de recepción y valida cada entrada. La regla general I06 rechaza valores
explícitamente inválidos de coordenadas, timestamp e `isActive`; las excepciones
y límites aprobados son:

- **I06-A (limitación aceptada)**: los campos ausentes o `null` conservan los
  respaldos de coordenadas `0` y timestamp `Date.now()`. No se rechazan todos
  los registros incompletos. Una detención sin coordenadas válidas conserva la
  posición previa y pasa a offline; se mantiene I05.
- **I06-B**: un timestamp explícito mayor que la hora de recepción + 300 000 ms
  se rechaza y no se entrega al store. El límite de +300 000 ms es inclusivo; no
  se recorta. La última ubicación válida y su caducidad se conservan. El margen
  tolera diferencias de reloj, no deriva del heartbeat ni prueba sincronización
  de relojes.
- **Deduplicación I05**: se acepta un timestamp más nuevo; también se acepta la
  transición activo → inactivo con el mismo timestamp. Los datos viejos y las
  reactivaciones con timestamp igual se rechazan.

El mecanismo de recepción no borra una entrada por el hecho de que falte en un
snapshot: el store mezcla las entradas aceptadas con su estado anterior.

### 5.3 Estado visual, multi-bus y caducidad

La fuente de datos es multi-bus: el store conserva
`Record<string, BurritoLocation>`. Sin embargo, la UI actual no renderiza toda
la flota. `Map.tsx` y `MapBranding.tsx`:

1. Filtran entradas con `isActive !== false`.
2. Ordenan por `timestamp` descendente.
3. Seleccionan la primera entrada.

No buscan una alternativa fresca ni eligen un bus arbitrario. El render
multi-marcador completo sigue pendiente (`../planning/roadmap.md`, T4.4).

La caducidad de 30 s se evalúa cada 2 s y cambia el estado del bus a `offline`
cuando `!isActive` o cuando la edad del timestamp alcanza el umbral. Ese estado
oculta el marcador y el radar en `Map.tsx`, pero no elimina necesariamente la
entrada de `locations` ni escribe `isActive:false` en RTDB. Un bus activo pero
viejo puede seguir siendo el seleccionado y mostrarse como `SIN SEÑAL`.

La clasificación en vivo usa la **estrategia C experimental** (distancia, Δt,
speed condicional y memoria con `STOP_CONFIRM_PAIRS=2`). `MOVEMENT_THRESHOLD_M`
(8 m) pertenece a la estrategia A histórica y no decide el estado en vivo. Los
parámetros de `movement.ts` son calibración pendiente, no valores definitivos
(ADR-020).

### 5.4 Feedback de El Burrito

`CustomDrawer` obtiene el UID de Firebase Auth y `MapService.sendFeedback()`
lo contrasta con la sesión vigente antes de crear un hijo mediante
`push().set()`, con `ServerValue.TIMESTAMP`. Las reglas publicadas exigen
creación con UID propio y rating entero 1–5; deniegan editar o borrar
comentarios. Los permisos vigentes se detallan en `firebase-schema.md` §9.

### 5.5 Autenticación de El Burrito

- **Alta por correo:** `SignUpScreen` crea la cuenta en Firebase Auth y completa
  el perfil con el nombre del formulario mediante `completeStudentProfile()`.
- **Acceso por correo o Google:** tras autenticar, `resolveStudentSignIn()`
  lee el perfil propio. Si ya existe se usa tal cual; si falta o está incompleto,
  `AvatarPickerScreen` pide confirmar el nombre, pese a su nombre técnico. Una
  lectura fallida no se trata como perfil ausente. Cancelar la selección de
  cuenta Google no completa el acceso; cancelar la confirmación de nombre
  cierra Auth antes de salir, sin escribir el perfil.
- **Entrada:** `enterStudentSession()` llama a `userStore.login(profile)`.
  `ultimaConexion` y los eventos de acceso se intentan sin bloquear. La
  navegación muestra la personalización si sigue pendiente, o el mapa si ya
  está resuelta. Consulte el [contrato RTDB](firebase-schema.md#5-perfiles-de-estudiantes).

### 5.5.1 Personalización inicial y desde el menú lateral

`ProfilePersonalizationScreen` ofrece la personalización opcional a cuentas
nuevas y existentes que todavía no la han resuelto. **Guardar y continuar**
confirma el parche en RTDB; **Omitir por ahora** —también Atrás de Android en
esa pantalla— descarta el borrador y solo marca la resolución. Desde
**Personalizar perfil**, `AvatarOptionsSheet` permite editar después. Guardar
envía solo cambios; cancelar antes de enviarlos descarta el borrador.

Ambas pantallas usan `ProfileEditor`. Las categorías describen el estilo del
personaje. `avatars.ts` reúne 12 retratos y dos siluetas (`src/assets/avatars/`)
y 17 facultades seleccionables en cinco áreas; las tres históricas no se
ofrecen para nuevas selecciones. `facultyTaglines.ts` aporta 136 entradas de
apodos (cuatro por facultad seleccionable y categoría). Con un retrato y una
facultad seleccionable, pulsar un retrato de la misma categoría avanza de forma
cíclica. Cambiar de facultad reinicia la selección; las facultades históricas
mantienen un apodo fijo por categoría. Las siluetas no tienen apodo.

### 5.5.2 Personalización del icono del Burrito

**Personalizar El Burrito** abre `BusSkinSheet`, con **Celeste** (`original`,
predeterminado) y **Rojo** (`rojo`), tanto en tema claro como oscuro. Cancelar
descarta el borrador. Guardar escribe en el dispositivo mediante `busSkinStore`;
solo el guardado correcto aplica la selección, sin requerir red ni depender
de la cuenta. Si falla, el mapa conserva la apariencia previa y la hoja deja
reintentar.

En `busSkins.ts`, `previewImage` apunta a las ilustraciones del selector
(`assets/buses/azul.png` y `rojo.png`); `mapImage` apunta al icono original
(`assets/bus.png`) y a su variante roja ya generada (`assets/buses/bus-red.png`).
`Map.tsx` registra ambos con `Mapbox.Images` y usa el elegido en `iconImage`.
No se recolorea en ejecución ni se modifica la lógica de selección del bus,
seguimiento, radar, orientación, desplazamiento o cámara.

### 5.5.3 Restauración y falta de conexión

Con Auth y caché del mismo UID se puede recuperar el perfil sin esperar a RTDB.
La caché antigua solo aporta identidad; sin un perfil local utilizable se
mantiene el flujo de acceso hasta obtener un perfil remoto válido. El store
vuelve a consultar al conectar y solicita una actualización al regresar al
primer plano. Una lectura fallida no borra el perfil que ya esté en uso.

Guardar elecciones de perfil exige conexión y un perfil remoto confirmado;
el borrador no reemplaza el perfil local antes de la confirmación. Omitir puede
continuar sin conexión: se intenta guardar una marca pendiente por UID y
sincronizar solo esa marca al recuperar las condiciones de guardado. El
[cierre de sesión](overview.md#logout-estudiantil) no borra esa marca ni la
apariencia local del Burrito.

### 5.6 Flujo administrativo

```
createChofer → /choferes/{dni} (perfil, sin cuenta Auth)

createBus:
    → /buses/{placa}
    → /ubicacion_buses/{placa} = { isActive:false }

Guardar programación mensual → un update raíz:
    /programacionMensual/{mes} + /directorioMensualPiloto/{mes}

Seleccionar bus operativo → /busOperativo (independiente de la programación)

createAdmin:
    Auth temporal (${dni}@admin.com)
    → /administradores/{uid}

Provisión manual (Consola) → cuenta Auth técnica y /pilotos/{uid} = true
```

La pantalla solo ofrece perfiles con `activo:true` para nuevas selecciones; conserva los inactivos ya guardados. El escritor valida el mes, la placa y la existencia y nombres de los perfiles, pero no aplica un filtro de `activo` a todos los IDs persistidos. El directorio es una foto de nombres en el momento de guardar, no un reflejo en vivo de cada edición de perfil. Un guardado sin conductores elimina la proyección del mes.

`monthlySchedule.ts` serializa guardados por instancia y comprueba la sesión antes de escribir. No coordina pestañas; la escritura multirruta no bloquea las lecturas previas. El CRUD de perfiles y buses ya no usa el escritor diario. El bus operativo no puede eliminarse mientras esté seleccionado (UI, servicio y reglas). Ver [esquema y permisos](firebase-schema.md).

### 5.7 Autenticación y publicación de PILOTO

```text
Arranque
    → Firebase Auth (cuenta técnica del servicio)
    → verificación de /busOperativo y denegación en /administradores/{uid}
    → PIN local → /directorioMensualPiloto/{mes} (nombres visibles)

INICIAR
    → permisos, verificación de placa y motor de tracking
    → updateBusLocation() → /ubicacion_buses/{busId}

DETENER
    → stopBusService() → isActive:false

DETENCIÓN REMOTA (CENTRAL)
    → /pilotoStop/{busId}/request (REST, vence a los 90 s)
    → PILOTO valida y ejecuta stopProcess()
    → /pilotoStop/{busId}/ack + /ubicacion_buses/{busId} isActive:false
```

La detención remota exige `isActive:true` y un `target` disponible; no sustituye
la parada local ni la confirmación de `false`. Su ciclo está en
[tracking §8.9](tracking.md#89-detención-remota-desde-central).

- El PIN de cuatro dígitos se verifica localmente por UID con HMAC y Android Keystore; cinco fallos limitan intentos. La configuración inicial requiere autorización técnica y la recuperación exige reautenticación. Un PIN ya configurado permite desbloqueo local sin red salvo revocación conocida; no concede permisos remotos ni garantiza que INICIAR esté habilitado (ver [respaldo offline](tracking.md#86-identidad-i08-y-respaldo-offline)).
- El PIN no viaja a Firebase. Bloquear la app conserva la sesión y solo se ofrece con el motor libre. Una denegación técnica invalida el desbloqueo; si hay una ejecución activa, la app conserva los controles de parada.
- El mes se calcula en Lima. Elegir un conductor es opcional y visual: no publica identidad, no inicia ni detiene el GPS. Un directorio vacío informa «No hay conductores programados»; una lectura fallida no se presenta como mes vacío.
- La habilitación se administra por UID en `/pilotos`; retirarla corta los accesos técnicos sujetos a R11. La cuenta individual y el vínculo por placa son históricos.

### 5.8 Control local de CRONO

```text
CENTRAL /crono
    → readCronoApiUrl(): solo DEV + MODE=crono-local
    → Vite :5175, proxy ^/api/crono/v1(?:/|\?|$)
    → API Python 127.0.0.1:8790
          → validación de Host, Origin y Sec-Fetch-Site
          → ID token de Firebase → /administradores/{uid}
          → GET status/sessions | POST runs/stop
    → Supervisor → Colector → origen SSE
    → SQLite del modo (historial en solo lectura)
```

El proxy reescribe `Origin` de `http://localhost:5175` al canónico
`http://127.0.0.1:5175`. La vía soportada exige que `CRONO_API_ORIGIN` sea
`http://127.0.0.1:<puerto>` con puerto explícito, distinto de 80 y 5175; Vite
rechaza el puerto omitido y el 80. Fuera del perfil `crono-local`,
`readCronoApiUrl()` devuelve `null`, la ruta muestra que CRONO no está
disponible y no se intenta loopback.

**Iniciar** envía `POST /api/crono/v1/runs` con modo y versión de control; una
aceptación responde `202` y el supervisor abre la ejecución. **Detener
ejecución** envía `POST /api/crono/v1/runs/{runId}/stop`; responde `202` si la
detención se solicitó o `200` si la ejecución ya había cerrado. El historial se
consulta con `GET /api/crono/v1/sessions?mode=<modo>&limit=20`; CENTRAL pide 20
filas y no escribe en la base.

Los cierres no se reconstruyen por inferencia. Una sesión histórica con
`ended_at` pero sin evidencia positiva del supervisor queda como `unknown`
(«Sin evidencia»); `unconfirmed` señala un cierre de stream fallido, una
ejecución coincidente no confirmada o una fila sin `ended_at`. `open` solo
corresponde a una sesión que el supervisor actual todavía considera activa.

El lanzador `launch_central.pyw` usa un mutex de Windows, mantiene la API y el
supervisor en su proceso e inicia un único Vite. Cerrar el navegador no detiene
la ejecución; **Salir** drena solicitudes, detiene la ejecución propia por
`runId`, espera al supervisor y cierra Vite. Con un SSE silencioso, la salida
puede tardar alrededor de un minuto y no tiene un máximo garantizado. La CLI y
el lanzador comparten un bloqueo de escritor; `external_busy: null` significa
que la ocupación todavía no se comprobó.

La validación integral T08-UI.4B recorrió ocho pasos con lanzador Tk, navegador,
proxy, API, supervisor, SSE y SQLite temporales: el contador de telemetría
insertada pasó de 0 a 2; una tercera observación se persistió con el navegador
cerrado y el contador llegó a 3 al abrirlo. El historial mostró una sesión con
tres observaciones; los dos `POST` respondieron `202`, el cierre fue `confirmed`
y no quedaron listeners al salir. Usó autoridades y datos ficticios y no inició
T08.2. En una pasada previa se observó un `503` aislado de historial, recuperado
sin intervención y no reproducido en la pasada final.

## 6. Componentes Principales

Inventario central de archivos relevantes. Los árboles completos de directorios
pertenecen al README de cada aplicación; esta tabla es el mapa de arquitectura.

### PILOTO

| Archivo | Responsabilidad |
|---------|----------------|
| `index.js` | Registro de la app; comentario sobre persistencia desactivada; import de gesture-handler |
| `src/DriverApp.tsx` | Sesión técnica, desbloqueo, conectividad y sincronización de Crashlytics |
| `src/screen/PilotAccessScreen.tsx`, `src/services/pilotAccess.ts` | Credenciales técnicas, autorización y PIN nativo |
| `src/screen/MonthlyDrivers.tsx`, `src/services/pilotTripAccess.ts` | Nombres del mes y resolución de inicio por placa, respectivamente |
| `src/screen/SendCoordinates.tsx` | Permisos, foreground service, GPS, heartbeat, watchdog y parada |
| `src/services/firebase_service.ts` | `updateBusLocation()` y `stopBusService()` contra RTDB |
| `src/services/remoteStop.ts` | Receptor REST de la detención remota, validación de vigencia y ACK |
| `src/shared/utils/timeout.ts` | Helper con timeout para lecturas RTDB |

### CENTRAL (AdminWeb)

| Archivo | Responsabilidad |
|---------|----------------|
| `src/main.tsx` | Entry point de la SPA (BrowserRouter + ToastProvider) |
| `src/App.tsx` | Auth gate: sesión → rol (`checking/admin/denied/error`) |
| `src/index.css` + `src/styles/*` | Sistema de diseño por tokens |
| `src/screen/LoginScreen.tsx` | Login admin (DNI → `{dni}@admin.com`) |
| `src/navigation/AdminNavigator.tsx` | Rutas del panel dentro de `AppShell` |
| `src/shared/layout/AppShell.tsx` | Sidebar, topbar y drawer móvil; provee la sesión |
| `src/shared/layout/SessionContext.tsx` | Datos del admin en sesión (`useSession`) |
| `src/shared/ui/*` | Primitivas de UI y overlays (Button, Field, Card, Modal/ConfirmDialog, Toast, Icon) |
| `src/features/admin/services/admin_service.ts` | Perfiles y buses en RTDB; Auth temporal solo para alta de administradores |
| `src/features/admin/services/monthlySchedule.ts` | Guardado multirruta de programación y directorio mensual |
| `src/features/admin/services/admin_check.ts` | `existeAdministrador(uid)` con timeout |
| `src/features/admin/screen/ChoferesScreen.tsx` | Gestión de conductores |
| `src/features/admin/screen/BusesScreen.tsx` | CRUD de buses |
| `src/features/admin/screen/MonthlyScheduleScreen.tsx` | Programación mensual y selección de perfiles activos |
| `src/features/admin/screen/AdminsScreen.tsx` | Gestión de administradores |
| `src/features/pulso/services/pulso_service.ts` | Cliente de `GET /api/pulso` con el token de sesión y validación del contrato |
| `src/features/pulso/pulsoPresentation.ts` | Etiquetas, formato es-PE, clasificación por duración y totales diarios del historial |
| `src/features/pulso/screen/PulsoScreen.tsx` | Vista `/pulso`: estados diferenciados, historial de recorridos y refresco automático cada 60 s con Actualizar manual |
| `src/features/pulso/screen/TripHistoryPanel.tsx` | Tarjeta «Historial de recorridos»: filtros, resumen diario y estados vacío/no disponible |
| `src/features/pulso/services/remoteStop.ts` | Contrato de `/pilotoStop`, envío REST de la orden y validación del ACK |
| `src/features/pulso/screen/RemoteStopControl.tsx` | Botón, diálogo y estados de la detención remota |
| `src/features/crono/screen/CronoScreen.tsx` | Vista `/crono`: modos, estado, inicio, detención e historial |
| `src/features/crono/services/crono_service.ts` | Cliente tipado de `/api/crono/v1` con el token de sesión |
| `src/features/crono/cronoPresentation.ts` | Etiquetas de estado, modo y cierre; formatos del historial |
| `src/shared/config/env.ts` | Validación de `VITE_FIREBASE_*`, del origen HTTPS opcional de PULSO y del gating local de CRONO |
| `vite.config.ts` | Perfil `crono-local`, proxy `/api/crono/v1` y validación de `CRONO_API_ORIGIN` |
| `src/shared/config/firebase.ts` | Instancia de Firebase (Firebase JS SDK) |
| `src/shared/utils/dni.ts` | Normalización y validación de DNI |
| `src/shared/utils/date.ts` | Fechas de calendario America/Lima |
| `src/shared/utils/format.ts` | Formateo de fechas y nombres de admin |

### CRONO (servicio local)

| Archivo | Responsabilidad |
|---------|----------------|
| `crono/collector_lock.py` | Bloqueo exclusivo compartido por CLI y servicio para reservar ambos modos |
| `local_service/launcher.py` | Supervisión del proceso Tk, puertos, mutex, arranque de Vite y cierre ordenado |
| `launch_central.pyw`, `create_central_shortcut.ps1` | Entrada gráfica de Windows y creación del acceso directo |
| `local_service/supervisor.py` | Estados, versión de control, inicio, detención y cierre de la ejecución |
| `local_service/http_api.py` | Contrato loopback `/api/crono/v1`, límites y respuestas |
| `local_service/auth.py` | Verificación del ID token y autorización contra `/administradores/{uid}` |
| `collector/run.py`, `collector/sse.py` | Recopilación SSE y persistencia de observaciones |
| `storage/history.py`, `storage/database.py` | Consulta de historial en solo lectura y acceso a SQLite |

### El Burrito

| Archivo | Responsabilidad |
|---------|----------------|
| `src/app/App.tsx` | Montaje global, hidratación, Google Sign-In, Firebase offline/online, splash |
| `src/app/navigations/StackNavigator.tsx` | Auth gate declarativo |
| `src/app/navigations/DrawerNavigator.tsx` | Drawer con MapScreen |
| `src/features/map/screen/MapScreen.tsx` | Orquestador del mapa y ciclo start/stop del store |
| `src/features/map/components/Map.tsx` | Canvas Mapbox, selección y render del marcador, ruta, radar |
| `src/features/map/components/MapBranding.tsx` | Estado moving/stopped/offline |
| `src/features/map/components/CustomDrawer.tsx` | Edición de perfil y apariencia del Burrito, tema, feedback y logout |
| `src/features/map/services/map_service.ts` | Listener RTDB, validación I06 y feedback |
| `src/features/map/utils/geo.ts` | Haversine (`calculateDistance`) |
| `src/features/map/utils/movement.ts` | Estrategia C experimental y su memoria |
| `src/features/auth/services/studentLogout.ts` | Logout estudiantil y tareas best-effort |
| `src/features/auth/services/` | `studentSession.ts`: acceso; `studentProfile.ts`: contrato RTDB; `studentProfileCache.ts`: caché por UID; `profilePresentation.ts`: distintivo del perfil |
| `src/features/auth/screen/ProfilePersonalizationScreen.tsx`, `src/features/auth/components/` | Invitación, editor compartido, selector de facultad y hoja de apariencia del Burrito |
| `src/shared/config/avatars.ts`, `facultyTaglines.ts`, `busSkins.ts` | Catálogos y referencias a recursos gráficos |
| `src/store/burritoLocationStore.ts` | Tracking, dedup, caducidad y clasificación de movimiento |
| `src/store/userStore.ts` | Sesión, restauración y guardado confirmado del perfil |
| `src/store/busSkinStore.ts` | Restauración y guardado local de la apariencia del marcador |
| `src/store/themeStore.ts` | Dark mode con AsyncStorage |
| `src/shared/config/firebase.ts` | Instancia compartida de Firebase |

## 7. Servicios Externos

Firebase es el backend administrado del tracking y del panel. PULSO añade un Worker de lectura administrativa y D1 para memoria, incidentes e historial de recorridos; no interviene en la publicación ni en el listener del mapa. CRONO local no agrega un servicio remoto: usa Firebase Auth para autorizar la sesión administrativa y consume el origen SSE configurado del colector.

### Firebase

| Servicio | PILOTO | El Burrito | CENTRAL |
|----------|------------------|------------|----------|
| Firebase Auth | Cuenta técnica | Login email/password + Google Sign-In | Login y alta de administradores con app temporal |
| Firebase RTDB | Publica por placa; lee bus operativo y directorio mensual | `/ubicacion_buses` (listen), `/usuarios`, `/comentarios` | Gestión de configuración y listas |
| Firebase Analytics | No | Eventos de usuario, incluidos los del mapa y `bus_skin_cambiada` | No documentado como uso activo |
| Firebase Crashlytics | Sí (`setUserId` con UID o cadena vacía) | Configuración presente; no se acreditó telemetría activa en esta revisión | No documentado como uso activo |
| `ServerValue.TIMESTAMP` | No | Sí (`ultimaConexion`, feedback) | No; los registros administrativos usan `Date.now()` |
| Firebase Hosting | No | No | Sirve `dist/` con rewrites SPA y cache de assets |

El Burrito intenta registrar `bus_skin_cambiada` con `{ skin: 'original' | 'rojo' }`
solo tras guardar un cambio efectivo de apariencia. Analytics no condiciona
el guardado ni el renderizado.

> **Identidad y diagnóstico (I11):** `DriverApp.tsx` solicita
> `setUserId(uid)` cuando Firebase Auth entrega un usuario y `setUserId('')`
> cuando entrega `null`, incluido el arranque sin sesión. La limpieza no
> elimina reportes históricos. En modo laboratorio se omite esa sincronización. El UID técnico no identifica a la persona seleccionada en el directorio.

### Mapbox

- SDK: `@rnmapbox/maps` v10.2.10.
- Token público vía `@env` en El Burrito.
- Renderizado: ruta LineString, paraderos como puntos, marcador del bus con
  heading, radar animado y dark mode opcional. La apariencia del marcador se
  elige localmente (véase §5.5.2).

### Google Sign-In

- SDK: `@react-native-google-signin/google-signin`.
- Configuración: `webClientId` desde `@env`.
- Inicializado en `App.tsx` con `offlineAccess:true`.
- `SignInScreen` y `SignUpScreen` comparten `signInStudentWithGoogle()`;
  consulte el [flujo de acceso](#55-autenticación-de-el-burrito).

### react-native-dotenv

- El Burrito usa `module:react-native-dotenv` para inyectar variables desde
  `.env` vía `@env`.
- PILOTO no usa variables de entorno.

