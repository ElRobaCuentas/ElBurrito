# BITÁCORA DE INVESTIGACIÓN — CRONO

Fuente cronológica del diseño, desarrollo, experimentación y resultados de
CRONO. Este documento se conserva en orden de aparición y sirve como base para
elaborar posteriormente un paper o informe técnico-científico.

## Convenciones

- Las fechas se registran en formato ISO 8601 (`AAAA-MM-DD`).
- Cada entrada describe lo ocurrido en su fecha; no se completan datos
  retroactivamente.
- Lo acordado, lo propuesto y lo pendiente se distinguen explícitamente.
- No se registran duraciones, experimentos ni resultados que no hayan sido
  medidos u observados.

---

## 2026-12-05 — Origen conceptual

### Objetivo

Definir el origen, el alcance y las restricciones iniciales de CRONO antes de
implementar cualquier componente.

### Hipótesis

No se formuló una hipótesis experimental en esta fecha. El trabajo fue de
definición conceptual y de preparación del entorno.

### Decisiones acordadas

- Atender la solicitud de los testers sobre tiempos estimados de llegada.
- Adoptar el nombre **CRONO** para el subsistema.
- Seleccionar los **diez paraderos** como destinos fijos del problema.
- Representar al Burrito como un **origen dinámico**, sin asumir un punto de
  partida fijo.
- Descartar la dependencia de la polilínea del recorrido para el futuro modelo.
- Considerar en el diseño horas pico, detenciones variables, atajos y cambios de
  sentido.
- Aprender del comportamiento real mediante telemetría histórica y datos en
  tiempo real.
- Separar obligatoriamente los datos operativos de los datos experimentales.
- Mantener independencia funcional respecto a PULSO.
- Prever una futura integración administrativa con CENTRAL.

### Propuestas

- Combinar telemetría histórica con datos en tiempo real como base del
  aprendizaje.
- Exponer resultados de CRONO en CENTRAL mediante una integración administrativa
  todavía no definida.

### Actividades

- Revisión del contexto del Ecosistema El Burrito y de sus restricciones.
- Verificación del entorno de trabajo: Python 3.13.7, SQLite 3.50.4 y módulo
  `venv` disponible.
- Creación de la rama de trabajo `feat/crono-collector`.
- Definición de la estructura inicial del subsistema.
- Creación del entorno virtual local.
- Redacción de la documentación inicial.

### Duración registrada

No registrada. Esta entrada documenta decisiones de origen, no una sesión de
medición.

### Evidencias

- Estructura de directorios de `Crono/`.
- `pyproject.toml` con metadatos mínimos y sin dependencias externas.
- Entorno virtual `Crono/.venv` con Python 3.13.7.
- Documentación inicial en `Crono/README.md` y esta bitácora.

### Resultados

- Bases estructurales y documentales de CRONO establecidas.
- Sin recopilador, almacenamiento de telemetría ni modelo predictivo
  implementados.

### Limitaciones

- No existen datos de telemetría ni resultados experimentales.
- El contrato de integración con CENTRAL no está definido.
- La separación técnica entre datos operativos y experimentales todavía no está
  implementada.

### Pendientes

- Diseñar y autorizar el recopilador de telemetría.
- Definir el almacenamiento local y su esquema.
- Diseñar el método de aprendizaje y su validación.
- Definir la integración futura con CENTRAL.

---

## 2026-12-05 — T04: Aislamiento operativo y experimental

### Objetivo

Implementar la configuración, las validaciones y el contrato de sesiones que
separan las futuras recopilaciones operativas de las experimentales.

### Hipótesis de diseño

Si el modo, la fuente, la clasificación y el almacenamiento se validan y
congelan antes de abrir una sesión, una sesión experimental no puede alcanzar
producción ni el archivo operativo. Esta hipótesis se comprueba con pruebas
unitarias, no con datos reales.

### Problema y decisiones

- **Contaminación:** mezclar datos experimentales con operativos invalidaría
  cualquier aprendizaje productivo. Un desplazamiento personal, una simulación
  o una prueba controlada no representan la operación real del Burrito.
- **Separación:** cada modo tiene una única fuente y un único archivo. Las
  sesiones operativas usan RTDB de producción y `data/operativo.db`; las
  experimentales usan FirebaseLab y `data/experimental.db`.
- **Reutilización:** se aprovecha FirebaseLab (`demo-el-burrito-i03i04`,
  emulador RTDB `127.0.0.1:9000`) y la variante `pilotLab` de PILOTO como
  referencia, sin modificarlos.
- **Sin fallback:** si falta o no coincide la configuración experimental, se
  rechaza la ejecución; no se conecta a producción.
- **Solo lectura:** el contrato fija `read_only=True` y la ruta
  `/ubicacion_buses`; no se implementaron clientes HTTP.
- **Elegibilidad:** el estado inicial es `pendiente`. Solo una sesión operativa
  `aceptada` es elegible para entrenamiento; una experimental nunca lo es.
- **Ubicación:** la configuración y el contrato viven en el paquete `crono/`,
  separados de `collector/` y `storage/`.

### Actividades

- Inspección de `Crono/`, `FirebaseLab/README.md`, `FirebaseLab/firebase.json`,
  el contrato `/ubicacion_buses` y la configuración `pilotLab` de PILOTO.
- Creación de `crono/config.py`, `crono/session.py` y `crono/__init__.py`.
- Implementación de las reglas R01–R08 y del contrato de sesiones.
- Redacción de 28 pruebas unitarias con `unittest`.
- Actualización de este registro y del `README.md`.

### Duración registrada

No registrada para la tarea. La última ejecución de la suite informó 0.042 s;
ese valor mide solo las pruebas, no la sesión de trabajo.

### Evidencias

- Comando: `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`.
- Resultado: `Ran 28 tests in 0.042s` y `OK`.
- Sin bases SQLite creadas, sin conexiones de red y sin dependencias externas.
- `git diff --check` sin errores.

### Resultados

- Modos operativo y experimental definidos y mutuamente excluyentes.
- Fuentes, endpoints, namespace, puerto y almacenamiento validados.
- Configuración inmutable y sin fallback automático.
- Elegibilidad de entrenamiento restringida a sesiones operativas aceptadas.

### Limitaciones

- El recopilador todavía no existe; que use `RunConfig` es una garantía
  pendiente.
- SQLite no está implementado; la separación física de bases es una garantía
  pendiente.
- La elegibilidad no se persiste ni se aplica todavía en un pipeline de
  entrenamiento.
- Las reglas de Firebase no se modificaron; el aislamiento de lectura depende de
  la futura implementación del cliente.
- El endpoint productivo se tomó de la configuración documentada del
  repositorio; no se verificó contra un servicio en vivo.

### Pendientes

- T05: almacenamiento SQLite, sin iniciar.
- Integrar `RunConfig` en el futuro recopilador.
- Definir la persistencia y aprobación administrativa de sesiones.
- Aplicar la elegibilidad en el pipeline de entrenamiento.

---

## 2026-12-05 — T05: Persistencia SQLite aislada

### Objetivo

Implementar el almacenamiento local de sesiones, telemetría y eventos en dos
bases SQLite exclusivas, con identidad verificable, deduplicación e integridad,
sin iniciar el recopilador ni el modelo predictivo.

### Hipótesis de diseño

Si cada base declara y verifica su modo, clasificación, fuente y esquema antes de
usarse, una base experimental no puede abrirse como operativa ni mezclar
sesiones. Si la deduplicación se define sobre la publicación y no sobre
`received_at`, los reenvíos son idempotentes sin perder publicaciones tardías,
detenciones o latidos estacionarios con distinto timestamp.

### Problema y decisiones

- **Dos bases, un esquema:** `data/operativo.db` y `data/experimental.db` usan el
  mismo esquema, pero identidades y fuentes distintas.
- **Identidad:** `application_id=0x43524F4E`, `user_version=1` y
  `store_metadata` con `schema_name`, `schema_version`, `mode`,
  `classification`, `source_kind`, `source_url` y `source_namespace`.
- **Apertura segura:** se exige `RunConfig` y la ruta canónica absoluta. Se
  rechazan enlaces simbólicos, uniones, archivos no regulares y alias al archivo
  del otro modo. Una base existente se verifica antes de habilitar WAL.
- **Sin reparación automática:** una base vacía, desconocida, de otro modo o con
  esquema manipulado se rechaza sin sobrescribir, eliminar ni reinicializar.
- **Esquema:** tablas `STRICT` para `sessions`, `telemetry` y
  `collection_events`; timestamps en milisegundos Unix; `speed` y `heading`
  anulables; `details` en JSON; `is_active` booleano.
- **Sesiones:** estado inicial `pendiente`; `mode` y `source` inmutables; cierre
  posterior al inicio; solo una sesión operativa `aceptada` y cerrada es
  elegible para entrenamiento.
- **Telemetría:** se rechaza sin sesión existente o con sesión cerrada; se
  validan tipos, coordenadas, valores finitos y booleanos; no se normalizan
  datos inválidos.
- **Deduplicación:** índice único por `session_id`, `bus_id`, `latitude`,
  `longitude`, `published_at`, `speed`, `heading` e `is_active`. Se excluye
  `received_at` y se usa `quote(speed)`/`quote(heading)` para separar `NULL` de
  `0.0`.
- **SQLite:** `foreign_keys=ON` verificado, WAL, `synchronous=FULL`,
  `busy_timeout=5000`, transacciones `BEGIN IMMEDIATE` y SQL parametrizado.
- **Eventos:** se registran interrupciones, reinicios, cierres y otros hechos de
  recopilación con `details` JSON estructurado.

### Actividades

- Inspección del contrato `/ubicacion_buses` y del alcance aprobado de T05.
- Ajuste de `storage_path_for()` para resolver el directorio sin resolver el
  nombre final del archivo.
- Creación de `storage/database.py` y `storage/__init__.py`.
- Implementación de identidad, esquema, restricciones, triggers, índices,
  deduplicación, transacciones y API de consulta.
- Creación de 39 pruebas de almacenamiento con bases temporales.
- Actualización de este registro y del `README.md`.

### Duración registrada

No registrada para la tarea. La última ejecución de la suite informó 1.334 s;
ese valor mide solo las pruebas, no la sesión de trabajo.

### Evidencias

- Comando: `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`.
- Resultado: `Ran 67 tests in 1.334s` y `OK` (28 de T04 y 39 de T05).
- Una primera ejecución detectó que la validación canónica rechaza el enlace
  simbólico antes de abrir la base; la prueba se ajustó para aceptar esa defensa
  temprana.
- Sin bases SQLite persistentes en `Crono/data`, sin conexiones de red y sin
  dependencias externas.

### Resultados

- Persistencia local aislada y verificable para ambos modos.
- Esquema, identidad, integridad referencial y deduplicación implementados.
- Recuperación segura de sesiones interrumpidas y exclusión de sesiones
  experimentales, abiertas, pendientes o excluidas del entrenamiento.
- Persistencia comprobada tras cerrar y reabrir la base.

### Limitaciones

- El recopilador todavía no existe; que use `open_store()` es una garantía
  pendiente.
- La aprobación administrativa de sesiones y la aplicación de la elegibilidad en
  el pipeline de entrenamiento no están implementadas.
- La base no cifra datos en reposo; el alcance actual no almacena datos
  personales.
- La deduplicación no puede distinguir dos publicaciones distintas que sean
  idénticas en todos los campos disponibles del contrato de origen.
- La creación de enlaces simbólicos puede requerir privilegios en Windows; la
  prueba se omite si el sistema no la permite.

### Pendientes

- Integrar `open_store()` y `RunConfig` en el futuro recopilador.
- Definir la persistencia y aprobación administrativa de sesiones.
- Aplicar la elegibilidad en el pipeline de entrenamiento.
- Diseñar el método de aprendizaje y su validación.

---

## 2026-12-05 — T05-R01: Correcciones tras verificación independiente

### Objetivo

Corregir los defectos de T05 detectados por una verificación independiente sin
rediseñar los componentes que ya funcionaban, y detener el trabajo antes de T06.

### Hipótesis de diseño

Si la apertura compara definiciones efectivas de esquema en lugar de solo
nombres, si una violación de unicidad solo se trata como duplicado cuando la
identidad exacta está confirmada, si la transacción pública rechaza el
anidamiento, si el cierre informa el estado del checkpoint y de los errores, y
si la validación numérica respeta el rango de SQLite, entonces las garantías de
T05 dejan de depender de coincidencias superficiales y de excepciones
silenciadas.

### Problema y decisiones

- **Hallazgo alto — esquema y deduplicación:** `_verify_required_schema()`
  aceptaba un índice `ux_telemetry_publication` con el mismo nombre pero otra
  definición, y `record_telemetry()` interpretaba cualquier violación de
  unicidad como duplicado. Decisión: construir el esquema canónico en memoria y
  comparar tablas, restricciones `CHECK`, índices, disparadores y objetos
  internos; rechazar objetos faltantes, extra o con definición distinta sin
  reparar ni migrar. En `record_telemetry()`, tras una violación de unicidad se
  vuelve a consultar la identidad exacta; solo se devuelve `False` si existe, y
  cualquier otra violación se eleva como `StorageIntegrityError`.
- **Hallazgo medio — transacciones anidadas:** la transacción pública se unía a
  una transacción externa y las escrituras internas podían confirmarse si la
  excepción se capturaba afuera. Decisión: rechazar el anidamiento público con
  `StorageTransactionError` antes de ejecutar el contenido; las operaciones
  internas siguen participando de la transacción externa, sin `SAVEPOINT`.
- **Hallazgo medio — elegibilidad:** `CollectionSession.is_eligible_for_training()`
  ignoraba `ended_at` y podía devolver `True` mientras la elegibilidad
  persistida devolvía `False`. Decisión: documentar el predicado en memoria como
  preliminar y establecer
  `TelemetryStore.is_session_eligible_for_training()` como criterio obligatorio
  para el futuro entrenamiento, sin rediseñar la API de T04.
- **Hallazgo bajo — cierre:** `close()` ignoraba el resultado ocupado de
  `PRAGMA wal_checkpoint(TRUNCATE)` y silenciaba errores de SQLite. Decisión:
  devolver `CloseResult` con estado de rollback, checkpoint, cierre y errores;
  distinguir checkpoint ocupado por lectores de errores de SQLite; intentar
  siempre cerrar la conexión; elevar `StorageCloseError` solo por errores; y
  preservar la excepción original del gestor de contexto agregando una nota.
- **Hallazgo bajo — numéricos:** `published_at=2**63` y `speed=10**400`
  filtraban `OverflowError`, y SQL directo aceptaba `speed=+inf`. Decisión:
  validar el rango entero con signo de SQLite (`1..2^63-1`), capturar
  `OverflowError` en conversiones numéricas, rechazar no finitos y reforzar la
  restricción SQL de `speed` para bloquear infinitos sin imponer un límite
  físico arbitrario, preservando `NULL` distinto de `0.0`.
- **Versión de esquema:** el cambio de la restricción de `speed` altera la
  definición canónica. Se subió `SCHEMA_VERSION` de `1` a `2`. No se implementó
  migración: una base con `user_version=1` se rechaza y debe recrearse.

### Actividades

- Corrección de `storage/database.py`: comparación canónica, deduplicación con
  identidad exacta, rechazo de anidamiento público, `CloseResult` y
  `StorageCloseError`, validación de rango y restricción SQL de `speed`.
- Actualización de `storage/__init__.py` con las nuevas excepciones y el
  resultado de cierre.
- Aclaración del docstring de `CollectionSession.is_eligible_for_training()`.
- Incorporación de 16 pruebas de regresión, incluida una terminación abrupta
  con `os._exit(23)` en un subproceso.
- Actualización de este registro y del `README.md`.

### Duración registrada

No registrada para la tarea. La última ejecución de la suite informó 2.095 s;
ese valor mide solo las pruebas, no la sesión de trabajo.

### Evidencias

- Comando: `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`.
- Resultado: `Ran 83 tests in 2.095s` y `OK` (28 de T04 y 55 de T05: 39 previas
  más 16 regresiones de T05-R01).
- Regresiones añadidas: índice de deduplicación reemplazado, disparador de
  identidad reemplazado, restricción de tabla incompatible, unicidad no
  deduplicable, anidamiento público rechazado, rollback de transacción externa,
  transacción agrupada, checkpoint ocupado, error de cierre con conexión
  cerrada, excepción original preservada, cierre idempotente, enteros fuera de
  rango, desborde de conversión numérica, timestamps máximos aceptados,
  `speed` infinito por SQL y terminación abrupta.
- La prueba de terminación abrupta confirmó que las escrituras confirmadas
  sobreviven, que las pendientes y el cierre no sobreviven, y que la sesión
  permanece abierta, pendiente y no elegible.
- `git diff --check` sin errores; solo advertencias de normalización LF→CRLF.
- Sin bases SQLite persistentes en `Crono/data`, sin conexiones de red y sin
  dependencias externas.

### Resultados

- Esquema canónico verificado por definición efectiva, no por nombre.
- Deduplicación idempotente sin ocultar violaciones de unicidad ajenas.
- Transacciones públicas no anidables; operaciones internas agrupadas.
- Cierre observable, idempotente y compatible con la excepción original.
- Validación numérica coherente con el rango de SQLite y bloqueo de infinitos.
- Versión de esquema `2` coherente con la definición canónica.

### Limitaciones

- Firebase RTDB conserva solo la última ubicación publicada por vehículo, no un
  historial completo. Una publicación perdida durante una desconexión puede ser
  irrecuperable.
- CRONO no detecta ni registra reinicios del recopilador por sí mismo; el futuro
  recopilador deberá emitir eventos explícitos.
- La elegibilidad en memoria de `CollectionSession` es preliminar; el criterio
  obligatorio es la elegibilidad persistida, que exige sesión operativa,
  aceptada y cerrada.
- Un checkpoint incompleto por lectores concurrentes no confirma pérdida de
  datos; los datos confirmados siguen en WAL y se recuperan al reabrir.
- La prueba con `os._exit()` verifica la recuperación de SQLite ante una
  terminación abrupta del proceso, no resistencia a cortes de energía ni a
  fallos del disco.
- No existe migración desde `user_version=1`; una base anterior debe recrearse.
- La deduplicación no puede distinguir dos publicaciones distintas que sean
  idénticas en todos los campos disponibles del contrato de origen.
- La base no cifra datos en reposo; el alcance actual no almacena datos
  personales.

### Pendientes

- Integrar `open_store()` y `RunConfig` en el futuro recopilador.
- Definir la persistencia y aprobación administrativa de sesiones.
- Aplicar la elegibilidad persistida en el pipeline de entrenamiento.
- Diseñar el método de aprendizaje y su validación.
- No iniciar T06 en esta tarea.

---

## 2026-12-05 — T05-R02: Correcciones finales y cierre técnico

### Verificación independiente de T05-R01

Pasaron 20/20 pruebas dirigidas en 0.886 s (16 regresiones nuevas y cuatro
pruebas existentes relevantes). El veredicto fue «requiere correcciones» por
dos puntos: el reintento tras un fallo de `connection.close()` podía informar
un cierre inexistente y el subproceso no invocaba `close_session()` antes de
terminar. La evidencia de T05-R01 se conserva arriba como registro original:
la reversión del cierre se había confirmado con una comprobación independiente,
pero no estaba cubierta por la prueba automatizada de esa revisión.

### Correcciones y evidencias

- `TelemetryStore.close()` conserva la conexión si falla `connection.close()`
  y registra el resultado fallido en `last_close_result`. Solo limpia la
  referencia tras un cierre efectivo. Se mantienen `CloseResult`,
  `StorageCloseError`, el tratamiento del checkpoint ocupado y la excepción
  original del gestor de contexto.
- La nueva regresión provoca un error real de afinidad de hilo en SQLite. Antes
  de la corrección falló porque el reintento devolvió `already_closed=True`.
  Después, el hilo propietario puede cerrar la conexión, SQL sobre esa conexión
  falla y un tercer intento informa que ya estaba cerrada. No se introdujo
  soporte multihilo.
- La regresión con `os._exit(23)` ahora cierra la sesión dentro de la
  transacción pendiente y comprueba que `ended_at` es visible antes de salir.
  Al reabrir, sobreviven la observación y el evento confirmados; no persisten
  los pendientes ni el cierre. `ended_at` permanece en `None` y la sesión sigue
  abierta, pendiente y no elegible para entrenamiento.
- Pruebas dirigidas desde `Crono/`: 6/6 en 0.440 s, incluido el checkpoint
  ocupado y la conservación de la excepción original. Suite completa, en una
  única ejecución de `.\.venv\Scripts\python.exe -m unittest discover -s tests -v`:
  84/84 en 2.086 s, sin fallos ni omisiones. Los tiempos corresponden a las pruebas.

### Limitaciones y estado

El esquema sigue en versión `2`, sin migración desde la versión `1`. La prueba
de terminación abrupta solo cubre la salida del proceso antes del commit; no
simula cortes eléctricos ni fallos físicos del almacenamiento. Un checkpoint
ocupado no confirma pérdida de datos. Se mantienen los límites del origen RTDB
y la ausencia de detección automática de reinicios descritos en T05-R01.
T05 queda técnicamente preparada para aprobación, sin iniciar T06.

---

## 2026-12-05 — T06: Recopilador REST Streaming (MVP)

Esta entrada conserva el estado y los hallazgos de T06. Las correcciones
posteriores se registran en [T06-R01](#2026-12-05--t06-r01-correcciones-del-recopilador-mvp).

### Objetivo y planificación

La planificación técnica revisó `RunConfig`, la API de SQLite, el contrato de
`/ubicacion_buses`, el publicador de PILOTO y FirebaseLab. El alcance aprobado
se redujo a un proceso local síncrono con biblioteca estándar, una réplica en
memoria por conexión y persistencia mediante la API de T05. Quedaron fuera la
recuperación de sesiones, el replay, la exclusión entre procesos, los servicios
en segundo plano, la aprobación administrativa y el entrenamiento.

### Arquitectura y decisiones

- `collector/__main__.py` valida el modo; los comandos de ambos modos están en
  la [guía de ejecución](../README.md#comandos-de-ejecución).
- `collector/sse.py` separa transporte y decodificación incremental. El
  [contrato REST de Firebase](https://firebase.google.com/docs/database/rest/retrieve-data#streaming_from_the_rest_api)
  usa un sobre `{"path": ..., "data": ...}` para `put` y `patch`; la ruta es
  relativa al nodo suscrito. Este sobre, no un mapa directo de vehículos, es
  el que procesan las pruebas de integración local.
- **D01:** el primer `put` de cada conexión aplica el estado y registra
  `snapshot_initial` o `snapshot_reconnect`, sin insertar telemetría de ese
  evento. `StateReplica` reconstruye cambios posteriores y `null` elimina
  datos sin fabricar una detención.
- **D02:** `run_collector()` crea una sesión `pendiente` por arranque. No toca
  sesiones previas abiertas. Una detención de PILOTO no cierra la sesión;
  Ctrl+C provoca un intento ordenado de cierre de la sesión actual.
- **D03:** los errores transitorios activan espera progresiva de 1 a 60 s, con
  una interrupción por periodo y réplica nueva. Los errores definitivos del
  flujo y los de almacenamiento detienen la ingesta. Una reconexión no
  recupera las publicaciones perdidas: RTDB conserva el estado más reciente.
- **D04:** se usa `GET` con `Accept: text/event-stream`, sin credenciales ni
  fallback. Producción usa TLS con el contexto predeterminado. No hay hosts
  alternativos aprobados en la CLI; el seguimiento de `307` solo se ejercitó
  con una lista explícita y transporte simulado.

### Incidente de eliminación de archivos SQLite

- **Causa raíz:** `CollectorRunTests.setUp()` apuntaba `crono.config.DATA_DIR`
  a `Crono/data`, el directorio persistente, en lugar de a un directorio
  desechable. Tanto el inicio como la limpieza recorrían `*.db` y llamaban a
  `unlink()` sin distinguir archivos creados por la prueba de archivos previos.
- **Impacto:** esa versión se ejecutó. El borrado alcanzaba cualquier `*.db`
  preexistente que coincidiera con el patrón y que el proceso pudiera eliminar.
  La comprobación posterior solo encontró `.gitkeep`. No existe un inventario
  previo que permita confirmar qué archivos había ni descartar pérdida de datos.
- **Corrección:** `tests/test_collector_run.py:99–104` crea un
  `TemporaryDirectory` por prueba, redirige `DATA_DIR` a ese directorio y
  registra la restauración del parche y la limpieza del temporal. Se retiró
  el borrado por patrón. `crono/config.py:113–121` deriva la ruta canónica del
  directorio parcheado; las consultas de prueba reabren la misma base temporal
  (`tests/test_collector_run.py:123–133`).

### Evidencias y resultados

Desde `Crono/`, la primera suite específica (`-v`) ejecutó 59 pruebas y produjo
siete errores: los helpers pasaban `session_id` por posición a `list_telemetry()`
y `list_events()`, cuyas firmas lo exigen por nombre. Tras corregir las llamadas
y el aislamiento, se obtuvo:

| Comando | Resultado observado |
|---------|---------------------|
| `.\.venv\Scripts\python.exe -m unittest tests.test_collector_sse tests.test_collector_state tests.test_collector_run` | 59/59, `OK`, 0.802 s |
| `.\.venv\Scripts\python.exe -m unittest discover -s tests` | 143/143, `OK`, 2.794 s (84 previas + 59 nuevas) |

Las 59 pruebas cubren destinos, redirecciones, transporte simulado y
decodificación (28), reconstrucción y validación (16), y orquestación, SQLite
temporal y argumentos CLI (15). La suite completa se ejecutó sin `-v`, lo que
cambia el detalle de la salida, no el descubrimiento. No se repitió durante
la actualización documental. No se recopilaron observaciones en vivo ni se
midió la duración total de T06.

### Desviaciones y límites observados

| Área | Comportamiento y consecuencia |
|------|-------------------------------|
| Línea de base y cambios | El criterio simple es «primer `put`», sin exigir `path == "/"`; un `patch` anterior puede producir filas si ya contiene un estado válido. Un `patch` idéntico llega a `record_telemetry()` para delegar la deduplicación; uno idéntico a la base no tiene fila previa con la que deduplicar. No hay una barrera estricta hasta el snapshot raíz ni un filtro de igualdad para `patch`. |
| Atomicidad y descartes | Se reutiliza la transacción de cada inserción. No hay transacción de lote por evento multipath; un fallo puede dejar filas anteriores confirmadas. Las observaciones inválidas se cuentan de forma agregada, sin diagnóstico por campo o publicación, para evitar ruido. |
| Recuperación | `stream_resumed` se escribe al retornar el consumo de la conexión que recibió la nueva línea de base, no al recibirla. Un stream que sigue abierto puede diferir el registro; una excepción de almacenamiento o Ctrl+C puede impedirlo. |
| Salida CLI | Imprime sesión, modo, reintentos y resumen básico; omite fuente, archivo local y total de reconexiones en el resumen de consola. Parte de esa información se conserva en los eventos SQLite. El mensaje de Ctrl+C no distingue una finalización normal de un fallo durante el cierre. |
| Límites SSE | Los límites de referencia son 10 s de conexión, 60 s de lectura inactiva, 30 s para mensaje parcial, 1 MiB y tres `307`. El decodificador inicia el plazo al procesar una línea completa, mide caracteres de `data` y bytes pendientes por separado, y difiere un CR final hasta recibir otro byte. No son garantías estrictas de plazo desde el primer byte, de tamaño total en bytes ni de entrega ante EOF. |
| Seguridad del transporte | La lista vacía mantiene el rechazo por defecto. Con una lista inyectada, el validador no prohíbe explícitamente todos los `307` experimentales. Los fallos de TLS de apertura se tratan como transitorios, incluidas las verificaciones fallidas; el contexto predeterminado rechaza el certificado, pero el proceso puede reintentar en lugar de detenerse. |

Las simplificaciones descritas mantienen un solo flujo síncrono y reutilizan
SQLite para deduplicar y confirmar filas. Las diferencias de contrato y de
observabilidad quedan registradas para decisión expresa; no se consideran
criterios plenamente verificados ni se corrigieron en la fase documental.

### Pendientes

- **T07:** elegir un escenario autorizado de FirebaseLab. `database.rules.json`
  no habilita `/ubicacion_buses`; el escenario
  `rules/i03-i04-t03-r01-r03-r11-piloto-remote-stop.rules.json:21–22` declara
  `.read: true` para esa ruta. Su uso y el comportamiento del stream real
  siguen pendientes.
- **T08:** validar de forma autorizada la lectura productiva, TLS, redirecciones
  efectivas y captura en la base operativa. No se habilitó ningún alias regional.
- No se inició T07 ni se modificaron reglas, esquema o componentes externos.

---

## 2026-12-05 — T06-R01: Correcciones del recopilador MVP

### Objetivo

Corregir las desviaciones relevantes de T06 sin cambiar el esquema SQLite,
conectar a Firebase, introducir servicios ni iniciar T07. Las pruebas usan
fixtures sintéticos, transporte simulado y almacenamiento temporal.

### Hallazgos y correcciones

| Hallazgo de T06 | Corrección de T06-R01 | Evidencia sintética |
|-----------------|-----------------------|---------------------|
| Se admitían deltas antes de un snapshot raíz y se evaluaban `patch` idénticos. | `StateReplica.apply()` exige primero `put` en `/`; un delta previo provoca un error transitorio y una nueva conexión. Se comparan los campos de la observación antes de persistir. | `test_delta_requires_root_put_without_mutating_state`, `test_noop_patch_is_ignored_and_return_to_saved_state_is_deduplicated`. |
| La recuperación se registraba al terminar la conexión recuperada. | `accept_baseline()` confirma en una transacción el snapshot y, si corresponde, `stream_resumed`; después restablece el backoff. | `test_recovery_is_committed_before_next_read_and_resets_backoff`. |
| Un mensaje multibus podía confirmar solo parte de sus filas. | `_persist_observations()` agrupa filas válidas y el diagnóstico aplicable en `transaction()`; actualiza contadores tras el commit. El cierre de sesión y sus eventos también se agrupan. | `test_storage_error_stops_and_finalizes`, `test_cli_reports_closure_failures_without_claiming_success`. |
| Fallos de certificado TLS se trataban como transitorios; el veto de redirección experimental dependía de la lista. | `TLSValidationError` es definitivo y `validate_redirect_url()` rechaza el modo experimental antes de consultar la lista. | `test_certificate_verification_failure_is_permanent`, `test_experimental_redirect_rejected_even_with_allowed_host`. |
| El tamaño SSE se medía parcialmente en caracteres; el plazo empezaba tarde y CR podía quedar pendiente. | `SSEDecoder` cuenta bytes, inicia el plazo con datos parciales y procesa CR, LF y CRLF entre fragmentos. No despacha un mensaje sin línea vacía al EOF. | `test_size_counts_wire_bytes_across_lines_and_partial_buffer`, `test_partial_first_line_times_out_even_if_next_chunk_completes_it`, `test_every_split_preserves_crlf_cr_and_lf_including_final_cr`, `test_eof_does_not_publish_a_message_without_blank_line`. |
| La CLI omitía destino, base y recuperaciones; podía afirmar un cierre exitoso tras un fallo. | Se informa destino, archivo, sincronización y resumen; se comunica el fallo de cierre. El primer mensaje con estados inválidos registra un diagnóstico agregado sin payload ni coordenadas. | `test_new_session_leaves_previous_open_session_intact`, `test_cli_reports_closure_failures_without_claiming_success`, `test_invalid_observation_is_skipped`. |

### Aislamiento e incidente anterior

Se conserva íntegro el [registro del incidente de T06](#incidente-de-eliminación-de-archivos-sqlite): no hay evidencia suficiente para determinar si se perdieron bases preexistentes. La corrección de T06 usa `TemporaryDirectory` por prueba. En T06-R01, `test_fixture_preserves_simulated_persistent_database` ejecuta el fixture con un centinela en otro directorio temporal y comprueba que sus bytes y el contenido del directorio permanecen intactos. Esta regresión prueba el fixture actual; no reconstruye el contenido anterior de `Crono/data`.

### Evidencias y resultados

| Comando desde `Crono/` | Resultado observado |
|------------------------|---------------------|
| `.\.venv\Scripts\python.exe -m unittest tests.test_collector_sse tests.test_collector_state tests.test_collector_run` | 69/69, `OK`, 1.125 s. |
| `.\.venv\Scripts\python.exe -m unittest discover -s tests -v` | 153/153, `OK`, 3.586 s; sin fallos ni omisiones informadas. |
| `.\.venv\Scripts\python.exe -m tabnanny -v collector tests\test_collector_run.py tests\test_collector_sse.py tests\test_collector_state.py` | Sin problemas de indentación informados. |

La revisión directa de espacios finales, tabulaciones iniciales y marcadores de
conflicto en los archivos Python del colector y sus pruebas no encontró
coincidencias. Una primera invocación de `tabnanny` se hizo por error desde la
raíz con la ruta del entorno relativa a `Crono/`; no se ejecutó. Se corrigió el
directorio y se obtuvo el resultado anterior. Las pruebas anteriores que
esperaban un `patch` antes del snapshot o trataban un `patch` idéntico como
afectado se actualizaron porque reflejaban las desviaciones de T06.

### Límites y pendientes

- La validación es sintética; no demuestra conectividad, permisos, certificados
  ni comportamiento en tiempo real de los servicios.
- Se mantienen una instancia por modo como regla de uso, sesiones anteriores
  abiertas sin recuperación automática, falta de replay y posible pérdida de
  publicaciones durante un corte. El diagnóstico de estados inválidos es
  agregado y acotado; no identifica cada campo o vehículo descartado.
- **T07:** elegir un escenario autorizado de FirebaseLab que permita leer
  `/ubicacion_buses` y validar el flujo y la reconexión reales.
- **T08:** bajo autorización, validar permisos, TLS, redirecciones efectivas y
  captura productiva. No se autorizó ni inventó un alias regional.
- La duración total de la tarea no se registró. No se modificó el esquema ni se
  iniciaron T07 o T08.

---

## 2026-12-06 — T07: Integración con FirebaseLab

### Objetivo y entorno

Comprobar CRONO en modo experimental con tráfico HTTP/SSE real al emulador RTDB,
publicaciones ficticias y SQLite temporal. Se usó el proyecto
`demo-el-burrito-i03i04`, RTDB `127.0.0.1:9000`, Auth `127.0.0.1:9099`,
Firebase CLI 15.20.0, Node 24.12.0 y Java 21 de Android Studio. `emulators:exec`
arrancó y detuvo Auth y RTDB; el hub y logging usaron 4400 y 4500.

El arnés `tests/t07_integration.py` cargó únicamente en el emulador la candidata
existente `FirebaseLab/rules/i03-i04-t03-r01-r03-r11-piloto-remote-stop.rules.json`
y comprobó su contenido. Un publicador separado utilizó el token especial
`owner` del emulador para semilla y actualizaciones ficticias; el recopilador
leyó sin credenciales. No se validó la autorización de un publicador normal.
La lectura efectiva fue
`http://127.0.0.1:9000/ubicacion_buses.json?ns=demo-el-burrito-i03i04`.

### Secuencia y contraste de observaciones

El vehículo ficticio `CRONO-T07-FICTICIO` inició con `timestamp=1800000000000`;
el snapshot inicial produjo 0 filas. El arnés envió seis actualizaciones,
interrumpió el socket SSE real del propio colector, esperó snapshot de
reconexión y recuperación, y envió una séptima. Comparó tras reabrir SQLite
las tuplas `(latitude, longitude, speed, heading, published_at, is_active)`
esperadas con las almacenadas: **7 esperadas, 7 obtenidas**.

| Publicación | `latitude` | `longitude` | `speed` | `heading` | `published_at` | `is_active` |
|-------------|------------|-------------|---------|-----------|----------------|-------------|
| Desplazamiento | -12.051 | -77.051 | 4 | 90 | 1800000001000 | `true` |
| Estacionaria, nuevo timestamp | -12.051 | -77.051 | 4 | 90 | 1800000002000 | `true` |
| Cambio de velocidad | -12.051 | -77.051 | 0 | 90 | 1800000003000 | `true` |
| Cambio de orientación | -12.051 | -77.051 | 0 | 180 | 1800000004000 | `true` |
| Cambio de coordenadas | -12.052 | -77.052 | 0 | 180 | 1800000005000 | `true` |
| Detención parcial | -12.052 | -77.052 | 0 | 180 | 1800000005000 | `false` |
| Tras reconexión | -12.052 | -77.052 | 0 | 180 | 1800000006000 | `true` |

La detención no cerró la sesión. La reconexión observó dos conexiones y dos
líneas de base, una interrupción y una recuperación; no añadió filas de la
segunda base. Al finalizar el hilo, el arnés reabrió la base y comprobó sesión
cerrada, estado `pendiente` y no elegibilidad para entrenamiento productivo.
Los eventos registrados fueron `session_started`, `snapshot_initial`,
`stream_interrupted`, `snapshot_reconnect`, `stream_resumed`, `session_closed`
y `session_summary`. El resumen informó 7 inserciones, 0 duplicados y 0 inválidos.
No se publicaron duplicados deliberados; no se probó deduplicación real en T07.
El contraste de tuplas no incluyó `bus_id` ni `received_at`.

### Aislamiento y primera ejecución

Antes de resolver `RunConfig`, el arnés parcheó `DATA_DIR` a un
`TemporaryDirectory`, comprobó la ruta de SQLite y el endpoint experimental y
rechazó redirecciones en el publicador. No se usó `Crono/data`. La prueba
comprobó puertos disponibles antes y después; la CLI informó el cierre de los
emuladores iniciados para ella.

La primera ejecución alcanzó las comprobaciones A–F, pero salió con código 1
al limpiar SQLite: `WinError 32`, porque las conexiones de consulta creadas con
`sqlite3.connect()` no se cerraban al salir de su gestor de contexto. El arnés
se corrigió usando `contextlib.closing` y la segunda ejecución salió con código
0. La primera base temporal pudo quedar en
`C:\Users\matia\AppData\Local\Temp\tmpn0bf7po2`; su existencia y contenido no
se verificaron ni se eliminó. Queda pendiente su revisión y limpieza por el
responsable. Esto es independiente del [incidente histórico de T06](#incidente-de-eliminación-de-archivos-sqlite),
cuyo impacto sobre posibles bases preexistentes sigue siendo desconocido.

### Evidencias y límites

- La ejecución final `firebase emulators:exec` terminó con código 0; el
  contraste de las siete tuplas y las aserciones de sesión y eventos pasaron.
- El corte fue del socket SSE del cliente mediante `shutdown`, no un reinicio
  del proceso emulador. No demuestra recuperación tras reiniciar el servidor.
- `tabnanny` no informó problemas para el arnés; la búsqueda de espacios
  finales, tabulaciones iniciales y marcadores de conflicto no encontró
  coincidencias. No se repitió la suite de 153 pruebas.
- No se midió la duración total de T07. No se modificaron FirebaseLab ni su
  configuración versionada; la candidata se cargó en memoria del emulador.
- La prueba usó datos ficticios, un solo vehículo, Auth iniciado pero sin
  login, y publicación privilegiada local. No demuestra el flujo autenticado de
  PILOTO, la medición GPS real, ni permisos o TLS productivos.
- **T08.2 queda pendiente:** validar bajo autorización la recopilación operativa,
  permisos, certificado y redirecciones de producción. T08.1 cubrió después solo
  conectividad acotada. Una caída puede perder publicaciones porque el origen no
  ofrece replay histórico.

---

## 2026-12-06 — T07-B: Validación experimental con GPS físico

### Objetivo y preparación

Validar el recorrido completo desde PILOTO en un Samsung Galaxy A20s físico
hasta FirebaseLab, el stream SSE de CRONO y SQLite experimental, sin usar
Firebase de producción. Se usó PILOTO Lab USB con cuenta técnica ficticia,
bus `CRONO-GPS-01` y el proyecto `demo-el-burrito-i03i04`. El teléfono
alcanzó Auth y RTDB mediante `adb reverse`; Metro se mantuvo disponible por
USB. El procedimiento reproducible vigente, actualizado tras T07-B-R01, está
en [PILOTO](../../Driver/README.md#procedimiento-experimental-usb) y el fixture
en [FirebaseLab](../../FirebaseLab/README.md#escenario-t07-b-para-crono).

La preparación original de T07-B.1 precedió a la protección T07-B-R01: el
modo dedicado actual no se usó retroactivamente en aquella prueba física.
El seed no generó publicaciones GPS; el seguimiento fue iniciado y detenido
por el responsable. La variante de emulador Android y la USB comparten paquete
lab y pueden conservar sesión y PIN al sustituirse; la app operativa tiene
otro identificador.

### Resultados observados

La sesión `experimental-20261206T132404713614Z-a49ce953` persistió **180
observaciones: 179 activas y una detención**. Los 178 intervalos entre
publicaciones activas tuvieron mínimo **0,507 s**, mediana **4,002 s** y máximo
**16,023 s**. Durante el tramo muestreado con pantalla apagada se observaron
**21 activas nuevas**; esa evidencia procede de la supervisión, ya que SQLite
no registra el estado de pantalla. La detención coincidió con el estado final
de FirebaseLab y con la última fila inactiva de SQLite; conservó el timestamp
de la última activa. No se publican coordenadas privadas.

| Medida | Resultado |
|--------|-----------|
| Inicio y cierre de sesión | 13:24:04,713 a 14:21:54,181 UTC; **57 min 49,468 s** |
| Primera a última publicación activa | 13:58:26,616 a 14:15:31,277 UTC; **17 min 04,661 s** |
| Recepción de la detención | 14:15:34,451 UTC |
| Interrupción SSE posterior | 14:21:08,930 UTC; sin recuperación antes del cierre |

Durante la ventana supervisada no se registró interrupción ni reconexión. La
interrupción posterior ocurrió 5 min 34,479 s después de recibida la detención;
el resumen final registra una interrupción y ninguna recuperación. El motivo de
cierre `interrupted` corresponde al manejo de `KeyboardInterrupt`; no se
determinó la causa concreta del corte SSE ni quién inició la interrupción.

### Cierre y verificación independiente T07-B.3

La inspección de `data/experimental.db` en solo lectura informó
`integrity_check=ok` y cero violaciones de claves foráneas. Se comprobó
`ended_at`, `session_closed` y `session_summary`: 180 inserciones, cero
duplicados y cero inválidas. La sesión quedó `pendiente`; por ser experimental
no es elegible para entrenamiento productivo. El predicado persistido también
exige modo operativo, aceptación y cierre para sesiones elegibles.

La revisión independiente confirmó la separación declarada de endpoints y la
configuración del APK Lab USB existente. No certificó un APK operativo nuevo ni
la detención remota de punta a punta durante esta prueba. Un nuevo APK operativo
deberá verificarse antes de distribuirlo; esto no bloquea T08.2.

### Protección del escenario T07-B-R01

El hallazgo de aislamiento del seed se corrigió vinculando la preparación al
proceso dedicado de FirebaseLab y comprobando antes de escribir el PID del hub,
endpoints, ausencia de cuentas y tenants, RTDB vacía y reglas iniciales. El
preflight no es una transacción frente a otros procesos locales concurrentes.
Pasaron **12/12 pruebas focalizadas** con respuestas simuladas; también se
verificó una preparación real satisfactoria en emuladores locales temporales,
con GPS inicialmente vacío. El comando de las pruebas es
`node --test Crono/tests/t07_b_seed.test.mjs`, desde la raíz.

### Limitaciones y pendientes

- T07-B valida un dispositivo y una sesión experimental, no la recopilación
  operativa, la continuidad universal en segundo plano ni todos los dispositivos.
- La base local no está cifrada y contiene ubicaciones sensibles; no compartir
  coordenadas privadas ni tratar estos datos como entrenamiento productivo.
- RTDB conserva solo el último estado; una interrupción puede perder
  publicaciones y un snapshot no reconstruye el historial faltante.
- T08.2 (recopilación operativa persistente) permanece pendiente y requiere su
  propia autorización; la aprobación de T07-B no implica conectarse a producción
  ni iniciar esa fase. T08.1 solo cubrió conectividad acotada.

---

## 2026-12-06 — T08.1: comprobación de conectividad productiva

### Objetivo

Comprobar bajo autorización la conectividad HTTPS/SSE con el origen productivo
sin iniciar una jornada operativa ni escribir en una base persistente.

### Actividades

Se realizó un único `GET` anónimo al endpoint autorizado mediante un arnés
temporal. El arnés usó un `DATA_DIR` temporal, detuvo el colector después de la
línea de base y eliminó el SQLite al finalizar. No se editaron archivos del
repositorio ni se usó `Crono/data`.

### Evidencias

- TLS 1.3 validado, respuesta `200 text/event-stream` y ausencia de redirección.
- El snapshot raíz contenía un registro inactivo compatible con el contrato.
- La ejecución duró **0,651 s**, persistió **0 filas** y cerró una sesión
  `pendiente` con `session_closed` y `session_summary`.
- No se observaron interrupciones; `integrity_check` fue correcto y no hubo
  violaciones de claves foráneas.
- La base temporal fue eliminada y no se publicaron datos crudos.

### Limitaciones

La comprobación se detuvo deliberadamente tras el snapshot; no evaluó deltas,
continuidad bajo servicio, recuperación prolongada ni la ausencia universal de
redirecciones regionales. No convierte T08.2 en una tarea ejecutada.

### Pendientes

T08.2, primera recopilación operativa persistente en `operativo.db`, requiere
autorización propia.

---

## 2026-12-06 — T08-UI.1–3: control de CRONO desde CENTRAL

### Objetivo

Definir e implementar el control local del colector desde CENTRAL sin crear un
servicio remoto ni exponer datos operativos.

### Decisiones y arquitectura

- La API HTTP y el supervisor viven en el proceso local; CENTRAL consume la API
  mediante el proxy de Vite en el perfil `crono-local`.
- El inicio exige modo explícito y una versión de control vigente; la detención
  se dirige al `runId` actual.
- La API valida el ID token de Firebase y la pertenencia del UID a
  `/administradores/{uid}`.
- La proyección histórica no deduce un cierre confirmado de `ended_at`: solo lo
  emite con evidencia positiva del supervisor vivo. Las filas antiguas sin esa
  evidencia quedan en `unknown` («Sin evidencia»).

### Actividades

1. **T08-UI.1:** arquitectura y contrato de la integración local.
2. **T08-UI.2A:** supervisor del ciclo de vida, estados, versión de control y
   bloqueo compartido con la CLI.
3. **T08-UI.2B:** API loopback `/api/crono/v1` y lectura de historial SQLite en
   modo de solo lectura.
4. **T08-UI.3:** ruta `/crono`, cliente tipado, paneles de estado e historial,
   acciones de inicio y detención, sondeo cada 5/15 s y perfil `crono-local`.

### Evidencias

- Supervisor: **173/173** pruebas después de T08-UI.2A-R02.
- API: **199/199** pruebas después de T08-UI.2B-R01.
- CENTRAL: **20/20** pruebas, lint y build correctos.
- T08-UI.2B-R01 corrigió la confirmación histórica falsa descrita en las
  decisiones. La API y la interfaz pasaron a distinguir `confirmed`,
  `unconfirmed`, `unknown` y `open` sin completar evidencia faltante.
- T08-UI.3 dejó un defecto de desborde móvil y un validador de proxy incompleto;
  se corrigieron en T08-UI.3-R01.

### Limitaciones

Las pruebas usaron bases temporales, autoridades simuladas o emuladores y no
acreditan una recopilación operativa. No se desplegó ningún servicio ni se
modificó el esquema SQLite.

### Pendientes

Lanzador de Windows, validación integral y comprobación manual del responsable.

---

## 2026-12-07 — T08-UI.3-R01: correcciones de CENTRAL

### Objetivo

Corregir el desborde horizontal del historial y alinear el proxy con la
validación canónica de la API local.

### Correcciones

- `.crono-screen` fija su columna con
  `grid-template-columns: minmax(0, 1fr)` para contener la tabla.
- `CRONO_API_ORIGIN` exige `http://127.0.0.1:<puerto>` con puerto explícito y
  rechaza `localhost`, IPv6, ruta o puerto omitido. El proxy envía el `Host` y el
  `Origin` canónicos que espera Python.
- Se añadió una prueba de polling tardío que confirma el descarte por `epoch`.
- El validador de PULSO conserva su comportamiento.

### Evidencias

- **20/20** pruebas `test:crono`, lint y build correctos.
- Regresión focalizada de PULSO **1/1**; la suite PULSO se mantuvo en **45/45**
  durante la implementación.
- Seis anchos comprobados en el AppShell real: 360, 412, 768, 1024, 1200 y
  1280 px, sin desborde del historial dentro de su región.
- La corrección quedó en la rama `feat/crono-central`, sin commit ni integración
  en `main` durante esta tarea.

### Limitaciones

La comprobación visual usó datos simulados y no una ejecución operativa real.

---

## 2026-12-07 — T08-UI.4A: lanzador local de Windows

### Objetivo

Permitir que el responsable abra CENTRAL y el servicio local de CRONO con un
acceso directo, manteniendo el colector en ejecución aunque se cierre el
navegador.

### Implementación

- `launch_central.pyw` usa Tkinter/pythonw y es propietario de la API y del
  supervisor; inicia un único hijo Node/Vite con el perfil `crono-local`.
- `LocalCentral` comprueba puertos y requisitos, usa un mutex de Windows y
  valida el arranque con `401` sin Bearer en la API y en el proxy, además del
  HTML de CENTRAL.
- Al salir, cierra el servidor HTTP, drena solicitudes, detiene la ejecución
  propia por `runId`, espera al supervisor y cierra Vite mediante EOF.
- `create_central_shortcut.ps1` crea un `.lnk` que apunta a `pythonw.exe` y al
  lanzador.

### Evidencias

- Lanzador Windows: **11/11** pruebas.
- API/autorización: **26/26**; supervisor: **18/18**; CENTRAL: **20/20**.
- Los tests usaron datos ficticios y no credenciales reales.

### Limitaciones

No se validó todavía el doble clic con una cuenta administrativa real ni el
cierre de una ejecución operativa.

---

## 2026-12-07 — T08-UI.4B: validación integral

### Objetivo

Validar los ocho pasos del recorrido CENTRAL–CRONO con el lanzador Tk real,
navegador real y datos ficticios, sin iniciar T08.2.

### Resultados

Pasaron **8/8** pasos en una pasada final de **23,8 s**. El arnés usó Vite
`crono-local`, proxy, API Python, supervisor, transporte/decoder SSE sobre TCP
loopback y SQLite temporal; la identidad administrativa y el servidor SSE fueron
ficticios.

- La primera ventana mostró el contador **Telemetría insertada** en 0 y lo
  actualizó a 2 sin refresco manual.
- Con el primer navegador cerrado se persistió una tercera observación. Al abrir
  el segundo navegador, el mismo contador llegó a 3; el estado del supervisor
  conservó el mismo `runId` y `sessionId`, sin interrupciones ni reanudaciones.
- Se observaron dos `POST 202`, el cierre quedó confirmado y las tres
  observaciones `FIXTURE_A`, `FIXTURE_B` y `FIXTURE_C` quedaron persistidas en
  ese orden. Al cerrar, el historial mostró una sola sesión con
  `telemetryInserted: 3`.
- **Salir** terminó Vite con código 0; la API dejó de escuchar en 8790 y no
  quedaron listeners en 5175/8790.

### Evidencias

- `%TEMP%\opencode\crono-ui4b-h4v1n0b5\integral-evidence.json`.
- `browser-evidence.json` y capturas `01`–`05` en la misma carpeta.
- Arneses temporales `crono_ui4b.py` y `crono_ui4b_browser.mjs`; no se modificó
  el repositorio por esta validación.

### Limitaciones

No se usó una cuenta administrativa real, un origen operativo ni una base
persistente. En una pasada exitosa anterior se observó un `503` aislado de
historial, recuperado automáticamente y no reproducido en la pasada final; no se
determinó su causa.

---

## 2026-12-10 — T08-UI.4: validación manual y cierre documental

### Objetivo

Comprobar el acceso directo y la interfaz con una cuenta administrativa real, y
cerrar la documentación de T08-UI.1–4B.

### Validación manual

El responsable ejecutó `.\Crono\create_central_shortcut.ps1`; el acceso directo
creado inició CENTRAL local y abrió `http://127.0.0.1:5175`. La validación se
realizó en la ruta `/crono`.

Con una cuenta administrativa real comprobó:

- acceso autorizado a `/crono`;
- comunicación con la API local;
- colector en estado **En espera**;
- ausencia de una base operativa nueva;
- historial experimental existente separado del modo operativo.

No pulsó **Iniciar** ni ejecutó T08.2. No se registran credenciales, DNI,
coordenadas privadas ni identificadores administrativos.

El historial experimental del 06/12/2026 mostró:

| Campo | Valor observado |
|-------|-----------------|
| Inicio | 08:24:04, `America/Lima` |
| Fin | 09:21:54, `America/Lima` |
| Duración | 57 min 49 s |
| Observaciones | 180 |
| Interrupciones | 1 |
| Reanudaciones | 0 |
| Validación | Pendiente |
| Cierre | Sin evidencia |
| Motivo | Interrumpida |

El cierre del registro coincide con lo documentado en T07-B: la interrupción SSE
ocurrió después de recibida la detención y no se recuperó antes del cierre. La
ausencia de evidencia positiva del supervisor actual no niega esos eventos; el
historial no inventa un cierre confirmado.

### Evidencias y límites

- Observación directa del responsable y capturas revisadas; duración de la
  validación manual no registrada.
- La comprobación acredita la operación local con una cuenta real, no una
  recopilación operativa ni el control de un servicio publicado.

### Pendientes

T08.2, modelo predictivo, integración de predicciones en El Burrito e
infraestructura definitiva.

---

## Plantilla de entrada

Copiar esta plantilla para cada nueva entrada y completar solo lo que
corresponda. Si un campo no aplica o no fue medido, indicar `No registrado` en
lugar de inventar información.

```markdown
## AAAA-MM-DD — Título de la entrada

### Objetivo

### Hipótesis

### Decisiones

### Actividades

### Duración registrada

### Evidencias

### Resultados

### Limitaciones

### Pendientes
```
