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
comentarios. Los permisos de conductores y asignaciones se detallan en
`firebase-schema.md` §9.

### 5.5 Autenticación de El Burrito

```
SignInScreen.handleEmailLogin()
    ↓
firebaseAuth.signInWithEmailAndPassword(email, password)
    ↓
Lee /usuarios/{uid}
    ↓
Actualiza /usuarios/{uid}/ultimaConexion = ServerValue.TIMESTAMP
    ↓
userStore.login(uid, username, avatar, email, 'estudiante')
    ↓
StackNavigator detecta isLoggedIn=true → DrawerNavigator → MapScreen
```

La API correcta es `signInWithEmailAndPassword`. El login con Google usa
`@react-native-google-signin/google-signin`, configurado con `webClientId` y
`offlineAccess:true`; `AvatarPickerScreen` completa el registro cuando
corresponde.

### 5.6 Flujo administrativo

```
createChofer:
    Auth temporal (${dni}@conductor.com)
    → /choferes/{dni}
    → /choferes_uids/{uid}

createBus:
    → /buses/{placa}
    → /ubicacion_buses/{placa} = { isActive:false }

createAsignacion:
    → /asignaciones/{pushId} con choferId, busId, fecha, activo,
      createdAt y createdBy

createAdmin:
    Auth temporal (${dni}@admin.com)
    → /administradores/{uid}

Provisión manual (Consola; todavía no hay pantalla):
    /pilotos/{uid} = { busId }
    /buses/{busId}/publicacionPiloto =
        { modo: "tecnico", uid } | { modo: "legado" }

Proyección diaria (T04 implementada en CENTRAL; no desplegada):
    lectura de /asignaciones, /choferes, /buses y /directorioPiloto
    → cálculo de días afectados y elegibilidad
    → update() raíz con el origen y /directorioPiloto/{busId}/{fecha}
      (o null cuando el día queda sin filas)

Reconstrucción manual (mismo cálculo):
    recalcular todo el alcance hoy+ y eliminar días obsoletos
```

Los payloads completos, reglas e índices están en `firebase-schema.md`. Las
validaciones y limitaciones del panel están en §3.1.

`/asignaciones` es la fuente de verdad administrativa. El directorio es una
proyección derivada que solo contiene `nombreVisible`; si divergen, prevalece
la asignación. Las operaciones de asignación, conductor o bus envían el cambio de
origen y, cuando corresponde, los días afectados en un `update()` multirruta: RTDB guarda todas las
rutas enviadas o ninguna, pero no protege la lectura previa. La operación asume
un único escritor administrativo a la vez; es una condición operativa, no una
garantía de reglas (ADR-032).

La elegibilidad exige asignación activa, fecha válida en el alcance (hoy o
futura en `America/Lima`), conductor existente y activo con nombre y apellidos
no vacíos, y bus existente, independientemente de su estado `activo`. Los registros inválidos, perfiles o buses ausentes
se omiten y la reconstrucción los reporta. Si un conductor tiene más de una asignación activa
para la misma fecha, se excluyen todas sus filas y se reporta un conflicto.
Cancelar un lado recalcula la fecha y restaura el otro bus en la misma
escritura. La reconstrucción es idempotente y reporta `issues`, `upsertedDays`
y `removedDays`.

`pilotDirectoryWriter.ts` encola lectura, cálculo y confirmación dentro de una
instancia; la cola no coordina pestañas ni sesiones. La implementación T04 está
validada en emuladores y prueba manual local, pero no está desplegada; PILOTO
todavía no consume el directorio.

### 5.7 Autenticación y publicación de PILOTO (modelo aprobado)

Estado: ADR-032 aprobado; reglas candidatas validadas en FirebaseLab y
proyección T04 implementada y validada localmente en CENTRAL. El cliente de
PILOTO sigue usando el login legado por DNI; la autenticación técnica, el PIN,
el consumo del directorio y la nueva interfaz no están implementados.

```text
Arranque
    → Firebase Auth (cuenta técnica del dispositivo)
    → PIN local de 4 dígitos (pendiente; funciona sin red)
    → /pilotos/{uid} = { busId }
    → /directorioPiloto/{busId}/{fechaLima}
    → nombres visibles del día

INICIAR
    → mismo motor de tracking, sin cambios
    → updateBusLocation() → /ubicacion_buses/{busId}

DETENER
    → stopBusService() → isActive:false
```

- El PIN se valida en el dispositivo, no se envía a RTDB y no sustituye la
  sesión de Firebase Auth. Debe usar almacenamiento seguro y limitar intentos;
  el mecanismo concreto se decide en T06.
- «BLOQUEAR APP» vuelve al PIN sin `signOut()`, solo cuando la detención local
  terminó. Detener el recorrido y cerrar sesión siguen siendo acciones
  distintas (ADR-026).
- La autorización de publicación depende de `publicacionPiloto`. El modo
  `legado` admite a un conductor indexado que no esté en `/pilotos`; el modo
  `tecnico` exige que `publicacionPiloto/uid` y `/pilotos/{uid}/busId`
  coincidan con el bus. El payload de tracking no cambia.
- La revocación retira `publicacionPiloto/uid` manteniendo `modo: "tecnico"` y
  deshabilita la cuenta Auth. RTDB rechaza lecturas del vínculo y del
  directorio, publicación y parada aunque el token anterior siga vigente. El
  vínculo `/pilotos` se conserva para evitar el fallback legado.
- Un día sin asignaciones elegibles se representa por ausencia del nodo de
  fecha. Una lectura autorizada con `exists() === false` significa «sin
  conductores»; un error de permisos o conexión no es un día vacío.
- Durante la transición conviven el APK legado y las cuentas técnicas. Cada bus
  preexistente necesita un modo explícito antes de desplegar las reglas nuevas.

## 6. Componentes Principales

Inventario central de archivos relevantes. Los árboles completos de directorios
pertenecen al README de cada aplicación; esta tabla es el mapa de arquitectura.

### PILOTO

| Archivo | Responsabilidad |
|---------|----------------|
| `index.js` | Registro de la app; comentario sobre persistencia desactivada; import de gesture-handler |
| `src/DriverApp.tsx` | Auth gate (login ↔ tracking conductor); sincronización de Crashlytics |
| `src/screen/LoginDriverScreen.tsx` | Login con DNI, construcción del email y manejo de errores |
| `src/screen/SendCoordinates.tsx` | Asignación diaria, permisos, foreground service, GPS, heartbeat, watchdog, debug |
| `src/services/firebase_service.ts` | `updateBusLocation()` y `stopBusService()` contra RTDB |
| `src/shared/utils/timeout.ts` | Helper con timeout para lecturas RTDB |

El modelo técnico de ADR-032 todavía no agrega componentes: no existen pantallas
de PIN, servicios de directorio ni autenticación técnica en el código actual.
Esta tabla inventaría lo implementado.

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
| `src/features/admin/services/admin_service.ts` | CRUD con Auth temporal + RTDB |
| `src/features/admin/services/pilotDirectory.ts` | Cálculo de elegibilidad, conflictos y días derivados |
| `src/features/admin/services/pilotDirectoryWriter.ts` | Cola local y escritura multipath; reconstrucción |
| `src/features/admin/services/admin_check.ts` | `existeAdministrador(uid)` con timeout |
| `src/features/admin/screen/ChoferesScreen.tsx` | Gestión de conductores |
| `src/features/admin/screen/BusesScreen.tsx` | CRUD de buses |
| `src/features/admin/screen/AsignacionesScreen.tsx` | Asignaciones por fecha (alta y cancelación) |
| `src/features/admin/screen/AdminsScreen.tsx` | Gestión de administradores |
| `src/features/pulso/services/pulso_service.ts` | Cliente de `GET /api/pulso` con el token de sesión y validación del contrato |
| `src/features/pulso/pulsoPresentation.ts` | Etiquetas y formato es-PE de la pantalla PULSO |
| `src/features/pulso/screen/PulsoScreen.tsx` | Vista `/pulso`: estados diferenciados y refresco automático cada 60 s con Actualizar manual |
| `src/shared/config/env.ts` | Validación de `VITE_FIREBASE_*` y del origen HTTPS opcional de PULSO (`VITE_PULSO_API_ORIGIN`) |
| `src/shared/config/firebase.ts` | Instancia de Firebase (Firebase JS SDK) |
| `src/shared/utils/dni.ts` | Normalización y validación de DNI |
| `src/shared/utils/date.ts` | Fechas de calendario America/Lima |
| `src/shared/utils/format.ts` | Formateo de fechas y nombres de admin |

### El Burrito

| Archivo | Responsabilidad |
|---------|----------------|
| `src/app/App.tsx` | Montaje global, hidratación, Google Sign-In, Firebase offline/online, splash |
| `src/app/navigations/StackNavigator.tsx` | Auth gate declarativo |
| `src/app/navigations/DrawerNavigator.tsx` | Drawer con MapScreen |
| `src/features/map/screen/MapScreen.tsx` | Orquestador del mapa y ciclo start/stop del store |
| `src/features/map/components/Map.tsx` | Canvas Mapbox, selección y render del marcador, ruta, radar |
| `src/features/map/components/MapBranding.tsx` | Estado moving/stopped/offline |
| `src/features/map/components/CustomDrawer.tsx` | Perfil, tema, feedback y logout |
| `src/features/map/services/map_service.ts` | Listener RTDB, validación I06 y feedback |
| `src/features/map/utils/geo.ts` | Haversine (`calculateDistance`) |
| `src/features/map/utils/movement.ts` | Estrategia C experimental y su memoria |
| `src/features/auth/services/studentLogout.ts` | Logout estudiantil y tareas best-effort |
| `src/store/burritoLocationStore.ts` | Tracking, dedup, caducidad y clasificación de movimiento |
| `src/store/userStore.ts` | Sesión persistente del estudiante |
| `src/store/themeStore.ts` | Dark mode con AsyncStorage |
| `src/shared/config/firebase.ts` | Instancia compartida de Firebase |

## 7. Servicios Externos

Firebase es el backend administrado del ecosistema. El proyecto no mantiene un
servidor propio ni una API intermedia.

### Firebase

| Servicio | PILOTO | El Burrito | CENTRAL |
|----------|------------------|------------|----------|
| Firebase Auth | Login de conductor | Login email/password + Google Sign-In | Login de admin y creación de cuentas con app temporal |
| Firebase RTDB | `/ubicacion_buses/{busId}` (write), `/asignaciones` y `/choferes` (read) | `/ubicacion_buses` (listen), `/usuarios`, `/comentarios` | CRUD de configuración y lectura de listas |
| Firebase Analytics | No | Eventos de usuario (mapa abierto, mapa centrado) | No documentado como uso activo |
| Firebase Crashlytics | Sí (`setUserId` con UID o cadena vacía) | Configuración presente; no se acreditó telemetría activa en esta revisión | No documentado como uso activo |
| `ServerValue.TIMESTAMP` | No | Sí (`ultimaConexion`, feedback) | No; los registros administrativos usan `Date.now()` |
| Firebase Hosting | No | No | Sirve `dist/` con rewrites SPA y cache de assets |

> **CENTRAL** usa Firebase Auth para login y alta de cuentas, y RTDB para
> `/choferes`, `/buses`, `/asignaciones`, `/choferes_uids` y
> `/administradores`.

> **Modelo aprobado (ADR-032):** PILOTO leerá `/pilotos/{uid}` y una
> fecha de `/directorioPiloto/{busId}`, y su escritura de tracking dependerá de
> `/buses/{busId}/publicacionPiloto` (modo `legado` o `tecnico`). CENTRAL ya
> implementa el mantenimiento multirruta del directorio (T04), validado en
> local y no desplegado. El cliente de PILOTO sigue pendiente y las reglas son
> candidatas de FirebaseLab.

> **Identidad y diagnóstico (I11):** `DriverApp.tsx` solicita
> `setUserId(uid)` cuando Firebase Auth entrega un usuario y `setUserId('')`
> cuando entrega `null`, incluido el arranque sin sesión. La limpieza no
> elimina reportes históricos. El panel deja de imprimir nombre, DNI y prefijo
> del DNI; conserva GPS, heartbeat, Firebase, bus, asignaciones, permisos,
> watchdog, parada y errores con stack trace.

### Mapbox

- SDK: `@rnmapbox/maps` v10.2.10.
- Token público vía `@env` en El Burrito.
- Renderizado: ruta LineString, paraderos como puntos, marcador del bus con
  heading, radar animado y dark mode opcional.

### Google Sign-In

- SDK: `@react-native-google-signin/google-signin`.
- Configuración: `webClientId` desde `@env`.
- Inicializado en `App.tsx` con `offlineAccess:true`.
- Flujo: `SignInScreen` maneja el login Google; `AvatarPickerScreen` completa
  el registro con nick de facultad.

### react-native-dotenv

- El Burrito usa `module:react-native-dotenv` para inyectar variables desde
  `.env` vía `@env`.
- PILOTO no usa variables de entorno.

