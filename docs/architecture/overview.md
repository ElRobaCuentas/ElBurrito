# Arquitectura — Ecosistema El Burrito

Documento de la arquitectura implementada del Ecosistema El Burrito. Describe
componentes, responsabilidades, comunicación, estado local, ciclo de vida del
tracking y límites observables. Cuando una decisión aprobada todavía no tiene
implementación, se marca explícitamente como pendiente. Los contratos completos
de datos viven en `firebase-schema.md`; las decisiones y su razonamiento, en
`../adr/README.md`; la evidencia histórica, en `../diagnostics/resolved-bugs/`.

## Índice

- [§1. Visión General](#1-visión-general)
- [§2. Arquitectura del Ecosistema](#2-arquitectura-del-ecosistema)
- [§3. Arquitectura de PILOTO](#3-arquitectura-de-piloto-conductor)
- [§3.1. Arquitectura de CENTRAL](#31-arquitectura-de-central-administrador)
- [§3.2. PULSO (monitor de seguimiento)](#32-pulso-monitor-de-seguimiento)
- [§4. Arquitectura de El Burrito](#4-arquitectura-de-el-burrito)
- [§5. Comunicación y Flujo de Datos](#5-comunicación-y-flujo-de-datos)
- [§6. Componentes Principales](#6-componentes-principales)
- [§7. Servicios Externos](#7-servicios-externos)
- [§8. Ciclo de Vida del Tracking](#8-ciclo-de-vida-del-tracking)
- [§9. Consideraciones de Implementación y Límites](#9-consideraciones-de-implementación-y-límites)
- [§10. Referencias](#10-referencias)

## 1. Visión General

El Ecosistema El Burrito incorpora seguimiento en tiempo real de los autobuses
universitarios de la Universidad Nacional Mayor de San Marcos (UNMSM). Resuelve
una **asimetría de información**: los estudiantes esperan en paraderos sin saber
cuándo llegará el próximo bus; la aplicación muestra la posición en vivo de cada
unidad sobre un mapa accesible desde el celular.

El ecosistema usa un patrón **productor-consumidor para el tracking**:
PILOTO produce posiciones GPS y El Burrito las consume. Esa parte del
sistema es **unidireccional** y no tiene una API propia ni un backend intermedio
mantenido por el proyecto. Firebase proporciona servicios backend administrados
(Auth, Realtime Database, Hosting, Analytics y Crashlytics), que se consumen
directamente desde las aplicaciones.

El resto del ecosistema no es estrictamente unidireccional: CENTRAL administra
configuración y PILOTO lee datos necesarios para operar.

```
PILOTO ── escribe tracking ──▶ RTDB /ubicacion_buses/{busId}
        │                                        │
        └── lee perfil y asignaciones ◀──────────┘

CENTRAL ── escribe/lee configuración ──▶ RTDB /choferes, /buses,
        │                                   /asignaciones, /administradores
        └── inicializa/elimina /ubicacion_buses/{placa} al crear/eliminar bus

El Burrito ── escucha /ubicacion_buses ──▶ mapa
        ├── lee /usuarios/{uid}
        └── escribe /usuarios/{uid} y /comentarios
```

Firebase RTDB es el bus de sincronización del tracking y también el almacén de
configuración administrativa. Firebase Auth es la fuente de identidad. No hay
un servidor de aplicación propio que opaque estas operaciones.

## 2. Arquitectura del Ecosistema

### Separación de responsabilidades

| Aplicación | Rol | Función principal | Identidad | Autorización |
|-----------|-----|-------------------|-----------|--------------|
| PILOTO | **Conductor** | Capturar GPS, mantener presencia y escribir tracking en RTDB | DNI + contraseña (legado); cuenta técnica + PIN (aprobado, pendiente) | Sesión de conductor y reglas RTDB; `/pilotos` y `publicacionPiloto` en la candidata T03 |
| El Burrito | **Consumidor** (estudiante) | Leer tracking y renderizar el mapa; gestionar perfil y feedback | Email/contraseña o Google Sign-In | Sesión de estudiante y reglas por UID |
| CENTRAL | **Administración** | Gestionar conductores, buses, asignaciones y administradores | DNI + contraseña | Nodo `/administradores/{uid}` |
| Firebase RTDB | **Bus y almacén** | Sincronizar tracking y configuración | — | Reglas de seguridad |
| Firebase Auth | **Identidad** | Autenticar las tres aplicaciones | — | — |

La autenticación demuestra una identidad; la autorización decide qué puede
hacer esa identidad. El rol no se deduce del email ni del UID: se deriva del
nodo administrativo, del índice de conductores o de las reglas de cada path.

El modelo técnico de PILOTO aprobado en ADR-032 separa la cuenta del
dispositivo de la persona, agrega un PIN local y acota la publicación por placa
con `/pilotos` y `publicacionPiloto`. Está validado como reglas candidatas en
FirebaseLab, pero el cliente sigue operando con el modelo legado; ver §3.

### Operaciones entre componentes

| Origen | Operación | Destino |
|--------|-----------|---------|
| PILOTO | Escribe posición y `isActive` del recorrido | `/ubicacion_buses/{busId}` |
| PILOTO | Lee perfil y asignación diaria | `/choferes/{dni}`, `/asignaciones` |
| PILOTO (aprobado, pendiente) | Lee vínculo técnico y directorio diario | `/pilotos/{uid}`, `/directorioPiloto/{busId}/{fechaLima}` |
| CENTRAL (T04 local; no desplegado) | Mantiene la proyección diaria junto con el origen | `/asignaciones/{pushId}`, `/choferes`, `/buses` y `/directorioPiloto/...` en un solo `update()` |
| PILOTO | Consulta estado de conexión para el respaldo I08 | `.info/connected` |
| El Burrito | Escucha la colección completa | `/ubicacion_buses` |
| El Burrito | Lee y actualiza perfil | `/usuarios/{uid}` |
| El Burrito | Crea feedback | `/comentarios` |
| CENTRAL | CRUD de configuración y lectura de listas | `/choferes`, `/buses`, `/asignaciones`, `/administradores` |
| CENTRAL | Inicializa o elimina el nodo de un bus | `/ubicacion_buses/{placa}` |
| PULSO | El Worker lee el tracking por HTTP público cada minuto en producción; conserva modos locales de prueba | REST `/ubicacion_buses/{busId}.json` |
| PULSO | Verifica el rol de la sesión de CENTRAL al autorizar su API de lectura | REST `/administradores/{uid}.json` |

La proyección diaria de CENTRAL (T04) está implementada en el código local y
validada con emuladores y prueba manual, pero **no está desplegada**. Calcula
los días afectados desde `/asignaciones`, `/choferes` y `/buses`, y envía el
cambio de origen junto con esas fechas en un único `update()` raíz. Las reglas
y los datos de producción permanecen intactos, y PILOTO todavía no la consume.

### Autenticación y autorización

- **PILOTO (conductores)**: Firebase Auth con email compuesto
  `${dni}@conductor.com`. La contraseña inicial es el DNI, establecida al crear
  el conductor desde CENTRAL. El gate de la app comprueba sesión, no rol.
- **CENTRAL (administradores)**: Firebase Auth con email `${dni}@admin.com`.
  Tras el login, el auth gate consulta `/administradores/{uid}` para autorizar
  el acceso al panel.
- **El Burrito (estudiantes)**: Firebase Auth con email/contraseña o Google
  Sign-In. El perfil y el feedback se vinculan al UID autenticado.
- **Autorización RTDB**: las reglas limitan la escritura de tracking a
  conductores indexados en `/choferes_uids` o administradores, y las escrituras
  de perfil/feedback al UID propio. La UI no sustituye esas reglas.

### Proyectos y repositorios

Las tres aplicaciones comparten el proyecto Firebase `burritounmsm`, pero son
proyectos independientes con su propio `package.json`, entry point y
configuración. Cada una se ejecuta desde su carpeta (`User/`, `Driver/` o
`AdminWeb/`). El monorepo tiene una única raíz Git: `User/`, `Driver/`,
`AdminWeb/`, `docs/` y `FirebaseLab/` comparten repositorio e historial; la
independencia es de aplicación, no de repositorio.

## 3. Arquitectura de PILOTO (conductor)

### Entry point y enrutador

```
index.js → src/DriverApp.tsx
              ├── sin sesión → LoginDriverScreen
              └── con sesión → SendCoordinates
```

`DriverApp.tsx` monta `onAuthStateChanged` y decide entre login y tracking. La
app está destinada exclusivamente a conductores y no incluye panel de
administración ni consulta `/administradores`. El gate solo comprueba que
exista una sesión; no verifica por sí mismo el rol ni el flag `activo` del
conductor. La separación operativa se apoya en la cuenta convencional de
conductor y en las reglas de RTDB (ADR-023, ADR-025).

### Login y sesión

`LoginDriverScreen` construye `${dni}@conductor.com` y llama a
`auth().signInWithEmailAndPassword`. Maneja errores de red, credenciales
inválidas y cuentas deshabilitadas.

`DriverApp.tsx` escucha la sesión y deriva `driverDni` de la parte local del
email. En cada cambio de usuario sincroniza Crashlytics con `setUserId(uid)` o
`setUserId('')`. `SendCoordinates` contiene el resto de la lógica de tracking;
el ciclo detallado está en §8.

CERRAR SESIÓN es una acción separada de DETENER RECORRIDO: no escribe
`isActive:false` ni detiene el servicio. La pantalla la ofrece en estado
detenido o en la tarjeta de error de asignación; durante un recorrido activo se
muestra DETENER, no CERRAR SESIÓN. La separación de responsabilidades está en
ADR-026.

### Modelo técnico aprobado (no implementado)

ADR-032 define el reemplazo del login por DNI. Ninguna de estas piezas existe
todavía en el cliente de PILOTO; el APK actual conserva el flujo anterior. En
CENTRAL, la generación del directorio ya está implementada (T04, local; no
desplegada), pero eso no habilita el consumo desde la app.

- **Cuenta técnica por dispositivo** con UID titular único por bus. El vínculo
  `/pilotos/{uid}` contiene solo `{ busId }` y se aprovisiona manualmente desde
  Firebase Console.
- **PIN local de cuatro dígitos**, independiente de Firebase Auth, validado sin
  red y con almacenamiento seguro. «BLOQUEAR APP» vuelve al PIN sin `signOut()`,
  solo después de detener el recorrido local.
- **Lectura acotada del día:** `/directorioPiloto/{busId}/{fechaLima}` entrega
  solo nombres visibles. Un día sin asignaciones es un nodo ausente; un error de
  permisos o conexión no equivale a «sin conductores».
- **Publicación por placa:** `/buses/{busId}/publicacionPiloto` define
  `legado` o `tecnico`. El modo legado admite a un conductor indexado que no esté
  en `/pilotos`; el técnico exige coincidencia entre el UID publicado y el
  vínculo. El payload de `updateBusLocation()` y `stopBusService()` no cambia.
- **Revocación manual:** retirar `publicacionPiloto/uid`, mantener
  `modo: "tecnico"` y deshabilitar la cuenta Auth. RTDB corta el acceso con el
  token anterior; el PIN no se revoca remotamente.
- **Compatibilidad:** las cuentas `${dni}@conductor.com` y `/choferes_uids`
  siguen vigentes durante la transición. Cada bus preexistente necesita un modo
  explícito antes de desplegar las reglas nuevas.

La estructura de archivos relevante está centralizada en §6.

## 3.1 Arquitectura de CENTRAL (administrador)

### Entry point y auth gate

```
src/main.tsx → src/App.tsx
                   ├── sin sesión → LoginScreen
                   ├── checking → verificación de rol
                   ├── admin → AdminNavigator
                   ├── denied → "No autorizado"
                   └── error → "No se pudo verificar" (Reintentar / Cerrar Sesión)
```

`App.tsx` escucha `onAuthStateChanged` y mantiene un estado explícito de rol
(`checking` → `admin` / `denied` / `error`). Con sesión, consulta
`existeAdministrador(uid)` sobre `/administradores/{uid}` con timeout de 10 s.
Mientras está en `checking` no muestra "No autorizado". Una denegación de
reglas equivale a `denied`: el SDK la entrega como `PERMISSION_DENIED` o como
el mensaje exacto `Permission denied` sin `code`
(`../diagnostics/resolved-bugs/adminweb.md`); un timeout o fallo de red va a `error` con
reintento o cierre de sesión.

`existeAdministrador` usa `get()` y retorna `snapshot.exists()`. Es la fuente
de verdad del auth gate y no se reemplaza por un claim local ni por la UI.

### Interfaz

La interfaz usa CSS propio con **tokens** (sin dependencias de UI). `index.css`
importa las hojas de `src/styles/`; usa cian `#00AEEF`, gris `#F5F5F5`, fondo
blanco y texto `#222222` en tema claro. `AppShell` aporta sidebar, topbar y
drawer móvil, muestra la identidad del admin y la expone vía
`SessionContext`/`useSession`. Las pantallas usan las primitivas de
`shared/ui/`; las confirmaciones usan `ConfirmDialog` y los avisos, toasts.

El efecto de apertura de `Modal.tsx` depende solo de `open`: enfoca el diálogo
y bloquea el scroll hasta cerrar o desmontar. Escape se registra en otro efecto
con `[open, onClose]` para usar el callback vigente sin robar el foco al editar
inputs (corrección 03/11/2026; ver `../diagnostics/resolved-bugs/adminweb.md`). Los cambios B2
de emuladores se preservan en `test/b2-adminweb-emulator` (`dc58daf`), fuera de
`main`.

### Módulo Admin

Accesible solo para usuarios cuyo `auth.uid` existe en `/administradores/`.
Gestión contra RTDB:

| Entidad | Path | Operaciones |
|---------|------|-------------|
| Choferes | `/choferes/{dni}` | Crear (Auth + RTDB + índice `/choferes_uids`), listar, editar, activar/desactivar (no se eliminan) |
| Buses | `/buses/{placa}` | Crear e inicializar `/ubicacion_buses/{placa}`, listar, toggle, eliminar |
| Asignaciones | `/asignaciones/{pushId}` | Crear para hoy/futuro indicando fecha, conductor y bus, validar exclusividad conductor/fecha, listar y cancelar. Sin horarios ni edición |
| Administradores | `/administradores/{uid}` | Crear (Auth + RTDB), listar, editar, eliminar (nodo) |

Al crear cuentas de Auth, `admin_service.ts` usa una **app temporal por
operación** con `inMemoryPersistence` (`initializeApp(config, 'reg_...' /
'admin_...')`) para no sobrescribir la sesión del admin actual (ADR-011,
ADR-025).

Límites de la operación administrativa:

- `createAsignacion` valida la exclusividad conductor/fecha en el cliente con
  una lectura seguida de una escritura; no es una transacción atómica y dos
  administradores podrían competir. No valida exclusividad del bus: varios
  conductores pueden usar la misma placa.
- `hasActiveOrFutureBusAssignment` se usa para bloquear la eliminación de un bus
  con asignación activa o futura; no participa del alta de asignaciones. El
  escritor también verifica esa condición antes del borrado.
- Desactivar un conductor no cancela sus asignaciones ni detiene su tracking.
  No existe eliminación física habitual de conductores.
- Eliminar un administrador borra su nodo, no su cuenta de Authentication.
- Crear un bus normaliza la placa y crea `/ubicacion_buses/{placa}` con
  `isActive:false`. Eliminarlo también elimina ese nodo.
- Las asignaciones nuevas no registran horarios. Los registros históricos con
  `turnos`/`horaInicio`/`horaFin` se conservan sin migrar y no habilitan ni
  bloquean el tracking (ADR-031).
- `/asignaciones` sigue siendo la fuente de verdad. CENTRAL mantiene
  `/directorioPiloto` como proyección derivada: `pilotDirectory.ts` calcula los
  días afectados y `pilotDirectoryWriter.ts` envía el origen y el directorio en
  un único `update()` raíz (T04). La implementación es local y no está
  desplegada; las reglas y los datos de producción siguen intactos.
- La elegibilidad exige asignación activa, fecha válida en el alcance (hoy o
  futura en `America/Lima`), conductor existente y activo con nombre y apellidos,
  y bus existente. Un conflicto —más de una asignación activa del mismo conductor
  y fecha— excluye todas sus filas. La reconstrucción (`npm run rebuild:t04`)
  recorre el alcance, elimina días obsoletos y es idempotente.
- El escritor serializa lectura, cálculo y confirmación dentro de una instancia,
  pero no coordina pestañas ni sesiones. Se mantiene la condición operativa de un
  único escritor administrativo a la vez; la atomicidad cubre las rutas
  enviadas, no la lectura previa.
- `publicacionPiloto` y `/pilotos` se aprovisionan manualmente en Consola;
  CENTRAL aún no los escribe ni ofrece una pantalla para hacerlo. PILOTO todavía
  no consume el directorio.

La estructura de archivos relevante está centralizada en §6.

### 3.2 PULSO (monitor de seguimiento)

PULSO es el monitor técnico interno, implementado en `AdminWeb/monitor/`, que
observa las publicaciones de PILOTO sin intervenir en el pipeline del
mapa de El Burrito ni escribir en RTDB.

```text
PILOTO → RTDB → Worker de Cloudflare (cron) → D1
                                                       ↓
                                  API administrativa → CENTRAL
```

El Worker comprueba el bus configurado cada minuto y persiste estado e
incidentes. CENTRAL consulta `GET /api/pulso` con la sesión administrativa
existente; la API autoriza mediante Firebase y lee D1, sin evaluar ni consultar
el tracking. El refresco del navegador y el cron son procesos independientes.
Se conservan modos locales de comprobación manual y programada para desarrollo.

La referencia principal es [pulso.md](pulso.md): funcionamiento, estados e
incidentes (§3–5), memoria y migraciones (§6), indicadores y datos antiguos (§7),
operación (§8), evidencia del MVP (§9) y límites (§10). Los contratos RTDB siguen
en `firebase-schema.md`; los comandos de desarrollo, pruebas y despliegue, en el
[README de CENTRAL](../../AdminWeb/README.md#monitor-pulso-local-y-despliegue-remoto).

#### 3.2.1 Despliegue remoto e integración con CENTRAL (vigilancia activa)

El MVP está implementado y publicado con vigilancia automática en Cloudflare y
memoria D1; CENTRAL usa la API remota. Fue validado operativamente el
**18/11/2026**, incluyendo interrupción, persistencia sin duplicados, recuperación,
detención e inicio/duración observados.

La configuración, las referencias de publicación y la integridad de migraciones
están consolidadas en [PULSO §8](pulso.md#8-operación-en-producción); las ocho
pruebas, en [§9](pulso.md#9-validación-operativa-del-mvp). Las limitaciones no son
fallos atribuidos a esas pruebas. La evolución posterior pertenece a
[ROADMAP §2.1](../planning/roadmap.md#21-evolución-de-pulso-posterior-al-mvp), sin dar por cerrado
el MVP general del ecosistema.

## 4. Arquitectura de El Burrito

### Entry point, hidratación y splash

```
index.js → src/app/App.tsx → StackNavigator → DrawerNavigator → MapScreen
```

`App.tsx` configura Google Sign-In, cambia Firebase RTDB entre offline/online
según `AppState`, espera la hidratación de `userStore` y `themeStore`, y monta
`NavigationContainer`. El splash nativo de `react-native-bootsplash` se oculta
en `onReady` mediante `requestAnimationFrame`. Esa secuencia reduce la ventana
de splash sobre una UI vacía, pero no demuestra que todo trabajo asíncrono
posterior haya terminado ni que la primera pantalla esté completamente
pintada. Un watchdog de sesión limpia el estado local si el store indica sesión
pero Firebase Auth ya no entrega usuario.

### Navegación

```
StackNavigator (root)
├── logged-out: Welcome → SignIn/SignUp → ForgotPassword → AvatarPicker
└── logged-in:
    └── DrawerNavigator
        └── MapScreen (única pantalla del drawer; sin rutas admin)
```

El gating de autenticación es declarativo según `isLoggedIn`. No existen rutas
administrativas ni gating por `rol === 'admin'`. El módulo admin fue eliminado
de la app; la evolución está documentada en ADR-025 y en el historial de
`../diagnostics/resolved-bugs/adminweb.md`.

### Stores de Zustand

| Store | Persistencia | Propósito |
|-------|-------------|-----------|
| `userStore` | Zustand persist + AsyncStorage | uuid, username, avatar, nickname, email, rol (`'estudiante' \| null`), isLoggedIn |
| `themeStore` | AsyncStorage manual | isDarkMode |
| `mapStore` | Efímera | command (center) |
| `burritoLocationStore` | Efímera | locations, busMovementStates, movementDisplacements, movementMemory, isConnecting, connectionError, startTracking/stopTracking |
| `drawerStore` | Efímera | isOpen, open/close |

El listener RTDB vive en `burritoLocationStore`, no en componentes React. Esto
evita re-renders masivos del canvas y mantiene una única fuente de estado para
`Map.tsx` y `MapBranding.tsx`.

### Logout estudiantil

```
CustomDrawer → logoutStudent()
    ↓
firebaseAuth.signOut()
    ├── falla → no se confirma el cierre local
    └── confirma → onConfirmed() limpia la sesión local
                    ↓
          Google Sign-Out y Analytics se intentan sin bloquear el resultado
```

El cierre local solo se confirma después de que Firebase acepta `signOut`. La
limpieza de Google y el evento `sesion_cerrada` son best-effort: un fallo en
esos pasos no revierte el logout ya confirmado.

### Limpieza de recursos

`MapScreen` inicia `startTracking()` al montar y llama `stopTracking()` al
desmontar. `stopTracking()` libera el listener RTDB y los intervalos/timeout
del store. Esto acredita la limpieza de esos recursos, no la ausencia global de
cualquier listener o consumo en toda la aplicación.

La estructura de archivos relevante está centralizada en §6.

**[Arquitectura: flujos, componentes y servicios](flows.md)**

## 5. Comunicación y Flujo de Datos

[Consultar sección](flows.md#5-comunicación-y-flujo-de-datos).

### 5.1 Pipeline de tracking

[Consultar sección](flows.md#51-pipeline-de-tracking).

### 5.2 Recepción RTDB: snapshots completos e I06

[Consultar sección](flows.md#52-recepción-rtdb-snapshots-completos-e-i06).

### 5.3 Estado visual, multi-bus y caducidad

[Consultar sección](flows.md#53-estado-visual-multi-bus-y-caducidad).

### 5.4 Feedback de El Burrito

[Consultar sección](flows.md#54-feedback-de-el-burrito).

### 5.5 Autenticación de El Burrito

[Consultar sección](flows.md#55-autenticación-de-el-burrito).

### 5.6 Flujo administrativo

[Consultar sección](flows.md#56-flujo-administrativo).

### 5.7 Autenticación y publicación de PILOTO (modelo aprobado)

[Consultar sección](flows.md#57-autenticación-y-publicación-de-piloto-modelo-aprobado).

## 6. Componentes Principales

[Consultar sección](flows.md#6-componentes-principales).

### PILOTO

[Consultar sección](flows.md#piloto).

### CENTRAL (AdminWeb)

[Consultar sección](flows.md#central-adminweb).

### El Burrito

[Consultar sección](flows.md#el-burrito).

## 7. Servicios Externos

[Consultar sección](flows.md#7-servicios-externos).

### Firebase

[Consultar sección](flows.md#firebase).

### Mapbox

[Consultar sección](flows.md#mapbox).

### Google Sign-In

[Consultar sección](flows.md#google-sign-in).

### react-native-dotenv

[Consultar sección](flows.md#react-native-dotenv).

**[Arquitectura: ciclo de tracking y límites](tracking.md)**

## 8. Ciclo de Vida del Tracking

[Consultar sección](tracking.md#8-ciclo-de-vida-del-tracking).

### 8.1 Carga inicial de la asignación

[Consultar sección](tracking.md#81-carga-inicial-de-la-asignación).

### 8.2 Secuencia de INICIAR

[Consultar sección](tracking.md#82-secuencia-de-iniciar).

### 8.3 GPS, heartbeat y watchdog

[Consultar sección](tracking.md#83-gps-heartbeat-y-watchdog).

### 8.4 DETENER

[Consultar sección](tracking.md#84-detener).

### 8.5 Cerrar sesión y relevos

[Consultar sección](tracking.md#85-cerrar-sesión-y-relevos).

### 8.6 Identidad I08 y respaldo offline

[Consultar sección](tracking.md#86-identidad-i08-y-respaldo-offline).

### 8.7 I07: idempotencia, restauración y HeadlessJS

[Consultar sección](tracking.md#87-i07-idempotencia-restauración-y-headlessjs).

### 8.8 Persistencia y estado de la UI

[Consultar sección](tracking.md#88-persistencia-y-estado-de-la-ui).

## 9. Consideraciones de Implementación y Límites

[Consultar sección](tracking.md#9-consideraciones-de-implementación-y-límites).

### 9.1 Android 14 y foreground service

[Consultar sección](tracking.md#91-android-14-y-foreground-service).

### 9.2 Multi-bus, caducidad y deuda pendiente

[Consultar sección](tracking.md#92-multi-bus-caducidad-y-deuda-pendiente).

### 9.3 Geofencing y Haversine

[Consultar sección](tracking.md#93-geofencing-y-haversine).

### 9.4 Índices de RTDB

[Consultar sección](tracking.md#94-índices-de-rtdb).

### 9.5 Compatibilidad iOS

[Consultar sección](tracking.md#95-compatibilidad-ios).

### 9.6 Productores y simulación

[Consultar sección](tracking.md#96-productores-y-simulación).

## 10. Referencias

| Documento | Relación |
|-----------|----------|
| `firebase-schema.md` | Estructura detallada de nodos, payloads, reglas e índices de RTDB. |
| `../adr/README.md` | Decisiones de arquitectura (ADR) con razonamiento técnico. |
| `../planning/roadmap.md` | Planificación posterior al MVP y dependencias. |
| `../planning/mvp.md` | Operación del piloto, aceptación de jornada y supuestos de relevo. |
| `../diagnostics/troubleshooting.md` | Incidentes, diagnóstico y soluciones operativas. |
| `../diagnostics/resolved-bugs/` | Historial de bugs resueltos y evidencia de validación. |
| `../../Driver/README.md` | Setup, requisitos y funcionalidad de PILOTO. |
| `../../User/README.md` | Setup, requisitos y funcionalidad de El Burrito. |
| `../../AdminWeb/README.md` | Setup, requisitos y funcionalidad del panel administrativo. |
