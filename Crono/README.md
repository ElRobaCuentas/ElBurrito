# CRONO

Subsistema del Ecosistema El Burrito dedicado a aprender del comportamiento real
del transporte universitario y a estimar los tiempos de llegada a sus diez
paraderos.

## Propósito

CRONO busca producir estimaciones de tiempo de llegada a partir del
comportamiento observado del Burrito, no de una geometría de recorrido asumida.
El objetivo final es que la comunidad universitaria disponga de referencias de
llegada más realistas, considerando las condiciones variables del tránsito.

## Relación con el Ecosistema El Burrito

CRONO vive en el directorio `Crono/` del monorepo, pero es un subsistema con
ciclo, dependencias y despliegue propios. T07-B incorpora un escenario local en
FirebaseLab y una variante experimental de PILOTO para validar el recopilador.
La integración administrativa local con CENTRAL está implementada y validada en
T08-UI; no publica resultados ni conecta el panel publicado con el colector.

- **Acordado:** la recopilación experimental no modifica la configuración ni
  las reglas de Firebase de producción.
- **Implementado:** CENTRAL puede supervisar e iniciar o detener el colector
  cuando se ejecuta en la misma computadora con el perfil `crono-local` y el
  lanzador de Windows. El procedimiento está en el
  [README de CENTRAL](../AdminWeb/README.md#crono-local-solo-windows).
- **Pendiente:** la primera recopilación operativa persistente (T08.2), la
  aprobación administrativa de sesiones, el modelo predictivo y la integración
  de predicciones en El Burrito.

## Independencia respecto a PULSO

PULSO observa recorridos en curso y presenta información operativa en tiempo
real. CRONO aprende de telemetría histórica y experimental para producir
estimaciones. Ambos pueden compartir origen de datos en el futuro, pero no
comparten responsabilidades, almacenamiento ni ciclo de vida.

- **Acordado:** los datos operativos de PULSO no se mezclan con los datos
  experimentales de CRONO.
- **Pendiente:** definir si CRONO consumirá telemetría derivada de la operación y
  bajo qué condiciones de separación.

## Responsabilidades previstas

| Directorio | Responsabilidad | Estado |
|------------|-----------------|--------|
| `crono/` | Configuración validada, fuentes, contrato de sesiones y bloqueo de escritores | Implementado |
| `collector/` | Recopilación REST Streaming (SSE) y reconstrucción de telemetría | Implementado; validado experimentalmente con datos sintéticos y GPS físico |
| `storage/` | Persistencia local SQLite de sesiones, telemetría y eventos | Implementado |
| `local_service/` | Supervisor, API HTTP loopback, autorización administrativa y ciclo de vida local | Implementado; validado de extremo a extremo |
| `launch_central.pyw`, `create_central_shortcut.ps1` | Lanzador gráfico de CENTRAL local y acceso directo de Windows | Implementado |
| `tests/` | Pruebas de configuración, sesiones, almacenamiento, recopilación, API y lanzador | Implementado |
| `docs/` | Documentación e investigación | README y bitácora |
| `data/` | Datos locales de trabajo, excluidos de Git | Estructura creada |

## Arquitectura conceptual

El Burrito se modela como un **origen dinámico**: su posición cambia y no se
asume un recorrido fijo. Los **diez paraderos** se modelan como **destinos
fijos**. La estimación de llegada se aprende del comportamiento observado.

```
Telemetría histórica + datos en tiempo real
                  │
                  ▼
        Aprendizaje y estimación        (pendiente)
                  │
                  ▼
   Tiempo estimado de llegada a cada paradero
```

- **Acordado:** el modelo no depende de la polilínea del recorrido.
- **Acordado:** deben considerarse horas pico, detenciones variables, atajos y
  cambios de sentido.
- **Propuesto:** combinar telemetría histórica con datos en tiempo real.
- **Pendiente:** diseñar las variables, el almacenamiento, el método de
  aprendizaje y la validación experimental.

## Modos de ejecución y aislamiento (T04)

CRONO exige una selección explícita de modo. No existe un modo predeterminado ni
un fallback automático entre entornos.

| Modo | Fuente | Almacenamiento previsto | Clasificación |
|------|--------|-------------------------|---------------|
| Operativo | RTDB de producción | `data/operativo.db` | Operativa |
| Experimental | FirebaseLab local | `data/experimental.db` | Experimental |

### Fuentes verificadas

- Producción: `https://burritounmsm-default-rtdb.firebaseio.com`, namespace
  `burritounmsm-default-rtdb` (tomado de `AdminWeb/README.md`).
- Experimental: `https://demo-el-burrito-i03i04.firebaseio.com`, namespace
  `demo-el-burrito-i03i04`, emulador RTDB `127.0.0.1:9000` (tomado de
  `FirebaseLab/firebase.json` y `Driver/android/app/build.gradle` con
  `pilotLab`).

Ambos modos tienen como única ruta autorizada `/ubicacion_buses`. T06 verificó
los destinos sin conectarse a los servicios ni usar credenciales.

### Reglas implementadas

| Regla | Implementación |
|-------|----------------|
| R01 | `resolve_config()` exige el modo como argumento obligatorio. |
| R02 | `None`, cadena vacía o modo desconocido se rechazan; no hay valor por defecto. |
| R03 | Cada modo deriva su único archivo de almacenamiento canónico. |
| R04 | Fuente, namespace, endpoint, puerto, clasificación y almacenamiento deben coincidir con el modo. |
| R05 | `RunConfig` y `SourceIdentity` son `dataclass(frozen=True)`. |
| R06 | `read_only=True` y ruta fija `/ubicacion_buses`; el cliente HTTP de T06 solo emite `GET`. |
| R07 | Solo una sesión operativa con estado `aceptada` es elegible para entrenamiento. |
| R08 | `fallback_allowed=False`; una fuente experimental nunca se sustituye por producción. |

Las rutas se resuelven desde la ubicación del paquete, no desde el directorio de
ejecución. Las rutas equivalentes se normalizan y se comparan contra el destino
canónico; un intento de apuntar al archivo del otro modo se rechaza.

### Uso mínimo

```python
from crono import resolve_config

config = resolve_config("operativo")  # o "experimental"
```

`resolve_config()` sin argumento, con `None` o con un modo desconocido falla; no
hay valor por defecto.

### Contrato de sesiones

`CollectionSession` identifica una futura sesión con identificador, modo,
fuente, inicio con zona horaria, clasificación y estado de validación. El estado
inicial es `pendiente`. La elegibilidad para entrenamiento productivo se calcula
así:

| Modo | Estado | Elegible |
|------|--------|----------|
| Operativo | `pendiente` | No |
| Operativo | `aceptada` y cerrada | Sí |
| Operativo | `aceptada` y abierta | No |
| Operativo | `excluida` | No |
| Experimental | Cualquiera | No |

### Ubicación de los módulos

La configuración y el contrato de sesiones viven en el paquete `crono/`, no en
`collector/` ni en `storage/`. Son reglas transversales que deben validarse
antes de cualquier recopilación o persistencia; separarlas evita que la futura
lógica de recopilación controle su propio aislamiento.

### Garantías y límites de T04

- **Comprobado por código:** validación de modo, fuente, endpoint, namespace,
  puerto, almacenamiento, inmutabilidad y elegibilidad.
- **Cubierto por T06:** el recopilador recibe `RunConfig` y deriva su destino de
  esa configuración. Sigue pendiente validar los permisos efectivos del origen
  y aplicar la elegibilidad en un pipeline de entrenamiento.
- **Cubierto por T05:** la separación física y lógica de ambas bases SQLite.

## Persistencia SQLite (T05)

T05 incorpora el almacenamiento local. Cada modo abre exclusivamente su base
canónica mediante `open_store(RunConfig)`. No se acepta una ruta arbitraria ni
se reutiliza la base del otro modo.

### Identidad y protección de apertura

- `PRAGMA application_id = 0x43524F4E` y `PRAGMA user_version = 2`.
- La tabla `store_metadata` registra `schema_name=crono`, `schema_version`,
  `mode`, `classification`, `source_kind`, `source_url` y `source_namespace`.
- Una base existente se verifica antes de habilitar WAL. Se rechazan modo,
  clasificación o fuente distintos, versiones desconocidas, esquemas
  incompletos o manipulados y archivos que no sean bases CRONO.
- El esquema efectivo se compara contra una definición canónica construida en
  memoria: tablas, restricciones `CHECK`, índices, disparadores y objetos
  internos. Se rechaza cualquier objeto faltante, extra o con definición
  distinta, aunque comparta nombre. No hay reparación ni migración automática.
- Una base desconocida o vacía no se sobrescribe, elimina ni repara
  automáticamente.
- Se exige la ruta canónica absoluta. Se rechazan enlaces simbólicos, uniones,
  archivos no regulares y alias que apunten al archivo del otro modo.

### Esquema

| Tabla | Columnas |
|-------|----------|
| `sessions` | `id`, `mode`, `source`, `started_at`, `ended_at`, `validation_status`, `notes` |
| `telemetry` | `id`, `session_id`, `bus_id`, `latitude`, `longitude`, `speed`, `heading`, `published_at`, `received_at`, `is_active` |
| `collection_events` | `id`, `session_id`, `event_type`, `timestamp`, `details` |

Las tablas usan `STRICT`. Los timestamps se guardan como milisegundos Unix.
`speed` y `heading` admiten `NULL` para distinguir un dato ausente de un cero
real. `details` se guarda como JSON estructurado. Las sesiones nacen en estado
`pendiente`; `mode` y `source` son inmutables y no se permite cerrar una sesión
antes de su inicio.

### Deduplicación

La unicidad de una publicación se define por `session_id`, `bus_id`, `latitude`,
`longitude`, `published_at`, `speed`, `heading` e `is_active`. `received_at`
queda excluido para que una misma publicación reenviada sea idempotente. La
comparación usa `quote(speed)` y `quote(heading)` para distinguir `NULL` de
`0.0`.

Se conservan publicaciones con el mismo estado pero distinto `published_at`, una
detención con `is_active=false` y timestamp idéntico, y publicaciones tardías o
fuera de orden. No existe un identificador único de publicación en el contrato
de origen; por eso dos latidos consecutivos idénticos en todos los campos se
tratan como una sola publicación.

La comprobación previa de identidad exacta evita reinsertar un duplicado. Si
una inserción falla por unicidad, solo se devuelve `False` cuando la identidad
exacta ya existe; cualquier otra violación de unicidad o integridad se eleva
como `StorageIntegrityError`. Así una restricción adicional no se confunde con
una publicación repetida.

### Configuración de SQLite

- `PRAGMA foreign_keys = ON` verificado al abrir.
- `journal_mode = WAL`.
- `synchronous = FULL`.
- `busy_timeout = 5000`.
- Transacciones explícitas con `BEGIN IMMEDIATE`, `COMMIT` y `ROLLBACK`.
- SQL parametrizado; no se concatenan valores en las consultas.
- Enteros de tiempo validados dentro del rango con signo de SQLite
  (`1..2^63-1`); las conversiones numéricas que desbordan se rechazan.
- `speed` exige un valor finito en la API y la restricción SQL bloquea
  infinitos sin imponer un límite físico arbitrario. `NULL` sigue siendo
  distinto de `0.0`.

### API mínima

```python
from crono import resolve_config
from storage import open_store

store = open_store(resolve_config("operativo"))
store.create_session(session)
store.record_telemetry(
    session_id="sesion-001",
    bus_id="ABC-123",
    latitude=-12.056,
    longitude=-77.084,
    speed=0.0,
    heading=90.0,
    published_at=1796472000000,
    received_at=1796472001000,
    is_active=True,
)
store.record_event("sesion-001", "inicio", 1796472000000)
store.close_session("sesion-001", 1796472060000)
store.close()
```

La API también expone `get_session`, `list_open_sessions`, `list_telemetry`,
`list_events`, `is_session_eligible_for_training`, `transaction` y `close`.
`transaction` rechaza el anidamiento público; las operaciones internas
participan de la transacción externa. `close` devuelve un `CloseResult` con el
estado del checkpoint y del cierre. Un checkpoint ocupado se informa sin
tratarlo como error. Ante un error de SQLite se registra `last_close_result` y
se eleva `StorageCloseError` después de intentar cerrar. Si falla el cierre de
la conexión, se conserva la referencia para reintentar; solo después de un
cierre confirmado, una llamada posterior devuelve `already_closed=True`.
Si el bloque `with` ya tenía una excepción, se conserva y se agrega una nota
con el error de cierre.

### Correcciones T05-R01

Tras una verificación independiente se corrigieron cinco defectos:

- La validación de esquema compara definiciones efectivas, no solo nombres.
- `record_telemetry()` solo trata como duplicado una identidad exacta
  confirmada; otras violaciones de unicidad se propagan.
- `transaction()` rechaza el anidamiento público antes de ejecutar contenido.
- `close()` informa el checkpoint ocupado y los errores de SQLite, y siempre
  intenta cerrar la conexión.
- La validación numérica rechaza enteros fuera del rango de SQLite,
  conversiones que desbordan e infinitos; la restricción SQL también bloquea
  `speed` infinito.

La versión de esquema pasó a `2`. No se implementó migración: una base con
`user_version=1` se rechaza y debe recrearse.

### Cierre técnico T05-R02

La verificación independiente de T05-R01 obtuvo 20/20 en pruebas dirigidas,
pero dejó dos puntos pendientes: el reintento informaba un cierre que no había
ocurrido y la prueba de terminación abrupta no ejecutaba el cierre de sesión.
T05-R02 corrige el estado del reintento y verifica la reversión de un cierre de
sesión pendiente. Pasaron 6/6 pruebas dirigidas y 84/84 en la suite completa.
El detalle y la evidencia están en la entrada T05-R02 de la bitácora.

### Garantías y límites de T05

- **Comprobado por código:** aislamiento físico, identidad de base, esquema
  canónico, integridad referencial, deduplicación con identidad exacta,
  validación numérica, rollback, transacciones agrupadas, persistencia,
  rechazo de alias, cierre observable y terminación abrupta del proceso sin
  cierre ordenado.
- **Cubierto por T06:** integración con la API de almacenamiento existente.
  Siguen pendientes la aprobación administrativa de sesiones y la aplicación de
  la elegibilidad en el pipeline de entrenamiento.
- **Limitación:** la base no cifra datos en reposo. Las ubicaciones físicas de
  una prueba pueden revelar información sensible y deben manejarse como tales.
- **Limitación:** la deduplicación depende de los campos disponibles en
  `/ubicacion_buses`; no puede resolver publicaciones distintas que sean
  idénticas en todos esos campos.
- **Limitación del origen:** Firebase RTDB conserva solo la última ubicación
  publicada por vehículo, no un historial completo. Una publicación perdida
  durante una desconexión puede ser irrecuperable.
- **Limitación operativa:** T06 registra el inicio de cada sesión y las
  reconexiones dentro de ella. No detecta ni repara automáticamente una sesión
  que quedó abierta por una terminación abrupta.
- **Criterio obligatorio:** la elegibilidad preliminar de `CollectionSession`
  no consulta la base. El criterio obligatorio para entrenamiento es
  `TelemetryStore.is_session_eligible_for_training()`, que exige sesión
  persistida, operativa, aceptada y cerrada.
- **Checkpoint incompleto:** un checkpoint ocupado por lectores concurrentes no
  confirma pérdida de datos; los datos confirmados siguen en WAL y se
  recuperan al reabrir.
- **Alcance de la terminación abrupta:** la prueba de proceso terminado con
  `os._exit()` verifica que sobreviven las escrituras confirmadas y que se
  revierten la telemetría, los eventos y el cierre de sesión pendientes. No
  prueba resistencia a cortes de energía ni a fallos del disco.

## Recopilador de telemetría (T06)

El recopilador local está implementado. T06 lo verificó con transporte simulado;
T07 comprobó HTTP/SSE real contra FirebaseLab con publicaciones ficticias y
SQLite temporal. T07-B observó GPS físico mediante PILOTO Lab USB y persistió
la sesión experimental. **Esto no valida la recopilación operativa en producción.**

### Comandos de ejecución

Desde `C:\Burrito\Crono`, únicamente en la etapa autorizada para cada entorno:

```powershell
# T07: FirebaseLab, después de autorizar el escenario de lectura.
.\.venv\Scripts\python.exe -m collector collect --mode experimental
# T08.2: producción, únicamente tras la autorización correspondiente.
.\.venv\Scripts\python.exe -m collector collect --mode operativo
```

| Modo | Destino efectivo | Base local |
|------|------------------|------------|
| `experimental` | `http://127.0.0.1:9000/ubicacion_buses.json?ns=demo-el-burrito-i03i04` | `data/experimental.db` |
| `operativo` | `https://burritounmsm-default-rtdb.firebaseio.com/ubicacion_buses.json` | `data/operativo.db` |

La CLI exige el modo y no admite URL, ruta RTDB ni base arbitrarias. La URL
de identidad experimental no se usa como destino de red. La CLI y el servicio
local comparten `.collector.lock` en el directorio de datos; el bloqueo reserva
ambos modos y rechaza un segundo escritor, incluso si apunta a otra base.

### Decisiones del MVP

| Decisión | Comportamiento |
|----------|----------------|
| D01 — Línea de base | Un `put` de raíz válido inicializa la réplica de cada conexión y se registra como evento, sin filas de telemetría. Un delta previo provoca una reconexión para resincronizar. |
| D02 — Sesión nueva | Cada arranque abre una sesión `pendiente`. Las anteriores abiertas se conservan. `isActive=false` no cierra la sesión; Ctrl+C intenta finalizar la sesión actual y liberar sus recursos. |
| D03 — Reconexión | Ante un corte transitorio se reintenta con espera de 1 a 60 s. Se descarta la réplica y se espera otra línea de base; se registra una interrupción por periodo y la recuperación al aceptar la base. Los fallos definitivos del flujo o del almacenamiento detienen la recopilación. |
| D04 — Destinos | Solo `GET` con `Accept: text/event-stream`, TLS con el contexto predeterminado en producción y sin fallback. El modo experimental rechaza redirecciones; la CLI no tiene hosts alternativos productivos autorizados y rechaza los `307`. |

`collector/sse.py` recibe y decodifica el flujo; `collector/state.py` aplica
`put`, `patch` y eliminaciones al árbol de la conexión; `collector/run.py`
coordina la sesión y llama a `open_store()` y `record_telemetry()`. La
validación conserva `NULL` frente a cero. `published_at` es el timestamp de la
publicación de PILOTO y `received_at` el momento de procesamiento en CRONO;
ninguno identifica la captura GPS. Un heartbeat puede reutilizar coordenadas.

El origen conserva el último estado por vehículo, no un historial de
publicaciones. Tras un corte, el snapshot no recupera las observaciones
perdidas. La CLI muestra modo, sesión, destino efectivo, base, sincronización,
reintentos y resumen. Si falla el cierre, informa el error de almacenamiento.

### Correcciones T06-R01

- Se procesan solo los vehículos con cambios en los campos de la observación;
  los cambios idénticos al snapshot no producen filas artificiales. La
  deduplicación de publicaciones previamente persistidas sigue a cargo de T05.
- Las observaciones válidas de un mensaje y el primer diagnóstico agregado de
  inválidos de la sesión se agrupan en una transacción. Los contadores se
  actualizan después del commit. El cierre de sesión y sus eventos también se
  agrupan antes de cerrar la conexión SQLite.
- El decodificador cuenta bytes de líneas del mensaje y datos pendientes,
  controla el plazo desde que llegan datos parciales y acepta CR, LF y CRLF
  fragmentados. Un evento sin línea vacía de terminación no se procesa al EOF.
- Un fallo de validación de certificado TLS se clasifica como definitivo. Se
  conserva el límite de 10 s de conexión, 60 s de inactividad, 30 s de mensaje,
  1 MiB y hasta tres redirecciones productivas autorizadas.

### Evidencia y validación pendiente

- **T06:** 59 pruebas nuevas y 143 en la suite completa (84 previas y 59 nuevas),
  con el aislamiento corregido. El incidente previo de borrado de `*.db` y la
  evidencia de `TemporaryDirectory` se registran en la
  [bitácora de T06](docs/BITACORA.md#2026-12-05--t06-recopilador-rest-streaming-mvp).
- **T06-R01:** 69/69 pruebas dirigidas y 153/153 en la suite completa, con
  transporte simulado y almacenamiento temporal. Un archivo centinela temporal
  confirma que el fixture actual no modifica una base ajena; no permite
  determinar el impacto del incidente anterior. Las pruebas y su alcance están
  en la [bitácora](docs/BITACORA.md#2026-12-05--t06-r01-correcciones-del-recopilador-mvp).
- **T07:** el arnés `tests/t07_integration.py` comprobó el flujo HTTP/SSE real
  en FirebaseLab con reglas R11 `remote-stop` cargadas en el emulador. Se
  compararon 7 observaciones esperadas con 7 almacenadas, se interrumpió el
  socket SSE real y se verificaron reconexión, cierre y reapertura de SQLite.
  El detalle, los campos comparados y los límites están en la
  [bitácora T07](docs/BITACORA.md#2026-12-06--t07-integración-con-firebaselab).
- **T07-B:** un Samsung Galaxy A20s y PILOTO Lab USB publicaron en FirebaseLab;
  CRONO almacenó 179 observaciones activas y una detención. La sesión cerró
  pendiente y no es elegible para entrenamiento. La medición, el cierre y la
  interrupción posterior constan en la [bitácora T07-B](docs/BITACORA.md#2026-12-06--t07-b-validación-experimental-con-gps-físico).
- **T08.1:** el 06/12/2026 se comprobó, bajo autorización y con almacenamiento
  temporal, un único `GET` anónimo al endpoint productivo. TLS 1.3 fue válido,
  la respuesta fue `200 text/event-stream` sin redirección y el snapshot raíz
  contenía un registro inactivo compatible. El colector se detuvo tras la línea
  de base, persistió 0 filas y cerró una sesión `pendiente` sin interrupciones.
  La base temporal fue eliminada. No se observaron deltas ni se acreditó
  continuidad bajo servicio. El detalle está en la
  [bitácora T08.1](docs/BITACORA.md#2026-12-06--t081-comprobación-de-conectividad-productiva).
- **T08.2:** la primera recopilación operativa persistente en `operativo.db`
  sigue pendiente y requiere autorización propia. Un destino regional requiere
  autorización explícita antes de que el cliente pueda seguirlo.
- **T08-UI:** supervisor 173/173 tras R02, API 199/199 tras R01, CENTRAL 20/20
  con lint y build correctos, lanzador Windows 11/11 y validación integral 8/8.
  La interfaz se comprobó en 360, 412, 768, 1024, 1200 y 1280 px. Los conteos
  pertenecen a hitos distintos y no se suman como una única suite. El detalle
  está en las entradas T08-UI de la [bitácora](docs/BITACORA.md).

## Integración local con CENTRAL (T08-UI)

CENTRAL incorpora la ruta `/crono` para supervisar el colector sin abrir una
terminal. La integración es local a Windows: no existe una API remota de CRONO
ni un servicio publicado que reciba telemetría.

```text
Navegador → CENTRAL /crono → Vite crono-local :5175
                                │ /api/crono/v1
                                ▼
                     API Python 127.0.0.1:8790
                                │
                         Supervisor → Colector → origen SSE
                                │
                         SQLite del modo elegido
```

El lanzador `launch_central.pyw` es la vía soportada. Mantiene la API y el
supervisor en su propio proceso, inicia un único hijo Node/Vite con el perfil
`crono-local` y abre `http://127.0.0.1:5175`. La API usa por defecto
`127.0.0.1:8790`. La vía soportada exige que `CRONO_API_ORIGIN` sea
`http://127.0.0.1:<puerto>` con puerto explícito, distinto de 80 y 5175; Vite
rechaza además el puerto omitido y el valor por defecto 80.

El lanzador exige Python 3.13 o posterior con `pythonw.exe` y Tkinter, una
versión de Node compatible con Vite y las dependencias instaladas en
`AdminWeb/`. Un mutex de Windows impide abrir dos instancias. El lanzador no se
instala como servicio ni queda ejecutándose en segundo plano: cerrar su ventana
cierra los servicios.

### Operación

1. Ejecutar una vez `.\Crono\create_central_shortcut.ps1` o abrir
   `.\Crono\launch_central.pyw` con `pythonw.exe`.
2. En `/crono`, elegir `Operativo` o `Experimental`. La pantalla muestra
   `Operativo` al entrar, pero no inicia ninguna recopilación por sí sola.
3. **Iniciar** abre una sesión nueva y exige el modo explícito. Si ya hay una
   ejecución o el directorio de datos está bloqueado por la CLI, la API lo
   rechaza.
4. **Detener ejecución** se dirige al `runId` actual y solicita un cierre
   ordenado. No fuerza el proceso.
5. **Salir** en la ventana del lanzador drena las solicitudes HTTP, detiene la
   ejecución propia si sigue activa, espera al supervisor y cierra Vite. Cerrar
   solo el navegador no detiene CRONO.

La CLI y el lanzador comparten `.collector.lock` en el directorio de datos. El
bloqueo reserva ambos modos y evita dos escritores; que `external_busy` sea
`null` significa que la ocupación aún no se pudo verificar, no que esté libre.

### Contrato HTTP local

| Método y ruta | Función |
|---------------|---------|
| `GET /api/crono/v1/status` | Estado del supervisor, del stream y de la ejecución actual |
| `GET /api/crono/v1/sessions?mode=<modo>&limit=<1-50>` | Historial de solo lectura del modo; CENTRAL pide 20 |
| `POST /api/crono/v1/runs` | Inicia con `mode` y `expectedControlVersion` |
| `POST /api/crono/v1/runs/{runId}/stop` | Solicita la detención de esa ejecución |

La API escucha solo en loopback y valida el `Host` exacto, el `Origin` de
CENTRAL, `Sec-Fetch-Site`, el tamaño y el tipo del cuerpo. Cada solicitud exige
un ID token de Firebase vigente. La autorización valida el token con Firebase
Auth y comprueba que el UID exista en `/administradores/{uid}`; una denegación
de permisos no se confunde con una caída de autorización.

### Estados y cierres

El supervisor expone `idle`, `starting`, `running`, `stopping` y `failed`; el
stream, `disconnected`, `connecting`, `synchronizing`, `connected`,
`reconnecting`, `closing` y `failed`. La interfaz consulta cada 5 s con una
ejecución activa y cada 15 s en espera.

El historial no completa datos faltantes. `Cierre confirmado` exige evidencia
positiva del supervisor vivo. `Cierre no confirmado` indica un cierre de stream
fallido, una ejecución coincidente no confirmada o una sesión sin `ended_at`.
`Sin evidencia` corresponde a una fila histórica cuyo registro no permite
confirmar ni negar el cierre. `Abierta` solo se muestra para una sesión que el
supervisor actual todavía considera activa. Una sesión histórica cerrada no se
convierte en `confirmada` por tener `ended_at`.

### Seguridad, alcance y límites

- El perfil `crono-local` solo se habilita con el servidor de desarrollo. Una
  build publicada de CENTRAL muestra «CRONO no está disponible» y no realiza
  solicitudes de loopback.
- La API no registra URL, cabeceras, tokens, errores de terceros ni rutas SQLite.
  Una saturación de solicitudes responde `503` sin encolar trabajo nuevo.
- El historial se abre en modo de solo lectura y con la identidad canónica de la
  base del modo. Una base inexistente se informa como `missing`.
- El cierre puede tardar alrededor de un minuto si el SSE tarda en detectar la
  detención; no hay un máximo garantizado.
- En una pasada integral de T08-UI.4B se observó un `503` aislado al consultar el
  historial. Se recuperó automáticamente, no se reprodujo en la pasada final y
  no se determinó su causa.
- T08.2, la primera recopilación operativa persistente, sigue pendiente. Esta
  integración no entrena un modelo ni publica estimaciones.

La decisión y sus alternativas están en
[ADR-035](../docs/adr/adr-035.md). Los archivos de la integración son
`local_service/supervisor.py`, `local_service/http_api.py`,
`local_service/auth.py`, `local_service/launcher.py`, `launch_central.pyw` y
`create_central_shortcut.ps1`.

## Estado actual del desarrollo

- **Implementado:** estructura de directorios, entorno virtual, metadatos,
  exclusión de Git, documentación, modos operativo/experimental, validación de
  fuentes y almacenamiento, contrato de sesiones, almacenamiento SQLite con
  esquema canónico, deduplicación, integridad, transacciones no anidadas, cierre
  observable, validación numérica, pruebas unitarias y regresión de terminación
  abrupta, recopilador REST Streaming verificado experimentalmente, supervisor,
  API local, autorización administrativa, interfaz `/crono` y lanzador Windows.
- **Validado experimentalmente:** intercambio local con FirebaseLab usando
  publicaciones ficticias y GPS físico; no se usó telemetría operativa.
- **Validado localmente:** conectividad productiva acotada de T08.1 y recorrido
  CENTRAL–CRONO de T08-UI.4B con datos ficticios, navegador real y SQLite
  temporal. No acredita una recopilación operativa.
- **Pendiente de validación:** T08.2, primera recopilación operativa persistente.
- **No implementado:** aprobación administrativa de sesiones, modelo predictivo
  e integración de predicciones en El Burrito.
- **No instalado:** ninguna dependencia externa. El proyecto usa solo la
  biblioteca estándar de Python; el lanzador reutiliza Node y Vite de
  `AdminWeb/`.

## Restricciones y decisiones aprobadas

- Mantener las pruebas experimentales aisladas de Firebase de producción; T07-B
  solo cargó reglas en el emulador local.
- No usar la polilínea como dependencia del futuro modelo.
- Proteger las ubicaciones experimentales y evitar publicar coordenadas privadas.
- No mezclar datos operativos y experimentales.
- No implementar mecanismos de predicción o entrenamiento en esta etapa.
- No desplegar servicios.
- No instalar Pandas, NumPy, Scikit-learn ni otras dependencias externas.
- Los cambios a otros componentes requieren alcance y autorización explícitos.

## Entorno virtual en Windows

El entorno se crea con Python 3.13 y se ubica en `Crono/.venv`.

```powershell
cd C:\Burrito\Crono
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1
python --version
python -c "import sqlite3; print(sqlite3.sqlite_version)"
```

Para salir del entorno:

```powershell
deactivate
```

Si PowerShell bloquea la activación, ejecutar una vez en la sesión actual:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
```

## Pruebas

Desde `Crono/`:

```powershell
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Las pruebas no requieren Firebase, emuladores ni conexión de red.

## Documentación

La bitácora cronológica de investigación está en
[`docs/BITACORA.md`](docs/BITACORA.md). Es la fuente para elaborar posteriormente
un paper o informe técnico-científico.

El procedimiento de la integración local está en el
[README de CENTRAL](../AdminWeb/README.md#crono-local-solo-windows); la decisión
arquitectónica, en [ADR-035](../docs/adr/adr-035.md).

## Clasificación de la información

- **Acordado:** decisión tomada y vigente.
- **Propuesto:** idea en evaluación, sin compromiso de implementación.
- **Pendiente:** trabajo reconocido que todavía no se ejecutó.
