# CENTRAL — Panel de administración web

Panel web del Ecosistema El Burrito para la gestión de perfiles de conductores, buses, programación mensual y bus operativo. El acceso requiere un UID registrado en `/administradores/` en Firebase RTDB.

## Stack

| Tecnología | Versión | Propósito |
|------------|---------|-----------|
| React | 19.x | Framework UI |
| TypeScript | 6.x | Tipado estricto |
| Vite | 8.x | Build tool y dev server |
| Firebase JS SDK | 12.x | Auth + Realtime Database |
| react-router-dom | 7.x | Navegación SPA |
| Zustand | 5.x | Estado global |
| Oxlint | 1.75+ | Linting |

## Arquitectura

```
src/
├── App.tsx                          ← Auth gate: sesión → verificación de rol (checking/admin/denied/error)
├── index.css                        ← Punto de entrada de estilos (importa src/styles/*)
├── styles/                          ← Sistema de diseño (tokens + layout + componentes + overlays + pantallas)
├── screen/
│   └── LoginScreen.tsx              ← Formulario de login (DNI + contraseña)
├── navigation/
│   └── AdminNavigator.tsx           ← Rutas del panel (envueltas por el AppShell)
├── features/admin/
│   ├── screen/
│   │   ├── ChoferesScreen.tsx       ← Gestión de conductores (crear, editar, activar/desactivar)
│   │   ├── BusesScreen.tsx          ← Gestión de buses (crear, activar/desactivar, eliminar)
│   │   ├── MonthlyScheduleScreen.tsx ← Programación mensual
│   │   └── AdminsScreen.tsx         ← Gestión de administradores
│   └── services/
│       ├── admin_service.ts         ← Lógica CRUD (Firebase Auth + RTDB)
│       ├── pilotDirectory.ts        ← Cálculo puro del directorio diario
│       ├── pilotDirectoryWriter.ts  ← Escritura serializada y multipath
│       └── admin_check.ts           ← Verificación de rol admin en /administradores/{uid}
├── features/crono/
│   ├── screen/                      ← Estado, control e historial de CRONO
│   ├── services/crono_service.ts    ← Cliente tipado de /api/crono/v1
│   └── cronoPresentation.ts         ← Etiquetas y formatos de estados y cierres
└── shared/
    ├── config/
    │   ├── env.ts                   ← Validación de variables VITE_FIREBASE_*
    │   ├── firebase.ts              ← Inicialización de Firebase (Auth + RTDB)
    │   └── t04Emulators.ts          ← Configuración fija de emuladores T04
    ├── layout/
    │   ├── AppShell.tsx             ← Sidebar + topbar + drawer móvil; provee la sesión (admin)
    │   └── SessionContext.tsx       ← Contexto con los datos del admin en sesión
    ├── ui/                          ← Primitivas reutilizables (Button, Field, Card, Modal, Toast…)
    └── utils/
        ├── dni.ts                   ← Normalización y validación de DNI (8 dígitos)
        ├── format.ts                ← Formateo de fechas, marcas de creación y nombres de admin
        ├── date.ts                  ← Fechas de calendario America/Lima
        └── timeout.ts               ← Helper con timeout para reads de RTDB
```

## Interfaz y diseño

La interfaz usa un **sistema de diseño propio basado en CSS con tokens** (sin dependencias de UI). `src/index.css` solo importa las hojas de `src/styles/`:

| Hoja | Contenido |
|------|-----------|
| `tokens.css` | Variables de diseño (colores, espaciado, radios, sombras, tipografía) |
| `base.css` | Reset, tipografía base e interacciones globales |
| `layout.css` | App shell: sidebar, topbar, contenido y drawer móvil |
| `components.css` | Primitivas reutilizables (botones, campos, cards, badges, etc.) |
| `overlays.css` | Modal, diálogo de confirmación y toasts |
| `screens.css` | Login y pantallas del panel |

- **Tema claro:** cian `#00AEEF`, gris `#F5F5F5`, fondo blanco y texto `#222222`. Tipografía **Barlow** y **Barlow Condensed**, cargadas desde Google Fonts en `index.html`.
- **App shell** (`shared/layout/AppShell.tsx`): sidebar tipo línea de ruta + topbar en escritorio; drawer en móvil. Muestra la identidad del admin en sesión y expone los datos vía `SessionContext`/`useSession`. Las rutas (`AdminNavigator`) se renderizan dentro del shell.
- **Primitivas** (`shared/ui/`): `Button`, `Field`, `Card`/`CardHeader`, `StatCard`, `StatusBadge`/`Badge`, `ToggleSwitch`, `Modal`/`ConfirmDialog`, `Toast` (+ `useToast` en `toastContext.ts`), `EmptyState`/`Spinner`/`LoadingScreen`, `PageHeader` e `Icon` (set de iconos SVG propio).
- **Confirmaciones y avisos:** no se usa `window.confirm`; las acciones se confirman con `ConfirmDialog` y los resultados se comunican con toasts.

## Autenticación y autorización

El acceso usa DNI y contraseña (`{dni}@admin.com`) y requiere que el UID
exista en `/administradores/{uid}`. Un fallo de red o el timeout de 10 s
muestra "No se pudo verificar" con opción de reintentar; no se interpreta
como una denegación de permisos.

El primer administrador se crea manualmente en Firebase Console (cuenta
Auth y nodo RTDB). Los siguientes se crean desde el panel. El flujo técnico
completo se mantiene en la [arquitectura compartida](../docs/architecture/overview.md).

## Módulos del panel

| Módulo | Ruta | Descripción |
|--------|------|-------------|
| **Programación mensual** | `/programacion-mensual` | Seleccionar mes de Lima, bus previsto y conductores activos. Guarda también el directorio mensual de PILOTO. |
| **Choferes** | `/choferes` | Crear, listar, editar y activar/desactivar perfiles. No crea cuentas de Firebase Auth; desactivar conserva el perfil. |
| **Buses** | `/buses` | Crear, listar, activar/desactivar y eliminar buses, y seleccionar el bus operativo. Al crear se inicializa su ubicación inactiva; no se permite eliminar el bus seleccionado. |
| **Administradores** | `/admins` | Crear, editar y retirar el acceso administrativo. Crear genera cuenta Firebase Auth (`{dni}@admin.com`) y nodo en `/administradores/{uid}`. Retirar acceso borra solo el nodo RTDB; la cuenta Auth se elimina manualmente en Firebase Console |
| **PULSO** | `/pulso` | Consultar el estado e historial de seguimiento sin iniciar comprobaciones. Es la pantalla inicial del panel. |
| **CRONO** | `/crono` | Supervisar e iniciar o detener el colector local. Solo se habilita con el perfil `crono-local`; en la build publicada muestra que no está disponible. |

### Programación y bus operativo

1. Abrir Programación mensual, elegir el mes y el bus previsto, seleccionar los conductores y guardar. Solo se ofrecen perfiles activos como opciones nuevas; los inactivos ya guardados permanecen en la programación.
2. Para seleccionar un vehículo, usar **Buses → Seleccionar bus operativo**. Guardar el bus previsto del mes no cambia esa selección, y cambiarla no redirige un recorrido en curso. Para continuar el servicio en otro vehículo, seguir el [flujo de sustitución](../docs/architecture/tracking.md#85-relevos-y-sustitución-del-vehículo).

La sección Asignaciones legadas y el directorio diario se retiraron. La estructura de datos y permisos está en el [esquema Firebase](../docs/architecture/firebase-schema.md); el guardado conjunto y sus límites, en el [flujo administrativo](../docs/architecture/flows.md#56-flujo-administrativo).

## Variables de entorno

Copia `.env.example` a `.env` y completa los valores de tu proyecto Firebase:

```bash
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_DATABASE_URL=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_APP_ID=
VITE_PULSO_API_ORIGIN=
```

Al iniciar, `shared/config/env.ts` valida que las cinco variables de Firebase
existan. Si falta alguna, la app falla de inmediato con un mensaje que indica
cuáles faltan (sin imprimir valores). Las variables `VITE_*` forman parte del
bundle cliente: no son secretos.

`VITE_PULSO_API_ORIGIN` es opcional en local: sin ella, PULSO sigue usando el
proxy `/api/pulso`. En una build de producción sí es necesaria para que la
pantalla alcance el Worker remoto; debe ser un origen HTTPS sin ruta, query ni
credenciales (el cliente añade `/api/pulso`). Su ausencia no impide iniciar el
panel: el error aparece solo al abrir `/pulso`.

## Desarrollo

Desde `AdminWeb/`:

```powershell
npm install
npm run dev
```

El puerto predeterminado del dev server es `http://localhost:5173`; consultar
la URL que imprima Vite si ese puerto está ocupado.

### Entorno local del directorio (T04)

El nombre `t04-local` se conserva para la conexión aislada a Auth y RTDB locales (`npm run dev:t04`, puerto 5174), pero el reconstruidor y la suite de directorio diario de CENTRAL ya no existen. `npm run test:r02` en `AdminWeb/` cubre el calendario y la selección mensual. Los modos R02/R03 de [FirebaseLab](../FirebaseLab/README.md) corresponden a reglas anteriores; no certifican R11.

## CRONO local (solo Windows)

CENTRAL puede supervisar el colector de CRONO en la misma computadora. Esta
integración no se publica: usa loopback, no crea un servicio remoto y no expone
telemetría ni resultados en Hosting. La referencia técnica del subsistema está
en el [README de CRONO](../Crono/README.md#integración-local-con-central-t08-ui).

### Requisitos y arranque

- Windows, Python 3.13 o posterior con Tkinter y `pythonw.exe`.
- Node.js 20.19+ en la rama 20, o 22.12 y posterior.
- Dependencias instaladas en `AdminWeb/`.
- Configuración cliente de Firebase disponible para el perfil `crono-local`.

El procedimiento soportado es el lanzador, no `npm run dev`:

```powershell
# Desde la raíz del monorepo, una sola vez:
.\Crono\create_central_shortcut.ps1
# Después, abrir el acceso directo «CENTRAL local» o ejecutar:
& .\Crono\.venv\Scripts\pythonw.exe .\Crono\launch_central.pyw
```

El lanzador abre `http://127.0.0.1:5175` y mantiene la API en
`http://127.0.0.1:8790`. `npm run dev:crono` solo inicia Vite con el perfil
`crono-local`; sin el lanzador no hay API ni supervisor.

### Operación

En `/crono`, la pestaña `Operativo` o `Experimental` selecciona el modo del
historial y del próximo inicio. La pantalla no inicia una recopilación al
entrar. **Iniciar** abre una sesión nueva y **Detener ejecución** solicita el
cierre del `runId` actual. La interfaz consulta cada 5 s con una ejecución activa
y cada 15 s en espera.

Cerrar el navegador no detiene CRONO. La ventana del lanzador conserva los
servicios y **Salir** drena las solicitudes, detiene la ejecución propia y espera
su cierre. Si el SSE tarda en detectar la detención, la salida puede tardar
alrededor de un minuto; no hay un máximo garantizado.

### Seguridad y límites de entorno

`readCronoApiUrl()` solo devuelve `/api/crono/v1` con `DEV` y el modo
`crono-local`; fuera de ese perfil la ruta muestra «CRONO no está disponible» y
no realiza solicitudes de loopback. El proxy envía `Host` y `Origin` canónicos
de `127.0.0.1`; la API los valida, junto con `Sec-Fetch-Site`, el ID token de
Firebase y la pertenencia del UID a `/administradores/{uid}`.

Con el lanzador, `CRONO_API_ORIGIN` solo admite `http://127.0.0.1:<puerto>` con
puerto explícito, distinto de 80 y 5175. Vite exige el mismo origen canónico y
rechaza el puerto omitido o el 80. No se acepta `localhost`, IPv6, ruta, query
ni credenciales. La build publicada de CENTRAL no habilita esta integración.

Los cierres históricos no se completan por inferencia: `Cierre confirmado`
requiere evidencia positiva; las filas antiguas sin esa evidencia muestran
`Sin evidencia`. La primera recopilación operativa persistente (T08.2) sigue
pendiente y no se inicia desde una build publicada.

## Monitor PULSO (local y despliegue remoto)

El monitor vive en `monitor/` y se ejecuta aparte del panel. Su MVP quedó
implementado, desplegado y validado operativamente el **18/11/2026**. El
historial de recorridos se publicó y validó en producción el **05/12/2026**
([registro de entrega](../docs/engineering/versioning-and-releases.md#14-historial-de-recorridos-de-pulso)).
El [documento principal de PULSO](../docs/architecture/pulso.md)
explica funcionamiento, indicadores, límites y evidencia; aquí se mantienen los
procedimientos para desarrollar, probar y operar sus componentes.

### Entornos y configuración

Prerrequisitos: Node.js **>=24.12.0**, dependencias de AdminWeb y
`monitor/worker`, Firebase CLI y Java 21 para emuladores. Las pruebas de navegador
usan Chrome/Chromium instalado o Edge; `PULSO_CHROME` permite indicar su ruta.
En Windows, el runner de integración utiliza el JBR de Android Studio.

| Entorno | Uso y configuración |
|---------|---------------------|
| Base local | `npm run dev` en `monitor/worker` usa loopback:8787 y habilita `/evaluate`; por sí solo no configura destino ni D1. |
| `memory-local` | D1 `pulso-memory-local` (`PULSO_DB`, `remote:false`, `d1-local`). Por defecto apunta a RTDB:9000 con namespace `demo-pulso-memory`; configurar destino local y token temporal. |
| `operative` | Diagnóstico manual desde loopback contra la raíz pública operativa; memoria desactivada y sin cron configurado. No usar para el sandbox. |
| `production` | Worker `pulso-monitor`, modo `cloudflare`, memoria `d1`, D1 `pulso-memory-production`; lee la raíz pública sin placa fija. Configuración en `monitor/worker/wrangler.jsonc`. |
| CENTRAL `pulso-local` | Auth:19099 y RTDB:19000, proyecto `demo-pulso-api`. No carga `.env` operativo; proxy HTTP loopback hacia `PULSO_WORKER_ORIGIN` (por defecto :8787). |

La API requiere `PULSO_ADMIN_PROJECT_ID`, `PULSO_ADMIN_RTDB_ORIGIN` y
`PULSO_ADMIN_RTDB_NAMESPACE`. En emuladores, proyecto/namespace deben coincidir
y empezar con `demo-`; en producción corresponden a `burritounmsm` y su RTDB.
Sin configuración válida la autorización falla cerrado.

CENTRAL usa `VITE_PULSO_API_ORIGIN` en producción (ver Variables de entorno).
`PULSO_CENTRAL_ORIGIN` fija el origen permitido del panel. El cliente reutiliza
el ID token de la sesión; no se configura otra contraseña ni se guardan tokens
administrativos en el Worker. `FIREBASE_ID_TOKEN` solo se necesita para la
lectura del tracking en el modo local autenticado.

### Desarrollo local con memoria y CENTRAL

1. Desde la raíz de AdminWeb, iniciar `npm run emulators:pulso` en una terminal.
   Reserva 19000/19099/14400/14500 y carga las reglas versionadas de FirebaseLab.
2. Preparar identidad Auth local, su nodo `/administradores/{uid}` y el tracking
   de prueba. Los fixtures de `monitor/worker/tests/pulsoScreen.integration.test.ts`
   muestran el alta, perfil y datos necesarios; el comando de emuladores no los
   crea por sí solo. Nunca usar credenciales ni datos operativos.
3. En `monitor/worker/.dev.vars.memory-local` (ignorado por Git), configurar el
   destino de esos emuladores y un ID token temporal emitido por su Auth:

```dotenv
RTDB_ORIGIN=http://127.0.0.1:19000
RTDB_NAMESPACE=demo-pulso-api
PULSO_ADMIN_PROJECT_ID=demo-pulso-api
PULSO_ADMIN_RTDB_ORIGIN=http://127.0.0.1:19000
PULSO_ADMIN_RTDB_NAMESPACE=demo-pulso-api
FIREBASE_ID_TOKEN=<ID_TOKEN_TEMPORAL_DEL_EMULADOR>
```

4. Desde `monitor/worker`, aplicar las migraciones locales y arrancar el Worker:

```bash
npx wrangler d1 migrations apply pulso-memory-local --env memory-local --local
npm run dev -- --env memory-local
```

5. Para simular comprobaciones cada minuto, abrir otra terminal en
   `monitor/worker` y ejecutar `npm run watch:local`; Ctrl+C detiene ese reloj.
   Wrangler expone la entrada de prueba, pero no dispara el cron automáticamente.
   Para una comprobación manual: `GET http://127.0.0.1:8787/evaluate` con
   `X-Pulso-Local: 1`. La API de lectura no exige esa cabecera: usa Bearer.
6. En otra terminal, desde AdminWeb, ejecutar `npm run dev:pulso`, iniciar sesión
   con la cuenta del emulador y abrir `/pulso`. El token temporal del lector debe
   renovarse si vence; no es una solución de autenticación continua de producción.

Los tres procesos (emuladores, Worker y Vite) son distintos; `watch:local` es
opcional para el reloj simulado. Ninguno de estos pasos requiere desplegar.

### Pruebas y comprobaciones previas

Desde la raíz de AdminWeb:

```bash
node --test monitor/tests/evaluateTracking.test.ts
npm run test:pulso
npm run test:pulso:integration
npm run lint
npm run build
```

Desde `monitor/worker`:

```bash
npm run typecheck
npm test
npm run test:api:integration
```

Las integraciones de pantalla y API arrancan Auth/RTDB y D1 locales y preparan
sus propios fixtures. Ejecutarlas secuencialmente, con 19000/19099/14400/14500
libres; no dejar `emulators:pulso` abierto para esas suites. Los runners rechazan
puertos ocupados y no reutilizan un emulador ajeno.

La integración histórica `npm run test:integration` del Worker es distinta:
requiere Auth:9099/RTDB:9000, namespace `demo-el-burrito-i03i04`, reglas del
laboratorio que permitan `/privado/{uid}` al propio usuario y denieguen el tracking
a esa identidad. No inicia esos emuladores. Habilitarla con
`PULSO_RUN_EMULATOR_TESTS=1`; sin esa variable queda omitida, no aprobada.
La evidencia histórica de las 237 pruebas está en PULSO §9; no sustituye una
ejecución actual de las suites.

### Migraciones y publicación en producción

El contrato vigente del Worker requiere las migraciones `0001`–`0005` (incluidas
`service_checks` y `tracking_trips`); el estado operativo informado está en el
[registro de entrega](../docs/engineering/versioning-and-releases.md#12-estado-de-la-simplificación-operativa).
La migración `0005` es aditiva y debe aplicarse antes de publicar el Worker que
archiva recorridos. Un Worker anterior a `0005` ignora `tracking_trips`. En
`pulso-memory-production`, `0005` está aplicada desde el 05/12/2026, sin
migraciones pendientes y con `PRAGMA quick_check` correcto.
Para mantenimiento futuro, revisar primero cuenta, entorno, binding, UUID y
migraciones pendientes contra `wrangler.jsonc`. Antes de ejecutar los pasos
aplicables, seguir la [política de publicación y fijación del SHA](../docs/engineering/versioning-and-releases.md#8-central-y-pulso).
Ejecutar cada comando junto con su comprobación y detener la secuencia ante un error.

Para una entrega del Worker, desde `AdminWeb/monitor/worker`, verificar primero
el empaquetado y las migraciones pendientes:

```powershell
npx wrangler deploy --env production --dry-run
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Falló el dry-run del Worker. No continuar.' }
npx wrangler d1 migrations list pulso-memory-production --env production --remote
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'No se pudo consultar D1. No continuar.' }
```

El dry-run no publica ni migra D1 y no sustituye la inspección del destino remoto.
Ejecutar el siguiente bloque solo si hay migraciones pendientes y autorizadas:

```powershell
npx wrangler d1 migrations apply pulso-memory-production --env production --remote
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Falló la migración D1. No desplegar.' }
```

No borrar tablas ni repetir SQL de inicialización. Si se aplicó una migración,
verificar integridad y conservación de datos antes de continuar; detenerse ante
discrepancias. Publicar y observar el Worker:

```powershell
npx wrangler deploy --env production
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Falló el despliegue del Worker. No continuar.' }
```

Con el despliegue confirmado, observar el Worker en una terminal aparte:

```powershell
npx wrangler tail --env production
```

`wrangler tail` es una observación manual, no una comprobación con código de
salida: detenerlo con Ctrl+C al terminar es normal y su código de salida no se
evalúa. En una entrega conjunta, no continuar a Hosting sin confirmar que el
Worker responde a `/api/pulso` sin errores de configuración (por ejemplo, al
abrir `/pulso` en CENTRAL con sesión administrativa y observar la respuesta en
`wrangler tail`). Si no se puede confirmar el funcionamiento, detener el
procedimiento y no publicar Hosting. No confundir una ejecución cron correcta
con un incidente de fuente.

Para publicar Hosting, desde `AdminWeb/`, confirmar primero el proyecto de destino
y el valor de `VITE_PULSO_API_ORIGIN` para la compilación de producción:

```powershell
npm run build
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Falló la compilación. No publicar Hosting ni reutilizar dist/.' }
firebase deploy --only hosting --project burritounmsm
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'Falló el despliegue de Hosting. No dar la entrega por publicada.' }
```

Confirmar que el release finalizó y verificar la
correspondencia de los archivos publicados con `dist/`, rewrite `/pulso`, CORS y
rechazo de consultas sin autorización. Verificar además con sesión administrativa;
no registrar tokens ni URLs autenticadas. `/evaluate` debe seguir bloqueado en
remoto. Las referencias de publicación y compatibilidad de rollback están en
[PULSO §8](../docs/architecture/pulso.md#8-operación-en-producción).

### Recuperación puntual del recorrido EAP-439

**Ejecutado históricamente el 05/12/2026.** Sobre un respaldo privado de 3395
observaciones se identificaron 21 períodos cerrados de `EAP-439`. Se excluyó el
período del 28/11 por evidencia insuficiente de su inicio. Primero se recuperó el
recorrido originalmente autorizado del martes 1/12/2026 (17:02:12–21:29:12,
`America/Lima`); después, con autorización expresa del responsable, se recuperaron
los otros 19 mediante el mismo script. Todas las inserciones usaron timestamps y
`check_id` originales y las comprobaciones del script contra D1, sin duplicados.
El total histórico aproximado es de 56 h 13 min de actividad declarada, no de
circulación efectiva. La ampliación de 1 a 20 recorridos fue una excepción
puntual autorizada; no se implementó un backfill general. El estado final quedó
con `origin=reconstructed` (20) y `origin=observed` (1).

**Instrucciones reutilizables.** Las siguientes instrucciones sirven para una
recuperación puntual autorizada de un período ya cerrado y con evidencia
verificable. No autorizan por sí solas nuevas recuperaciones, no sustituyen la
autorización del responsable y no completan evidencia faltante. Requieren `0005`
aplicada, el cierre ya observado en D1 y el `started_at` original en milisegundos.
El Worker limpia `observed_trip_started_at` al observar `false`; si no se conservó
ese valor, no se sustituye por una hora aproximada.

Desde `AdminWeb/monitor/worker`, revisar primero en modo solo lectura:

```powershell
$env:PULSO_TRIP_SOURCE = '["operative-public","https://burritounmsm-default-rtdb.firebaseio.com","burritounmsm-default-rtdb"]'
$placa = 'EAP-439'
$inicio = Read-Host 'started_at original de EAP-439, en ms'
$sqlFile = Join-Path $env:TEMP 'pulso-trip-reconstruction.sql'

$sql = node scripts/reconstruct-trip.ts preview - $placa $inicio
if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar la consulta' }
$sql | Set-Content -LiteralPath $sqlFile -Encoding ascii
npx wrangler d1 execute pulso-memory-production --env production --remote --file $sqlFile
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'No se pudo ejecutar la vista previa. No continuar.' }
```

Continuar solo si devuelve **un único candidato** y coinciden la fuente, la placa,
el inicio, el fin observado y la duración. Guardar `start_check_id` y
`end_check_id`. Si devuelve cero o más de uno, detenerse: el script no completa
evidencia faltante. El argumento `-` toma la fuente desde `PULSO_TRIP_SOURCE`
porque PowerShell 5.1 elimina las comillas del JSON.

Insertar con los dos identificadores revisados y verificar:

```powershell
$checkInicio = Read-Host 'start_check_id revisado'
$checkFin = Read-Host 'end_check_id revisado'

$sql = node scripts/reconstruct-trip.ts insert - $placa $inicio $checkInicio $checkFin
if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar la inserción' }
$sql | Set-Content -LiteralPath $sqlFile -Encoding ascii
npx wrangler d1 execute pulso-memory-production --env production --remote --file $sqlFile
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'No se pudo ejecutar la inserción. No continuar.' }

$sql = node scripts/reconstruct-trip.ts verify - $placa $inicio
if ($LASTEXITCODE -ne 0) { throw 'No se pudo generar la verificación' }
$sql | Set-Content -LiteralPath $sqlFile -Encoding ascii
npx wrangler d1 execute pulso-memory-production --env production --remote --file $sqlFile
if (-not $? -or $LASTEXITCODE -ne 0) { throw 'No se pudo ejecutar la verificación.' }
```

La inserción conserva los `check_id` reales, usa `origin='reconstructed'` y es
idempotente por `(source_key, bus_id, started_at)`. Si la inserción devuelve cero
filas, ejecutar `verify`: puede ser una fila ya insertada o una evidencia que ya
no coincide; no reintentar a ciegas. La verificación debe mostrar el inicio y el
fin esperados y `origin='reconstructed'`.

Con el Worker y CENTRAL ya publicados, la recuperación no exige volver a
desplegarlos: confirmar que `GET /api/pulso` devuelve el recorrido y que la
tarjeta lo muestra. En una entrega nueva, desplegar el Worker y publicar CENTRAL
después de la recuperación. Si un rollback pierde un cierre, PULSO no inventa la
hora: la fila queda sin archivar y se marca `superseded=1` al abrir un período
posterior; el índice abierto único no bloquea ese nuevo recorrido. Ver
[PULSO §8](../docs/architecture/pulso.md#8-operación-en-producción).

### Mantenimiento de la vigilancia

Ante falta de comprobaciones nuevas, contrastar antigüedad en CENTRAL, salida de
`wrangler tail`, trigger/interruptor y último registro D1. La configuración se
valida antes de leer tracking. Revisar `memory-*`/errores de configuración como
fallos del monitor; una fuente inaccesible puede estar correctamente registrada.
No ejecutar evaluaciones remotas ni alterar el bus para probar el monitor.

Para suspender con autorización, cambiar en `env.production` de `wrangler.jsonc`
`PULSO_SCHEDULE_ENABLED` a la cadena `"false"` y `triggers.crons` a `[]`; integrar
el cambio y publicar desde ese SHA con el procedimiento anterior. Comprobar la
propagación. El interruptor apagado devuelve `schedule-disabled` en el handler programado sin
evaluar ni persistir; omitir la clave `crons` no elimina triggers publicados.
Los cambios de cron pueden tardar hasta 15 minutos. La API sigue leyendo D1 si su
configuración y autorización son válidas; los registros se vuelven antiguos.

No limpiar memoria, cerrar incidentes ni simular inactividad para apagar el cron.
Para reanudar, restaurar ambos valores, integrar el cambio, publicar y verificar ejecuciones nuevas;
la memoria compatible conserva el período y los incidentes. Cambiar umbrales o
`state_version` requiere revisar compatibilidad, no reinicializar automáticamente.
Los parámetros y la retirada de triggers se describen también en la
[referencia oficial de Wrangler](https://developers.cloudflare.com/workers/wrangler/commands/d1/)
y en [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/).

## Build y vista previa local

```bash
npm run build          # genera dist/
npm run preview        # preview local de la build
```

La configuración de Firebase Hosting (`firebase.json`) sirve desde `dist/` con rewrites SPA y cache de assets. Para publicar, consultar [los comandos de producción](#migraciones-y-publicación-en-producción). Firebase Console es la fuente del historial de Hosting.

## Linting

```bash
npm run lint           # ejecuta Oxlint
```

## Compatibilidad

- **Plataforma:** web (cualquier navegador moderno)
- **No es móvil:** este panel es exclusivamente web, no tiene versión móvil

## Documentación relacionada

La documentación compartida está en `../docs/` dentro del monorepo:

- [Versionado y publicación](../docs/engineering/versioning-and-releases.md): política del MVP e identificación de despliegues de CENTRAL y PULSO.
- [Arquitectura](../docs/architecture/overview.md): flujos e implementación entre aplicaciones.
- [PULSO](../docs/architecture/pulso.md): referencia técnica y operativa del monitor y validación de su MVP.
- [Esquema Firebase](../docs/architecture/firebase-schema.md): nodos, payloads y permisos.
- [Decisiones](../docs/adr/README.md): criterios arquitectónicos.
- [Diagnóstico](../docs/diagnostics/troubleshooting.md): problemas conocidos y limitaciones.

Las instrucciones específicas para asistentes se mantienen en [AGENTS.md](AGENTS.md).
