# PULSO — Referencia técnica y operativa del MVP

## 1. Presentación y propósito

PULSO es el monitor técnico interno del seguimiento del bus universitario del
Ecosistema El Burrito. Permite saber qué publicaciones se observaron, detectar
interrupciones y conservar incidentes para su consulta administrativa en
CENTRAL, sin depender de que alguien mantenga el panel abierto.

Lo construimos para distinguir un recorrido declarado activo de un seguimiento
que realmente sigue publicando. No sustituye el mapa de El Burrito, el productor
GPS de PILOTO ni una herramienta de diagnóstico integral del teléfono.

**Estado vigente:** monitor por servicio, publicado y validado en producción según el responsable (ver [estado de entrega](../engineering/versioning-and-releases.md#12-estado-de-la-simplificación-operativa)). La validación del modelo anterior sobre `AHK-459`, vehículo de prueba ya retirado, queda en §8–9 como evidencia histórica. Esto no acredita el cierre del MVP general.

El historial de recorridos (ADR-033) está implementado, publicado y validado en
producción el **05/12/2026**: la migración `0005` está aplicada en
`pulso-memory-production`, y el Worker que la escribe y la tarjeta de CENTRAL
están publicados. La recuperación histórica puntual se ejecutó sobre 20
recorridos de `EAP-439` con autorización expresa; no es un backfill. §6–8
describen el comportamiento y la evidencia de esa entrega. El registro formal
está en [entrega del historial](../engineering/versioning-and-releases.md#14-historial-de-recorridos-de-pulso).

Esta es la referencia de funcionamiento, alcance y validación. La integración
general vive en [ARCHITECTURE §3.2](overview.md#32-pulso-monitor-de-seguimiento),
los procedimientos técnicos en el [README de CENTRAL](../../AdminWeb/README.md#monitor-pulso-local-y-despliegue-remoto)
y la planificación posterior en [ROADMAP](../planning/roadmap.md#21-evolución-de-pulso-posterior-al-mvp).

## 2. Alcance del MVP

- Lee una vez por ciclo la raíz `/ubicacion_buses` de Firebase RTDB. Evalúa placas declaradas activas, bajo vigilancia previa o con incidentes abiertos; no usa `BUS_ID` ni consulta `/busOperativo`.
- Observa declaración de actividad, antigüedad de publicación y accesibilidad de
  la fuente; conserva estado, comprobaciones, incidentes y recorridos cerrados en
  Cloudflare D1.
- Expone los registros y el historial de recorridos mediante una API
  administrativa y la pantalla `/pulso`.
- Detecta síntomas: una publicación antigua o una lectura fallida. No demuestra
  por sí solo si la causa es red, GPS, batería, Android o un error de aplicación.

El adaptador acepta los seis campos actuales: `isActive`, `timestamp`, `latitude`,
`longitude`, `heading` y `speed`. Distingue campos ausentes e inválidos y no deriva
telemetría adicional. El contrato del productor pertenece a
[Esquema de Firebase §3](firebase-schema.md#ubicacion_busesplaca).

El `timestamp` es de publicación, no del fix GPS original. El heartbeat puede
republicar la última posición: publicación reciente no prueba una medición nueva
ni movimiento. Tampoco unas coordenadas repetidas prueban una avería.

## 3. Funcionamiento operativo

La operación usa un Motorola compartido durante la jornada. Los relevos de
conductores no requieren detener el recorrido ni cambiar la sesión; la cuenta
autenticada no identifica necesariamente al conductor físico del momento.

| Momento | Comportamiento de PULSO |
|---------|------------------------|
| Inicio | Al observar `isActive:true`, registra vigilancia activa. Si inicia un período nuevo, guarda la hora de esa comprobación como inicio observado. |
| Seguimiento normal | Comprueba la fuente cada minuto, evalúa la publicación y conserva el resultado. No exige que CENTRAL esté abierta. |
| Interrupción | Con actividad declarada y publicación de más de tres minutos, abre un incidente de seguimiento interrumpido. No fecha la caída retrospectivamente. |
| Problema persistente | Actualiza el mismo incidente abierto; no crea uno por cada minuto. |
| Recuperación | La primera publicación reciente inicia confirmación; una segunda válida y con timestamp mayor confirma y cierra el incidente. |
| Detención normal | Al observar `isActive:false`, desactiva la vigilancia del recorrido, archiva como cerrado el período con inicio observado (si existe), limpia su inicio y cierra seguimiento interrumpido por inactividad, sin inventar recuperación. |
| Fuera del recorrido | El cron registra el resultado del servicio aun sin placas candidatas. Un bus inactivo sin pendientes no se vuelve a evaluar hasta ser candidato. |

Ausencia de nodo, declaración inválida o fuente inaccesible no equivalen a
DETENER: conservan la última vigilancia conocida. Si todavía no se observó
actividad, una fuente inaccesible no abre un incidente de recorrido.

Una raíz `null` es una lectura válida sin placas publicadas; no equivale a `false` para un bus. Una raíz con formato inválido se registra como `invalid` y no modifica la memoria por placa. Los nodos inválidos se señalan por placa; no se interpretan como detenciones.

El inicio observado persiste durante interrupciones, recuperación, falta de
acceso a Firebase y reinicios del Worker con la misma memoria compatible. Un
relevo sin `false` observado mantiene el mismo período. No existen horarios de
jornada ni identificación inequívoca de cada recorrido en este MVP.

El Worker archiva el cierre solo al observar un `isActive:false` válido para un
período con inicio conocido, tanto si la detención fue manual como remota. Ni
la orden ni su ACK cierran el historial. CENTRAL puede conservar la tarjeta de
detención remota para mostrar el resultado después de observar la inactividad.
La identidad del registro sigue siendo la del período observado.

## 4. Arquitectura técnica

```text
PILOTO → Firebase RTDB → Cloudflare Worker (cron) → D1
                                                            ↓
                                      API administrativa → CENTRAL
```

Son dos procesos independientes, aunque el cron y la API pertenecen al mismo
Worker:

1. **Vigilancia:** el cron carga la memoria anterior, lee RTDB, adapta los campos,
   ejecuta el evaluador puro y persiste estado, observación, incidentes y el
   recorrido cerrado.
2. **Consulta:** CENTRAL envía su ID token de Firebase Authentication a
   `GET /api/pulso`. El Worker autoriza mediante Firebase y lee únicamente D1
   para devolver los registros. No ejecuta una evaluación ni consulta el tracking.

La lectura operativa del tracking es HTTP pública, sin token de conductor ni
escrituras en RTDB. La autorización administrativa es distinta: el Worker
prevalida el token y delega su verificación a Firebase al leer
`/administradores/{uid}` con las reglas existentes. La existencia del nodo concede
acceso; la UI, el email y el UID enviado por el cliente no sustituyen esa frontera.
La API depende de Firebase para autorizar, aunque sus datos provengan de D1.
La lectura usa timeout y límite de respuesta, bloquea redirecciones y diferencia
fallos sanitizados; no intenta destinos alternativos ni registra el payload crudo.

| Responsabilidad | Fuente en `AdminWeb/` |
|-----------------|-----------------------|
| Evaluación pura, sin I/O ni temporizadores | `monitor/src/domain/evaluateTracking.ts` |
| Lectura HTTP y adaptación de los seis campos | `monitor/worker/src/firebaseRtdb.ts`, `toTrackingObservation.ts` |
| Ciclo automático y validación de configuración | `monitor/worker/src/index.ts`, `executionConfig.ts` |
| Memoria e incidentes transaccionales | `monitor/worker/src/trackingStore.ts`, `trackingIncidents.ts` |
| Apertura y cierre del historial de recorridos | `monitor/worker/src/trackingTrips.ts` |
| API y autorización administrativa | `monitor/worker/src/pulsoRead.ts`, `adminAuthorization.ts` |
| Consulta, presentación y reloj visual | `src/features/pulso/services/pulso_service.ts`, `pulsoPresentation.ts`, `screen/PulsoScreen.tsx` |
| Historial de recorridos en CENTRAL | `src/features/pulso/screen/TripHistoryPanel.tsx` |

En remoto, la API exige HTTPS, `GET` sin query y, cuando se envía `Origin`, el
origen exacto de CENTRAL. El preflight autorizado acepta `GET` + `Authorization`
con `OPTIONS` 204; las respuestas no se cachean. Distingue 401 por sesión
ausente/token inválido, 403 por acceso denegado y 503 por configuración o servicio
no disponible. No expone coordenadas, perfiles, SQL ni credenciales.
`/evaluate` es exclusivamente local, limitado a loopback y cabecera
`X-Pulso-Local: 1`; no es una forma de forzar comprobaciones en producción.

La API devuelve `service` (última revisión agregada o `null`), `buses` (cada placa con `observedState`, `lastCheck` e incidentes), `activeIncidents`/`recentIncidents` agregados y `trips` con hasta los últimos 200 recorridos cerrados. Un mismo batch de `SELECT` lee la revisión, los estados, las observaciones enlazadas por `last_check_id` y los incidentes; el historial usa una consulta posterior. Cada recorrido de `trips` expone `id`, `busId`, `startedAt`, `endedAt`, `durationMs` e `incidentCount`, ordenado por `endedAt` descendente. `incidentCount` cuenta incidentes cuyo intervalo se solapa con el recorrido. Los códigos de error
principales son `authentication-required`/`invalid-token` (401), `access-denied`
(403) y `authorization-not-configured`/`authorization-unavailable`/
`read-not-configured`/`read-failed` (503). No confundir autorización inaccesible
con un incidente persistido de acceso a la fuente del tracking.

`trips: null` indica que solo la consulta del historial falló; la respuesta
conserva `service`, `buses` e incidentes y el Worker registra
`pulso-trip-history-unavailable`. El cliente también lo muestra como no
disponible si el arreglo no cumple el contrato. `trips: []` indica una consulta
correcta sin recorridos cerrados. Un historial vacío no oculta ni invalida el
estado actual.

## 5. Estados e incidentes

### Clasificación del seguimiento

La clasificación resume la última comprobación; no es el estado de un incidente
ni una certificación de la situación actual del bus. CENTRAL la presenta con una
etiqueta operativa en «Estado del recorrido» y conserva la etiqueta técnica en
«Detalle del estado registrado».

| Código | Etiqueta operativa | Etiqueta técnica y significado |
|--------|--------------------|--------------------------------|
| `active-publishing` | Seguimiento funcionando | Recorrido activo · Publicación reciente. |
| `active-publication-stale` | Seguimiento interrumpido | Recorrido activo · Publicación interrumpida. |
| `recovering-pending` | Seguimiento en recuperación | Recuperación pendiente de confirmación. |
| `recovering-confirmed` | Recuperación confirmada | Recuperación confirmada; después puede volver a publicación reciente. |
| `inactive-unconfirmed` | Bus fuera de recorrido | Recorrido inactivo · Finalización no confirmada: hay `false`, pero falta evidencia independiente de detención. |
| `source-unavailable` | Estado del recorrido sin confirmar | Fuente inaccesible: no se pudo obtener una respuesta utilizable de RTDB. |
| `insufficient-data` | Información del recorrido incompleta | Información insuficiente: falta una declaración o un timestamp utilizable para decidir. |
| `inactive-finalized` | Bus fuera de recorrido | Recorrido finalizado con evidencia. Existe en el evaluador, pero requiere telemetría que el adaptador actual no proporciona. |

El evaluador admite campos futuros como `tripSessionId`, `gpsFixId`,
`gpsFixTimestamp` y `stopEvidence`; se simulan en pruebas del dominio. No son
capacidades conectadas al productor actual ni evidencia disponible en producción.
La finalización no confirmada tras DETENER es un límite de observabilidad, no una
prueba de que la detención haya fallado.

### Incidentes persistentes

| Tipo | Apertura | Cierre |
|------|----------|--------|
| `tracking-interrupted` — Seguimiento interrumpido | Vigilancia activa y clasificación `active-publication-stale`. | `publications-recovered` al confirmar recuperación, o `tracking-inactive` al observar `false`. |
| `source-unavailable` — Fuente inaccesible | Vigilancia activa y fuente `unavailable` (p. ej., error de red, timeout o HTTP denegado). Una raíz `invalid` no actualiza incidentes por placa. | `source-accessible` al recuperar una lectura válida de la fuente, aunque falte el nodo de la placa o siga antigua su publicación. |

- **Umbral:** antigüedad estrictamente mayor a `180000` ms. A los tres minutos
  exactos no se abre interrupción; la detección ocurre en una comprobación posterior.
- **Recuperación de publicaciones:** dos observaciones de publicaciones recientes
  válidas con timestamps crecientes. Repetir el mismo dato no suma confirmación;
  una nueva interrupción durante la recuperación reinicia las confirmaciones.
- **Acceso a la fuente:** no necesita dos publicaciones nuevas para cerrar su
  incidente. Restablecer acceso no equivale a recuperar publicaciones.
- Ambos incidentes pueden coexistir. Hay uno abierto como máximo por fuente,
  bus y tipo; las comprobaciones posteriores actualizan `updated_at`,
  `last_check_id` y `check_count` hasta el cierre.
- `duration_ms = closed_at - opened_at`: duración del incidente observado, no
  duración exacta de la desconexión ni del recorrido. Abierto, no tiene duración
  final persistida. Una recurrencia posterior al cierre puede crear otro incidente.

## 6. Memoria y persistencia

| Tabla D1 | Responsabilidad y conservación |
|----------|--------------------------------|
| `tracking_state` | Snapshot por fuente y bus: revisión, última comprobación, clasificación, configuración, memoria del evaluador, vigilancia e inicio observado. Conserva las últimas coordenadas necesarias para comparar, no un trayecto histórico. |
| `tracking_observations` | Resumen sanitizado de cada comprobación aceptada, declaración, timestamp de publicación y resultado. No almacena un historial de coordenadas precisas. Se podan filas de más de siete días al guardar nuevas comprobaciones, preservando la observación actual. |
| `tracking_incidents` | Identidad, tipo, apertura, última observación, contador, cierre, motivo y duración observada. Sin poda automática implementada. |
| `tracking_trips` | Historial permanente por fuente y bus: `started_at`, `ended_at` y los `check_id` observados. `origin` distingue `observed` de `reconstructed`. Una fila abierta por bus; las filas sin cierre que un rollback deja atrás se marcan `superseded=1`. No se poda. |
| `service_checks` | Última revisión de cada fuente: `evaluated_at`, estado `ok`/`unavailable`/`invalid` y placas activas e inválidas. Se guarda aparte del batch por bus, incluso sin candidatos. |

La clave combina modo/origen/namespace de la fuente y bus. La memoria conserva
interrupciones y recuperación entre ejecuciones sin depender de variables del
proceso. Su versión y configuración deben ser compatibles; una memoria ilegible
o incompatible falla explícitamente, sin reiniciarse ni consultar la fuente como
si no existiera estado previo.

El estado anterior se carga antes del HTTP. El batch D1 escribe snapshot,
historial, poda, incidentes y el historial de recorridos con control de
concurrencia (`revision` y `last_check_id`); una comprobación perdedora no debe
sobrescribir otra aceptada ni producir actualizaciones parciales
(`memory-conflict`). Las sentencias del recorrido también exigen el token CAS y
se revierten con el resto del batch si falla una escritura.

| Migración en `monitor/worker/migrations/` | Cambio |
|----------------------------------------|--------|
| `0001_tracking_memory.sql` | Crea snapshot, historial, claves e índice de retención. |
| `0002_tracking_incidents.sql` | Agrega vigilancia conservando la última declaración conocida y crea incidentes e índice único parcial; no fabrica incidentes históricos. |
| `0003_tracking_observed_start.sql` | Agrega `observed_trip_started_at` nullable, entero positivo y no posterior a `evaluated_at`; no reconstruye inicios anteriores. |
| `0004_service_checks.sql` | Agrega la revisión agregada por fuente, sin placa sintética. |
| `0005_tracking_trips.sql` | Crea el historial de recorridos, la clave única por fuente/bus/inicio y el índice único parcial de recorrido abierto. No fabrica recorridos históricos. |

El inicio se guarda fuera de `prior_state_json`, sin cambiar el evaluador ni su
versión de memoria. Se asigna a `evaluated_at` al iniciar un período observado,
se conserva mientras la vigilancia siga activa y se limpia al observar `false`.
Un período ya activo sin inicio confiable sigue con `null` hasta que termine;
no se fecha desde una migración o un despliegue.

La API expone el inicio del período activo por placa como
`buses[].observedState.observedTripStartedAt`. Al observar `false` con un inicio
previo, el mismo batch archiva el recorrido cerrado en `tracking_trips` y el
snapshot queda sin inicio activo. La duración se deriva de `ended_at - started_at` en
CENTRAL, en minutos enteros u horas y minutos. La tabla conserva solo los
extremos observados, no un trayecto GPS ni una duración medida por segundo. Se
conserva indefinidamente y la poda de `tracking_observations` no la afecta. Un
cierre de un período que ya estaba activo sin comprobación inicial conocida
puede quedar con `start_check_id` nulo; `origin='reconstructed'` exige ambos
identificadores.

Un índice único parcial garantiza como máximo una fila abierta
(`ended_at IS NULL AND superseded = 0`) por fuente y bus. Antes de insertar un
período nuevo, el mismo batch marca `superseded=1` cualquier fila abierta con
otro `started_at`. Por eso una fila que quedó sin cierre tras un rollback no
impide archivar recorridos futuros: deja de contar como abierta al abrir el
siguiente período. Si el nuevo período coincidiera exactamente con el
`started_at` pendiente, la clave única los trata como el mismo registro y no se
crea una segunda fila abierta.

## 7. Interfaz de CENTRAL

`/pulso` muestra «Estado de PULSO», «Incidentes» y tarjetas de recorrido únicamente para placas activas, bajo vigilancia o con incidentes abiertos. Ocultar una tarjeta no filtra el historial. Con una lectura válida y sin tarjetas pendientes, aparece «Sin recorridos activos». Si más de una placa declara `isActive:true`, aparece «Anomalía: más de un bus marcado como activo», sin inferir que existan dos recorridos reales.
Todas las fechas se presentan en `America/Lima`. Los indicadores describen los
registros consultados; no certifican la situación actual del bus, del monitor ni
de la red.

### Estado del recorrido

El encabezado usa la etiqueta operativa de la clasificación (§5). El bloque
muestra la última publicación del bus y, solo mientras la vigilancia está activa
y la clasificación no es de inactividad, el inicio y el tiempo de recorrido.

| Indicador | Qué representa |
|-----------|----------------|
| Encabezado y descripción | Etiqueta operativa de la clasificación en la última comprobación (§5). |
| Inicio observado | Primera comprobación del período activo registrado. No es necesariamente la hora de INICIAR en PILOTO. |
| Tiempo de recorrido | Estimación desde ese inicio, incluyendo interrupciones. No mide transmisión GPS continua. |
| Última publicación del bus | `publicationTimestamp` recibido de RTDB, si es utilizable; no es hora del fix GPS ni hora de lectura de PULSO. |
| Detención | Solo en estados inactivos: «Declarada» o «Con evidencia registrada», con «Sin verificación independiente» cuando falta esa evidencia. |
| Detalle del estado registrado | Desplegable con la etiqueta técnica, `declaredActive` y `monitoringActive`. |

Con vigilancia inactiva o clasificación de inactividad, el bloque omite inicio y
duración en lugar de mostrar «No aplica». Con vigilancia activa y sin inicio
confiable muestra «Inicio no determinado» y omite la duración. Si los datos están
vencidos, la raíz es inválida o la consulta falló, el bloque pasa a tono de advertencia y antepone
«Último estado: » con la aclaración «Según la última revisión guardada; falta
confirmar la situación actual».

**Inicio y duración:** con datos recientes y fuente/declaración activas
confirmadas, el reloj del servidor ancla la estimación y el tiempo local la hace
avanzar. Si los datos envejecen, falla la consulta, la raíz es inválida, la fuente de la placa no está `ok` o la
declaración es desconocida, se limita a la última comprobación guardada con la
etiqueta «(hasta la última comprobación guardada)».

### Estado de PULSO

Este bloque describe la revisión del monitor, no el recorrido. Muestra cuándo se
realizó la última revisión, su antigüedad y el resultado de la conexión con
Firebase.

| Indicador | Qué representa |
|-----------|----------------|
| Encabezado | «Revisión reciente», «Sin revisión reciente», «Última revisión guardada», «Revisión con datos inválidos», «Revisión con fallo de conexión» o «Sin comprobación de servicio». |
| Última revisión | `evaluatedAt`: cuándo PULSO evaluó el dato guardado. |
| Hace cuánto | Tiempo desde esa revisión, no desde la última publicación del teléfono. |
| Conexión con Firebase | «Consulta completada», «Respuesta inválida de Firebase» o «No se pudo consultar», según el resultado. En fallo o raíz inválida, los recorridos activos quedan «Sin confirmar». |

El encabezado prioriza la antigüedad: una revisión vencida muestra «Sin revisión
reciente» aunque su fuente haya sido accesible. Con datos vencidos o consulta
fallida, la conexión se refiere a la última revisión guardada y no confirma el
acceso actual.

### Incidentes

Un único bloque agrupa los problemas abiertos y el historial reciente, con el
número de incidentes activos en una insignia.

- **Incidentes activos:** los que permanecían abiertos en la última revisión.
  Sin ellos, muestra «Sin incidentes activos».
- **Historial reciente:** los últimos 20 incidentes, abiertos y cerrados, del
  más reciente al más antiguo. No es la totalidad de D1 y puede incluir un
  incidente que también aparezca como activo.
- Cada incidente muestra placa, tipo, estado «Abierto»/«Cerrado», inicio, última
  observación y cierre; al estar cerrado agrega la duración registrada y el
  resultado (§5). Abierto, indica «Sin cierre registrado».

Sin incidentes guardados, el historial lo dice explícitamente y aclara que las
revisiones del servicio sí están guardadas.

### Historial de recorridos

La tarjeta «Historial de recorridos» aparece debajo de Incidentes y lista hasta
los últimos 200 recorridos cerrados, del fin más reciente al más antiguo. El
recorrido activo no se duplica aquí: permanece en su tarjeta de estado hasta que
PULSO observe el cierre.

- **Filtros:** `Desde` y `Hasta` comparan la fecha de inicio en `America/Lima`
  (inclusive); `Clasificación` acepta `Todas` o una etiqueta. `Limpiar filtros`
  restablece los tres. Si `Hasta` es anterior a `Desde`, se avisa y no se lista.
- **Clasificación por duración observada:** `Muy corto` (<5 min), `Corta
  duración` (5 min–<1 h), `Parcial` (1 h–<6 h) y `Prolongado` (≥6 h). Es una
  etiqueta de interfaz; no modifica el estado ni el archivo.
- **Tiempo acumulado por día:** suma las duraciones de los recorridos filtrados
  y las atribuye al día de inicio en Lima. Un recorrido que cruza medianoche se
  imputa completo al día en que empezó.
- **Cada recorrido:** placa, clasificación, fecha de inicio, inicio y fin
  observados, duración e incidentes asociados por solapamiento temporal. Las
  horas se muestran en `America/Lima`.
- La nota al pie aclara que la duración se basa en los extremos observados e
  incluye interrupciones.

Estados: con `trips: null`, la tarjeta muestra «Historial no disponible. Vuelve a
intentar con Actualizar.» y no invalida el resto de la pantalla. Un arreglo vacío
muestra «Sin recorridos cerrados registrados»; con filas pero sin coincidencias,
«Sin coincidencias». Ocultar la tarjeta o filtrar no altera D1.

### Actualización, antigüedad y errores

**Dos ciclos independientes:** el Worker comprueba cada minuto; CENTRAL consulta
al entrar y cada 60 s mientras la pantalla permanece montada. Actualizar repite
la consulta, sin evaluar ni escribir D1. No hay sincronización entre ambos ciclos
ni garantía de que la pantalla refleje una comprobación inmediatamente.

CENTRAL impide consultas solapadas, cancela al salir y descarta respuestas
tardías. Un error conserva los últimos registros con aviso; una denegación 401/403
retira los datos. Sin comprobaciones guardadas muestra «Sin registros de PULSO»;
no lo confunde con un error ni con ausencia de incidentes.

La antigüedad visual avanza sin reclasificar el seguimiento ni crear incidentes.
Superado el umbral de antigüedad de comprobación, un aviso indica «Datos
antiguos»; una consulta exitosa no rejuvenece una comprobación vieja. La
advertencia significa que el estado y los incidentes guardados no confirman la
situación actual.

### Detención remota

Las tarjetas de recorrido activo —según la última comprobación de PULSO— ofrecen
«Detener recorrido» cuando la sesión es administrativa. La acción se habilita
solo con conexión, reloj de servidor disponible, `target.available:true` en
`/pilotoStop/{busId}` y sin una orden vigente. El diálogo advierte que la orden
vence a los 90 s.

- La escritura usa REST y conserva la identidad del recorrido confirmada en el
  diálogo; no usa la cola offline del SDK.
- La interfaz informa el envío, la espera, el vencimiento y el `ack` de PILOTO.
  Un cambio de `runId`/`pilotUid` descarta el intento anterior; un `ack` tardío
  se aplica si coincide con la orden.
- `target.available:true` no prueba que el proceso de PILOTO siga vivo; ver
  [tracking §9.7](tracking.md#97-detención-remota).
- El contrato del canal está en [esquema §4](firebase-schema.md#4-nodos-de-administración).

La corrección de estados de confirmación de CENTRAL se publicó en producción
(commit `a11028e`) y la suite final de PULSO quedó en 40/40.

## 8. Operación en producción

### Configuración y control

La configuración versionada está en `AdminWeb/monitor/worker/wrangler.jsonc`, entorno
`production`: Worker `pulso-monitor`, binding `PULSO_DB` a
`pulso-memory-production`, modo `cloudflare`, memoria `d1` y fuente
`operative-public`. Cron `* * * * *`, `PULSO_SCHEDULE_ENABLED="true"`, umbral
`180000` ms, recuperación `2`, tolerancia futura `5000` ms y timeout HTTP
`5000` ms. Previews deshabilitadas. Una configuración remota incompleta falla
antes de leer tracking o persistir una comprobación.

- Worker/API: `https://pulso-monitor.elburrito.workers.dev/api/pulso`.
- CENTRAL: `https://burritounmsm.web.app/pulso`; origen permitido
  `https://burritounmsm.web.app`.
- La build usa `VITE_PULSO_API_ORIGIN`; la autorización usa las variables
  `PULSO_ADMIN_*` del proyecto `burritounmsm`. No hay login adicional de PULSO.

Para comprobar funcionamiento, abrir CENTRAL con una sesión administrativa y
comparar comprobaciones sucesivas, su antigüedad y la fuente. Un estado inactivo
puede ser normal; no equivale a cron detenido. Si hace falta diagnóstico técnico,
contrastar ejecuciones programadas, errores sanitizados y última escritura D1.
Un fallo de D1/configuración falla el handler; un fallo de fuente correctamente
guardado no es el mismo caso. El botón Actualizar no repara ni dispara el cron.

Para suspender vigilancia, el interruptor y el trigger son controles distintos:
apagar el primero evita evaluar/persistir en la entrada programada; retirar el
cron evita futuras invocaciones. La API puede seguir consultando memoria, que
envejecerá. No se limpia D1 ni se simula DETENER. El procedimiento de cambio,
publicación y verificación pertenece al
[README de mantenimiento](../../AdminWeb/README.md#mantenimiento-de-la-vigilancia).

### Historial de recorridos: publicación y recuperación puntual

La migración `0005` es aditiva y se aplicó antes de publicar el Worker que
escribe `tracking_trips`. Un Worker anterior a `0005` ignora esa tabla; por eso
la migración pudo aplicarse con la versión vigente todavía activa, sin perder
estado ni observaciones. La publicación del Worker fue antes que la de CENTRAL.
La decisión y sus alternativas están en [ADR-033](../adr/adr-033.md).

**Entrega del 05/12/2026, publicada y validada.** SHA fuente oficial
`9ce9fe41f0f043462298abe8c6f21dbfe0fc7d8a` (PR #12 integrado en `main`). Orden
ejecutado:

1. Aplicar `0005` en `pulso-memory-production` y verificar integridad.
2. Ejecutar la recuperación puntual autorizada de `EAP-439`. La inserción era
   compatible con el Worker anterior porque solo agrega filas cerradas.
3. Desplegar el Worker y confirmar que el cron persiste comprobaciones nuevas y
   que `GET /api/pulso` devuelve los recorridos.
4. Publicar CENTRAL y verificar la tarjeta «Historial de recorridos».

Evidencia de producción:

| Componente | Evidencia registrada |
|------------|----------------------|
| D1 `pulso-memory-production` | `0005_tracking_trips.sql` aplicada; sin migraciones pendientes; `PRAGMA quick_check` correcto. Conservados `tracking_state` (2), `tracking_observations` (13474), `tracking_incidents` (5) y `service_checks` (1). |
| Worker `pulso-monitor` | `https://pulso-monitor.elburrito.workers.dev`, Version ID `736051cf-bd4d-4d72-a0f2-f8b7ec41c4f5`; cron cada minuto conservado; ejecuciones consecutivas correctas; `OPTIONS` y `GET /api/pulso` correctos desde CENTRAL. Deployment ID no proporcionado. |
| CENTRAL / Hosting `burritounmsm` | `https://burritounmsm.web.app/pulso`; publicación y visualización del historial, filtros, totales diarios y clasificación confirmadas por el responsable. Version ID y Release ID de Hosting no proporcionados. |
| Validación automatizada | Worker 146/146; CENTRAL 43/43; integración API 6/6; integración de pantalla 9/9; `typecheck`, `lint` y `build` aprobados; compatibilidad con detención remota validada localmente. |
| Estado final en D1 | `origin=reconstructed`: 20; `origin=observed`: 1; total 21 recorridos. Visualización posterior confirmada por el responsable. |

No se confunde el Version ID del Worker con un Deployment ID ni se inventan los
identificadores de Hosting no proporcionados.

La prueba automática en producción del 05/12/2026 registró un recorrido de
`EAP-439` iniciado a las 13:01:12 y cerrado a las 13:05:11 (3 min 59 s,
`Muy corto`), con 0 incidentes asociados; el registro y el cierre automático se
visualizaron en CENTRAL.

La recuperación histórica usó un respaldo privado de 3395 observaciones
originales e identificó 21 períodos cerrados. Se excluyó el período del 28/11 por
evidencia insuficiente de su inicio. Primero se recuperó el recorrido
originalmente autorizado del 01/12 (17:02:12–21:29:12); después, con autorización
expresa del responsable, se recuperaron los otros 19 mediante el mismo script
existente. Todas las inserciones se basaron en timestamps y `check_id` originales
y en las comprobaciones del script contra D1, sin duplicados. El total histórico
aproximado es de 56 h 13 min de actividad declarada, no de circulación efectiva.
No se implementó un sistema general de backfill.

Reglas de la recuperación (histórico ejecutado y límites reutilizables):

- Solo el bus `EAP-439`. La ampliación de 1 a 20 recorridos fue una excepción
  puntual autorizada expresamente, no un cambio de alcance ni un backfill.
- El script `monitor/worker/scripts/reconstruct-trip.ts` solo genera SQL; no
  abre D1 ni ejecuta Wrangler. Exige un único candidato con observación inicial
  `ok`/activa, límites observados y observaciones contiguas.
- La inserción usa `origin='reconstructed'`, conserva los `check_id` reales y es
  idempotente por `(source_key, bus_id, started_at)`. Si la evidencia es
  insuficiente o ambigua, no inserta.
- El procedimiento reutilizable, con sus comandos, vive en el
  [README de CENTRAL](../../AdminWeb/README.md#recuperación-puntual-del-recorrido-eap-439).
  Cada nueva recuperación requiere autorización y evidencia verificable; no se
  recuperan pruebas ni días sin evidencia.

Un rollback que pierda el cierre deja la fila sin `ended_at`; no se le inventa
una hora. Al abrir un período posterior, el batch la marca `superseded=1` y el
índice abierto único no bloquea el nuevo recorrido. Esa fila no aparece en el
historial de cerrados.

### Evidencia histórica de publicación (modelo anterior)

La integración administrativa inicial del 15/11/2026 mostró correctamente
«Sin registros de PULSO» con D1 vacía. Ese resultado fue previo a activar la
vigilancia; no describe el estado posterior a las pruebas del 18/11.

| Hito | Evidencia registrada |
|------|----------------------|
| Activación, 15/11/2026 | Cron e interruptor habilitados; dos ejecuciones programadas reales consecutivas, revisiones 1 y 2, coincidentes con D1 y sin incidentes para el bus inactivo. |
| Migración `0003`, 18/11/2026 | Aplicada antes del nuevo Worker. Conservados el estado y las 4190 observaciones previas mediante comparación de hashes; sin pérdida ni reinicialización, `quick_check` correcto y sin violaciones de claves foráneas. |
| Worker publicado, 18/11/2026 | Versión `0423f706-8ee8-4cec-a3d4-3f09bef83e33`, deployment `e1178ef4-926c-48e9-ad2f-f31a0d4195a5`, `20:16:04.969567Z`. Referencia previa: `add07c85-1cb5-49d8-a24f-4bd72544e2d5`. |
| Cron tras publicación | Revisiones 4193 y 4194, `20:17:12.259Z` y `20:18:12.346Z`, ejecuciones reales correctas y resultados coincidentes en D1. Snapshot previo a la jornada de pruebas: 1 estado, 4194 observaciones, 0 incidentes, bus inactivo e inicio `null`. |
| Central publicada, 18/11/2026 | Release `1795033146333000`, versión `3026576fcc32c269`, `20:19:06.333Z`, finalizada. Referencia previa: `3b69ad434e3d33d7`, release `1794782963690000` (refresco automático). |

Las horas de publicación de esa tabla son UTC (`Z`). Los cuatro archivos de
Hosting coincidieron con `dist/` por SHA-256 y `/pulso` resolvió a `index.html`.
Las verificaciones HTTPS registraron 401 sin token o con token malformado,
preflight 204 con CORS exacto, rechazo de origen ajeno/métodos no permitidos y
403 en `/evaluate`. No se conservaron contraseñas ni tokens en la evidencia.

Estas son referencias históricas, no una consulta remota actual. Un rollback
requiere revisar compatibilidad: el Worker anterior a `0003` no mantiene el
inicio observado; no se debe asumir que la fecha seguirá siendo confiable tras
alternar versiones. Un Worker anterior a `0005` no archiva recorridos; al volver
a `0005`, una fila abierta con otro inicio se marca `superseded=1` y el nuevo
período se archiva con normalidad, sin completar el cierre perdido. No se
elimina la columna ni el historial para revertir UI.

## 9. Validación operativa del MVP

**Evidencia histórica previa al monitor por servicio.** Fecha: 18/11/2026. Bus de prueba: `AHK-459`. Zona: `America/Lima` (Perú).
Pruebas con Motorola, BurritoDriverApp, Firebase de producción, Cloudflare y
Central. Fuente: registro operativo aportado por el responsable del proyecto.

| Prueba | Resultado y alcance comprobado |
|--------|--------------------------------|
| 1. Recorrido inactivo | Aprobada. Se observó la inactividad. |
| 2. Inicio del recorrido | Aprobada. Inicio del período activo observado a las 15:49:12. |
| 3. Seguimiento normal y duración | Aprobada mediante observación continuada; no se ejecutó por separado todo el procedimiento original. Se comprobó la continuidad del inicio observado durante interrupción y recuperación. |
| 4. Detección de interrupción | Aprobada. Incidente abierto a las 15:54:12 tras dejar de llegar publicaciones recientes. |
| 5. Persistencia sin duplicados | Aprobada. A las 15:59:12 seguía abierto el mismo incidente, sin duplicados. |
| 6. Recuperación y cierre | Aprobada. Recuperación confirmada y cierre a las 16:03:12; duración registrada de nueve minutos. |
| 7. Detención normal | Aprobada. Inactividad observada a las 16:07:12; el inicio observado dejó de aplicar. |
| 8. Ausencia de incidentes tras finalizar | Aprobada. A las 16:15:12 continuaban las comprobaciones sin nuevos incidentes. |

### Cronología comprobada

| Hora en Lima | Hecho registrado |
|--------------|------------------|
| 15:49:12 | PULSO observa el inicio del período activo. |
| 15:50:47 | Última publicación antes de desconectar Internet. |
| Aproximadamente 15:51 | Se desconecta Internet del Motorola. |
| 15:54:12 | PULSO detecta la interrupción y abre el incidente. |
| 15:59:12 | El mismo incidente permanece abierto, sin duplicados. |
| Aproximadamente 16:01 | Se restablece Internet. |
| 16:03:12 | PULSO confirma la recuperación y cierra el incidente. |
| Aproximadamente 16:07 | Se presiona DETENER RECORRIDO en DriverApp. |
| 16:07:04 | Publicación con `isActive:false`, según el registro operativo. |
| 16:07:12 | PULSO observa la inactividad. |
| 16:15:12 | Continúa comprobando Firebase sin generar nuevos incidentes. |

Los **nueve minutos** corresponden a `16:03:12 − 15:54:12`, entre apertura y
cierre observados. No equivalen a la duración exacta del corte de Internet.
El registro de `false` no implica que DETENER renueve el campo `timestamp`:
el contrato del productor conserva su distinción entre declaración y publicación.

El inicio observado se mantuvo durante interrupción y recuperación y dejó de
aplicar al finalizar. No se atribuyen a esta jornada fallos provocados de acceso
a Firebase, reinicios, cambios de conductor ni fallos del propio Worker.

### Verificación automatizada previa a la publicación

Se registraron **237 pruebas aprobadas**: 147 de Worker, 45 de evaluador, 29 de
cliente/presentación/navegador, 9 de integración de pantalla, 6 de API y 1
histórica de RTDB. También aprobaron typecheck, lint, build y ensayo de despliegue;
el build informó un chunk de 521,27 kB, superior al aviso de 500 kB.

La cobertura incluye fuente inaccesible, reinicios, concurrencia, integridad de
migraciones, retención y refresco con reloj controlado. Es evidencia automatizada,
no pruebas físicas adicionales ni una nueva ejecución durante el cierre
documental. No se acredita con estas ocho pruebas una jornada completa de ocho
horas ni una medición independiente del intervalo exacto de refresco en producción.

## 10. Limitaciones y evolución futura

### Límites aceptados del MVP

- Observa publicaciones, no garantiza frescura de cada medición GPS ni identifica
  necesariamente la causa de una interrupción.
- No supervisa integralmente errores internos de PILOTO ni de El Burrito,
  y no garantiza detectar fallos del propio Worker sin supervisión externa.
- El muestreo periódico introduce demora entre un hecho y su observación; no es
  telemetría continua ni una alarma instantánea.
- La lectura de la raíz tiene un límite de 16 KiB; si se supera, se registra como fuente inaccesible, no como lista vacía.
- Sin observar un `false` entre períodos puede unir recorridos diferentes.
  El inicio observado no es necesariamente el instante exacto de INICIAR.
- La duración observada incluye cortes de conexión. El historial conserva los
  extremos observados, no un trayecto GPS ni una medición exacta de INICIAR y
  DETENER.
- El historial solo contiene recorridos cerrados; el período activo sigue en su
  tarjeta. Un período sin inicio confiable no se archiva y un `false` no
  observado puede unir recorridos.
- La API devuelve como máximo los 200 recorridos cerrados más recientes; el
  resto permanece en D1 sin paginación en la interfaz.
- Los incidentes se asocian por solapamiento temporal. No se calcula
  disponibilidad, porcentaje de servicio ni duración sin interrupciones.
- Una reconstrucción puntual no es un backfill: exige un único candidato
  verificable y no completa evidencia faltante. Un cierre perdido por rollback
  queda sin archivar y fuera del historial.
- `false` permite reconocer inactividad, pero no aporta la evidencia independiente
  necesaria para clasificar finalización confirmada.
- Fuente accesible no significa publicación reciente; una consulta exitosa de
  CENTRAL no significa comprobación nueva ni estado actual confirmado.

Son límites de diseño y observabilidad, no fallos encontrados en las ocho pruebas.

La detención remota agrega sus propios límites de presencia y confirmación; ver
[tracking §9.7](tracking.md#97-detención-remota).

### Capacidades no implementadas y posibilidades posteriores

No están conectadas la identidad inequívoca de recorrido/fix ni evidencia
independiente de detención; tampoco hay supervisión externa del monitor,
diagnóstico integral de aplicaciones ni notificaciones externas. La
disponibilidad porcentual, la exportación y la edición del historial no están
implementadas. Telegram y Healthchecks no están implementados; permanecen como posibilidades futuras. La detección de varias placas en el snapshot no es gestión de flota ni autoriza recorridos adicionales.

Más telemetría podría separar mejor publicación y medición; supervisión externa
podría cubrir el fallo del monitor. Ambas requieren diseño, alcance y validación
propios, no se obtienen habilitando únicamente una etiqueta del evaluador.
La clasificación de estas posibilidades, su postergación y cualquier aprobación
futura pertenecen a [ROADMAP §2.1](../planning/roadmap.md#21-evolución-de-pulso-posterior-al-mvp).
No son compromisos, prioridades ni requisitos adicionales del MVP cerrado.
