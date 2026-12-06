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
ciclo, dependencias y despliegue propios. Su existencia no modifica el
comportamiento de User, Driver, AdminWeb, PULSO ni FirebaseLab.

- **Acordado:** CRONO no altera el código ni la configuración de Firebase de los
  productos existentes.
- **Propuesto:** una futura integración administrativa con CENTRAL para exponer
  resultados o supervisar el sistema.
- **Pendiente:** definir el contrato de integración, los permisos y el modo de
  consumo de resultados.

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
| `crono/` | Configuración validada, fuentes y contrato de sesiones | Implementado |
| `collector/` | Recopilación de telemetría para experimentación | Pendiente |
| `storage/` | Persistencia local SQLite de sesiones, telemetría y eventos | Implementado |
| `tests/` | Pruebas de configuración, sesiones y almacenamiento | Implementado |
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

Ambos modos leen exclusivamente `/ubicacion_buses`. En esta etapa no se abren
conexiones ni se usan credenciales.

### Reglas implementadas

| Regla | Implementación |
|-------|----------------|
| R01 | `resolve_config()` exige el modo como argumento obligatorio. |
| R02 | `None`, cadena vacía o modo desconocido se rechazan; no hay valor por defecto. |
| R03 | Cada modo deriva su único archivo de almacenamiento canónico. |
| R04 | Fuente, namespace, endpoint, puerto, clasificación y almacenamiento deben coincidir con el modo. |
| R05 | `RunConfig` y `SourceIdentity` son `dataclass(frozen=True)`. |
| R06 | `read_only=True` y ruta de lectura fija `/ubicacion_buses`; no hay clientes de escritura ni HTTP. |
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
| Operativo | `aceptada` | Sí |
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
- **Pendiente:** que el recopilador use obligatoriamente `RunConfig`, que las
  reglas de Firebase restrinjan la lectura y que el pipeline de entrenamiento
  aplique la elegibilidad.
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
- **Pendiente:** que el futuro recopilador use esta API, la aprobación
  administrativa de sesiones y la aplicación de la elegibilidad en el pipeline
  de entrenamiento.
- **Limitación:** la base no cifra datos en reposo; el alcance actual no
  almacena datos personales.
- **Limitación:** la deduplicación depende de los campos disponibles en
  `/ubicacion_buses`; no puede resolver publicaciones distintas que sean
  idénticas en todos esos campos.
- **Limitación del origen:** Firebase RTDB conserva solo la última ubicación
  publicada por vehículo, no un historial completo. Una publicación perdida
  durante una desconexión puede ser irrecuperable.
- **Limitación operativa:** CRONO no detecta ni registra reinicios del
  recopilador por sí mismo; el recopilador deberá emitir eventos explícitos.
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

## Estado actual del desarrollo

T05-R02 completa las correcciones de persistencia local y queda pendiente de
aprobación. Todavía no existe recopilación ni modelo predictivo.

- **Implementado:** estructura de directorios, entorno virtual, metadatos,
  exclusión de Git, documentación, modos operativo/experimental, validación de
  fuentes y almacenamiento, contrato de sesiones, almacenamiento SQLite con
  esquema canónico, deduplicación, integridad, transacciones no anidadas, cierre
  observable, validación numérica, pruebas unitarias y regresión de terminación
  abrupta.
- **No implementado:** recopilador, telemetría real, aprobación administrativa de
  sesiones y modelo predictivo.
- **No instalado:** ninguna dependencia externa. El proyecto usa solo la
  biblioteca estándar de Python.

## Restricciones y decisiones aprobadas

- No modificar User, Driver, AdminWeb, PULSO ni FirebaseLab.
- No modificar las reglas de Firebase.
- No conectarse a Firebase de producción.
- No usar la polilínea como dependencia del futuro modelo.
- No recopilar datos personales.
- No mezclar datos operativos y experimentales.
- No implementar mecanismos de predicción o entrenamiento en esta etapa.
- No desplegar servicios.
- No instalar Pandas, NumPy, Scikit-learn ni otras dependencias externas.
- Mantener los cambios limitados al directorio `Crono/`.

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

## Clasificación de la información

- **Acordado:** decisión tomada y vigente.
- **Propuesto:** idea en evaluación, sin compromiso de implementación.
- **Pendiente:** trabajo reconocido que todavía no se ejecutó.
