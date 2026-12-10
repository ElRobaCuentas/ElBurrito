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
- [§3.3. CRONO (control local desde CENTRAL)](#33-crono-control-local-desde-central)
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
CENTRAL → RTDB: perfiles, buses, programación y directorio mensual, bus operativo
PILOTO ← RTDB: bus operativo y nombres visibles del mes
PILOTO → RTDB /ubicacion_buses/{busId} → El Burrito (mapa)
                   └─→ PULSO (cron) → D1 → API administrativa → CENTRAL
CENTRAL (crono-local) ↔ CRONO local: API loopback → supervisor → colector
El Burrito ↔ RTDB /usuarios/{uid}; El Burrito → /comentarios
```

Firebase RTDB es el bus de sincronización del tracking y también el almacén de
configuración administrativa. Firebase Auth es la fuente de identidad. No hay
un servidor de aplicación propio que opaque estas operaciones.

## 2. Arquitectura del Ecosistema

### Separación de responsabilidades

| Aplicación | Rol | Función principal | Identidad | Autorización |
|-----------|-----|-------------------|-----------|--------------|
| PILOTO | **Conductor** | Capturar GPS, mantener presencia y escribir tracking en RTDB | Una cuenta técnica en el teléfono compartido y PIN local | Sesión técnica habilitada por `/pilotos/{uid} = true` |
| El Burrito | **Consumidor** (estudiante) | Leer tracking y renderizar el mapa; gestionar perfil y feedback | Email/contraseña o Google Sign-In | Sesión de estudiante y reglas por UID |
| CENTRAL | **Administración** | Gestionar perfiles, buses, programación mensual, bus operativo y administradores; controlar CRONO solo en modo local | DNI + contraseña | Nodo `/administradores/{uid}` |
| Firebase RTDB | **Bus y almacén** | Sincronizar tracking y configuración | — | Reglas de seguridad |
| Firebase Auth | **Identidad** | Autenticar las tres aplicaciones | — | — |

La autenticación demuestra una identidad; la autorización decide qué puede
hacer esa identidad. El rol no se deduce del email ni del UID: se deriva del
nodo administrativo o de las reglas de cada ruta. La cuenta técnica identifica la sesión del servicio, no al conductor físico. El modelo inicial de ADR-032 evolucionó a la autorización independiente de placa de R11; ver §3.

### Operaciones entre componentes

| Origen | Operación | Destino |
|--------|-----------|---------|
| PILOTO | Escribe posición y `isActive` del recorrido | `/ubicacion_buses/{busId}` |
| PILOTO | Verifica el acceso técnico y lee la placa y los nombres del mes | `/busOperativo`, comprobación negativa de `/administradores/{uid}`, `/directorioMensualPiloto/{mes}` |
| CENTRAL | Guarda programación y proyección juntas | `/programacionMensual/{mes}` y `/directorioMensualPiloto/{mes}` |
| PILOTO | Consulta estado de conexión para el respaldo de inicio | `.info/connected` |
| El Burrito | Escucha la colección completa | `/ubicacion_buses` |
| El Burrito | Lee y actualiza perfil | `/usuarios/{uid}` |
| El Burrito | Crea feedback | `/comentarios` |
| CENTRAL | Gestión de perfiles, catálogo, placa y administradores | `/choferes`, `/buses`, `/busOperativo`, `/administradores` |
| CENTRAL | Inicializa o elimina el nodo de un bus | `/ubicacion_buses/{placa}` |
| PULSO | El Worker lee el snapshot completo por HTTP público cada minuto en producción; conserva modos locales de prueba | REST `/ubicacion_buses.json` |
| PULSO | Verifica el rol de la sesión de CENTRAL al autorizar su API de lectura | REST `/administradores/{uid}.json` |
| CENTRAL (`crono-local`) | Consulta estado e historial; inicia y detiene una ejecución local | API loopback de CRONO → supervisor |

Los permisos y los nodos retirados se detallan en el [esquema R11](firebase-schema.md).

### Autenticación y autorización

- **PILOTO**: Firebase Auth con una cuenta técnica; verificación remota de permisos y desbloqueo mediante PIN local (ver §3).
- **CENTRAL (administradores)**: Firebase Auth con email `${dni}@admin.com`.
  Tras el login, el auth gate consulta `/administradores/{uid}` para autorizar
  el acceso al panel.
- **El Burrito (estudiantes)**: Firebase Auth con email/contraseña o Google
  Sign-In. El perfil y el feedback se vinculan al UID autenticado.
- **Autorización RTDB**: la cuenta técnica habilitada escribe sobre buses registrados; administradores conservan acceso administrativo. Perfil y feedback se rigen por UID propio. La UI no sustituye las reglas.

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
              ├── sin sesión o bloqueado → PilotAccessScreen
              └── desbloqueado → SendCoordinates + MonthlyDrivers
```

`DriverApp.tsx` combina la sesión de Auth, la autorización técnica y el PIN. Si el motor está ocupado conserva la vista de tracking para poder detenerlo, aun si se invalida el acceso. No deriva identidad técnica de un perfil de conductor.

### Login y sesión

`PilotAccessScreen` gestiona ingreso técnico, verificación y PIN. `MonthlyDrivers` consume solo los nombres visibles y permite una selección opcional que no controla el GPS. Ver [flujo de acceso](flows.md#57-autenticación-y-publicación-de-piloto) y [ciclo de tracking](tracking.md#8-ciclo-de-vida-del-tracking) para inicio, parada, relevos, sustitución de placa y recuperación.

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
| Choferes | `/choferes/{dni}` | Crear perfiles sin cuentas Auth, listar, editar y activar/desactivar |
| Buses | `/buses/{placa}`, `/busOperativo` | Alta/baja con ubicación, estado y selección explícita del bus operativo |
| Programación | `/programacionMensual/{mes}`, `/directorioMensualPiloto/{mes}` | Bus previsto y conductores activos como nuevas opciones; conserva la selección inactiva ya guardada |
| Administradores | `/administradores/{uid}` | Crear (Auth + RTDB), listar, editar, eliminar (nodo) |

Al crear una cuenta de administrador, `admin_service.ts` usa una app temporal con `inMemoryPersistence` para no sobrescribir la sesión actual. La sección de asignaciones legadas y la proyección diaria fueron retiradas.

El bus previsto del mes no cambia `/busOperativo`; desactivar un perfil tampoco modifica el GPS ni la autorización técnica. Los límites de concurrencia, el guardado conjunto y la protección del bus operativo se describen en el [flujo administrativo](flows.md#56-flujo-administrativo) y el [esquema R11](firebase-schema.md).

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

El Worker comprueba la raíz de ubicaciones cada minuto y persiste la revisión del servicio, el estado e incidentes por placa candidata y los recorridos cerrados. CENTRAL consulta `GET /api/pulso` con la sesión administrativa
existente; la API autoriza mediante Firebase y lee D1, sin evaluar ni consultar
el tracking. El refresco del navegador y el cron son procesos independientes.
Se conservan modos locales de comprobación manual y programada para desarrollo.

La referencia principal es [pulso.md](pulso.md): funcionamiento, estados e
incidentes (§3–5), memoria, migraciones e historial de recorridos (§6),
indicadores, datos antiguos e historial en CENTRAL (§7), operación y recuperación
puntual (§8), evidencia del MVP (§9) y límites (§10). Los contratos RTDB siguen
en `firebase-schema.md`; los comandos de desarrollo, pruebas y despliegue, en el
[README de CENTRAL](../../AdminWeb/README.md#monitor-pulso-local-y-despliegue-remoto).

La pantalla `/pulso` también ofrece la detención remota de un recorrido activo:
CENTRAL escribe `/pilotoStop/{busId}` y PILOTO ejecuta la parada y publica el
`ack`. El detalle está en [PULSO §7](pulso.md#detención-remota) y
[tracking §8.9](tracking.md#89-detención-remota-desde-central).

#### 3.2.1 Despliegue remoto e integración con CENTRAL (vigilancia activa)

La vigilancia por servicio está publicada y validada según el responsable. Las pruebas del **18/11/2026** corresponden al monitor anterior por placa y se conservan como evidencia histórica.

La configuración, las referencias de publicación y la integridad de migraciones
están consolidadas en [PULSO §8](pulso.md#8-operación-en-producción); las ocho
pruebas, en [§9](pulso.md#9-validación-operativa-del-mvp). Las limitaciones no son
fallos atribuidos a esas pruebas. La evolución posterior pertenece a
[ROADMAP §2.1](../planning/roadmap.md#21-evolución-de-pulso-posterior-al-mvp), sin dar por cerrado
el MVP general del ecosistema.

### 3.3 CRONO (control local desde CENTRAL)

CRONO es el colector independiente que registra las posiciones publicadas por
PILOTO para investigación y futuras predicciones. Su integración administrativa
es **local**: CENTRAL puede supervisarlo cuando ambos se ejecutan en la misma
computadora Windows con el perfil `crono-local`. No existe una API remota de
CRONO, no se publica telemetría en Hosting y una build desplegada de CENTRAL no
habilita estos controles.

```text
CENTRAL /crono → Vite :5175 → /api/crono/v1 → API Python 127.0.0.1:8790
                                                    ↓
                                             Supervisor → Colector → SSE
                                                    ↓
                                             SQLite del modo
```

El lanzador `Crono/launch_central.pyw` es propietario de la API y del supervisor,
inicia un único Vite con el perfil `crono-local` y abre el panel. La CLI y el
lanzador comparten un bloqueo de escritor; el historial se lee en modo de solo
lectura. La API valida el ID token de Firebase y la pertenencia del UID a
`/administradores/{uid}`. Exige un `Host` exacto y un `Origin` canónico en
`POST`; en `GET` valida el `Origin` si está presente. También exige
`Sec-Fetch-Site: same-origin` cuando ese encabezado llega.

El inicio es explícito y exige modo y versión de control; la detención se dirige
al `runId` vigente. La interfaz conserva el estado del supervisor y el historial
de la base elegida. Los cierres históricos no se completan por inferencia:
`confirmed` requiere evidencia positiva, mientras que `unconfirmed` y `unknown`
reflejan ausencia o fallo de esa evidencia.

T08.1 acreditó conectividad HTTPS/SSE acotada con almacenamiento temporal y 0
filas; T08-UI validó el recorrido local con datos ficticios. T08.2, la primera
recopilación operativa persistente, sigue pendiente, igual que el modelo
predictivo y su integración en El Burrito. El detalle técnico está en el
[README de CRONO](../../Crono/README.md#integración-local-con-central-t08-ui);
la decisión, en [ADR-035](../adr/adr-035.md); el flujo, en
[§5.8](flows.md#58-control-local-de-crono).

## 4. Arquitectura de El Burrito

### Entry point, hidratación y splash

```
index.js → src/app/App.tsx → StackNavigator → DrawerNavigator → MapScreen
```

`App.tsx` configura Google Sign-In, cambia Firebase RTDB entre offline/online
según `AppState` e inicia la observación de sesión. Espera la hidratación de
`userStore` y `themeStore` antes de montar `NavigationContainer`; la restauración
de `busSkinStore` no bloquea el arranque. El splash nativo se oculta
en `onReady` mediante `requestAnimationFrame`. Esa secuencia reduce la ventana
de splash sobre una UI vacía, pero no demuestra que todo trabajo asíncrono
posterior haya terminado ni que la primera pantalla esté completamente
pintada. `userStore.observeSession()` toma el UID de Firebase Auth, restaura
solo el perfil local que corresponda a ese UID y consulta RTDB cuando hay
conexión. Sin un perfil local utilizable o uno remoto confirmado, Auth por sí
solo no abre el mapa. Véase [ADR-034](../adr/adr-034.md) y el [flujo de
restauración](flows.md#553-restauración-y-falta-de-conexión).

### Navegación

```
StackNavigator (root)
├── Sin perfil de sesión: Welcome, SignIn, SignUp, ForgotPassword
│   └── AvatarPickerScreen: confirmación de nombre cuando falta completar el perfil
└── Con perfil de sesión:
    ├── Personalización pendiente → ProfilePersonalizationScreen
    └── Personalización resuelta → DrawerNavigator → MapScreen
```

La navegación es declarativa según `isLoggedIn` y `selectNeedsPersonalization`. El Burrito conserva la lectura pública de `/ubicacion_buses` y no depende del login técnico, de la programación ni del selector de bus operativo. No existen rutas
administrativas ni gating por `rol === 'admin'`. El módulo admin fue eliminado
de la app; la evolución está documentada en ADR-025 y en el historial de
`../diagnostics/resolved-bugs/adminweb.md`.

### Stores de Zustand

| Store | Persistencia | Propósito |
|-------|-------------|-----------|
| `userStore` | Perfil en RTDB; caché manual en AsyncStorage mediante `studentProfileCache` | Restauración por UID, estado de sesión, perfil, preferencias confirmadas y omisión pendiente |
| `themeStore` | AsyncStorage manual | isDarkMode |
| `mapStore` | Efímera | command (center) |
| `burritoLocationStore` | Efímera | locations, busMovementStates, movementDisplacements, movementMemory, isConnecting, connectionError, startTracking/stopTracking |
| `drawerStore` | Efímera | isOpen, open/close |
| `busSkinStore` | AsyncStorage manual, sin UID | Apariencia del marcador, independiente del perfil, el tema y el tracking |

El listener de tracking vive en `burritoLocationStore`, no en componentes React. Esto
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
esos pasos no revierte el logout ya confirmado. Se limpia el estado de perfil
y se solicita borrar su caché confirmada y antigua. La marca de omisión
pendiente por UID y la apariencia del Burrito se conservan.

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

### 5.7 Autenticación y publicación de PILOTO

[Consultar sección](flows.md#57-autenticación-y-publicación-de-piloto).

### 5.8 Control local de CRONO

[Consultar sección](flows.md#58-control-local-de-crono).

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

### 8.1 Acceso y bus operativo

[Consultar sección](tracking.md#81-acceso-y-bus-operativo).

### 8.2 Secuencia de INICIAR

[Consultar sección](tracking.md#82-secuencia-de-iniciar).

### 8.3 GPS, heartbeat y watchdog

[Consultar sección](tracking.md#83-gps-heartbeat-y-watchdog).

### 8.4 DETENER

[Consultar sección](tracking.md#84-detener).

### 8.5 Relevos y sustitución del vehículo

[Consultar sección](tracking.md#85-relevos-y-sustitución-del-vehículo).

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
| `../adr/adr-035.md` | Integración local de CRONO en CENTRAL y sus límites. |
| `../../Crono/README.md` | Ciclo, contratos y operación del colector CRONO. |
| `../planning/roadmap.md` | Planificación posterior al MVP y dependencias. |
| `../planning/mvp.md` | Operación del piloto, aceptación de jornada y supuestos de relevo. |
| `../diagnostics/troubleshooting.md` | Incidentes, diagnóstico y soluciones operativas. |
| `../diagnostics/resolved-bugs/` | Historial de bugs resueltos y evidencia de validación. |
| `../../Driver/README.md` | Setup, requisitos y funcionalidad de PILOTO. |
| `../../User/README.md` | Setup, requisitos y funcionalidad de El Burrito. |
| `../../AdminWeb/README.md` | Setup, requisitos y funcionalidad del panel administrativo. |
