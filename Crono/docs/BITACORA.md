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
