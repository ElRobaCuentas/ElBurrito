# Firebase Schema — El Burrito

## 1. Visión General

El contrato vigente corresponde a las [reglas R11](../../FirebaseLab/rules/i03-i04-t03-r01-r03-r11-piloto.rules.json) y a su [extensión de detención remota](../../FirebaseLab/rules/i03-i04-t03-r01-r03-r11-piloto-remote-stop.rules.json), publicadas en producción según confirmación del responsable. La extensión agrega únicamente `/pilotoStop` (§4). Los perfiles de conductores, la programación mensual y la autorización técnica son datos distintos. Las reglas y fixtures anteriores se conservan como evidencia en [FirebaseLab](../../FirebaseLab/README.md).

## 2. Convenciones de Datos

- Los timestamps son Unix en milisegundos; los meses se expresan como `YYYY-MM` en `America/Lima` para la selección del mes operativo.
- Los perfiles de conductor se identifican por DNI de ocho dígitos, los buses por placa y las identidades de Auth por UID. No se debe deducir autorización de un DNI, correo ni nombre visible.
- `activo` en el catálogo y `isActive` en la ubicación son independientes. El primero no ordena iniciar o detener un recorrido.

## 3. Nodos de Tracking

### `/ubicacion_buses/{placa}`

| Campo | Tipo | Origen |
|---|---|---|
| `latitude`, `longitude` | number | Coordenadas GPS en grados decimales |
| `heading` | number | Rumbo en grados; `0` cuando el SDK no entrega valor |
| `speed` | number | Velocidad del SDK en m/s; `0` cuando no está disponible |
| `timestamp` | number | `Date.now()` al intentar publicar, no hora del fix ni del servidor |
| `isActive` | boolean | `true` en una publicación de PILOTO, `false` al detener o inicializar un bus |

PILOTO hace `update()` por placa. DETENER solo actualiza `isActive`; no renueva el timestamp ni borra coordenadas. El heartbeat puede republicar la última posición. El Burrito escucha la raíz y acepta una detención con timestamp igual; PULSO consulta esa misma raíz por HTTP. Ambos conservan su contrato previo de ubicación. Para el ciclo, ver [tracking](tracking.md); para caducidad de El Burrito, [flujos §5.3](flows.md#53-estado-visual-multi-bus-y-caducidad).

## 4. Nodos de Administración

| Nodo | Contenido y uso |
|---|---|
| `/choferes/{dni}` | `nombre`, `apellidos`, `activo`, `creadoEn`, `creadoPor`. Perfil administrativo; el alta no crea cuenta de Authentication ni vincula UID de conductor. Desactivar conserva el perfil. |
| `/buses/{placa}` | `activo`, `creadoEn`, `creadoPor`. El alta del bus y su ubicación inicial `isActive:false` se guardan juntas; la eliminación quita ambos nodos. |
| `/busOperativo` | String con la placa de un bus registrado. CENTRAL lo cambia explícitamente; PILOTO lo valida al iniciar y fija la placa para ese recorrido. No se deriva de `busPrevistoId`. |
| `/pilotos/{uid}` | Booleano `true` para el UID de la cuenta técnica habilitada. Se administra en Consola; los clientes no leen ni escriben el nodo. No contiene placa ni identidad de un conductor. |
| `/programacionMensual/{mes}` | `busPrevistoId` y, si hay selección, `conductores: { [dni]: true }`. Configuración administrativa; no concede permisos ni autoriza el GPS. |
| `/directorioMensualPiloto/{mes}/{idOpaco}` | Solo `nombreVisible`. Proyección de la programación, sin DNI, UID ni correos. Si la selección queda vacía se elimina el directorio del mes. |

El guardado mensual escribe la programación y su proyección en un solo `update()` raíz. Ver [flujo administrativo](flows.md#56-flujo-administrativo) para elegibilidad y límites de concurrencia.

### `/pilotoStop/{busId}`

Canal privado de la detención remota. CENTRAL lo lee y emite órdenes; PILOTO lo
usa solo durante un recorrido iniciado. No reemplaza `/ubicacion_buses`:
`isActive:false` sigue siendo la señal de detención para El Burrito y PULSO.

| Campo | Contrato |
|---|---|
| `target` | `{ runId, pilotUid, available }`. PILOTO lo registra al abrir el canal en INICIAR. `available:true` exige un bus registrado y un `runId` nuevo; `available:false` solo retira el `target` propio y exige el mismo `runId`. |
| `request` | `{ commandId, runId, pilotUid, action:'STOP', issuedBy, issuedAt, expiresAt }`. Lo escribe un administrador. Exige bus registrado, `ubicacion_buses/{busId}/isActive:true`, `target.available:true`, identidad coincidente, `/pilotos/{pilotUid}:true` y que el `commandId` no reutilice el último `ack`. No puede reemplazar una solicitud vigente del mismo recorrido. `expiresAt` debe quedar entre 5 s y 120 s en el futuro; `issuedAt`, dentro de los últimos 5 s. |
| `ack` | `{ commandId, runId, status, recordedAt }`. Lo escribe PILOTO y debe coincidir con el `request`; no puede sobrescribir el mismo `commandId`. `status` es `confirmed`, `stop_failed` o `publication_failed`. |
| `issuedBy` | UID del administrador que emitió la orden. Las reglas exigen que exista en `/administradores`. |

Solo los administradores leen el nodo completo. PILOTO puede leer
`request/commandId` para detectar la señal y el `request` completo mientras el
`target` sea propio, esté disponible y la orden conserve al menos 5 s de
vigencia. El detalle del ciclo está en [tracking §8.9](tracking.md#89-detención-remota-desde-central).

### `/administradores/{auth.uid}`

La existencia del nodo autoriza el rol; no se lee `rol` del perfil estudiantil. El primer administrador se habilita en Consola. CENTRAL puede crear otras cuentas administrativas con una app Auth temporal y guardar `dni`, `nombres`, `apellidos`, `correo`, `creadoEn` y `creadoPor`. Eliminar un administrador desde CENTRAL quita su nodo RTDB, no su cuenta Auth. Las reglas comprueban existencia; un valor histórico `true` también es válido para autorizar.

## 5. Perfiles de Estudiantes

### `/usuarios/{uid}`

El Burrito lee y escribe el perfil del UID autenticado. Un `nombre` no vacío
identifica un perfil existente. El alta completa el nodo con una transacción
que conserva los demás campos y no reescribe un perfil ya completo.

| Campo | Contrato del cliente |
|-------|----------------------|
| `nombre` | Nombre de presentación; al completar el perfil se recorta y se exige un mínimo de tres caracteres. |
| `email` | Al leer, si falta o está vacío se usa el correo de Firebase Auth, si está disponible. |
| `rol` | En el alta se conserva el valor existente o se usa `estudiante`; no otorga privilegios. |
| `ultimaConexion` | Se inicializa, si falta, con `ServerValue.TIMESTAMP` y se actualiza al entrar explícitamente. No es presencia continua. |
| `avatar` | Legado para `1.2.1`. Al completar un perfil se conserva `ingeniero`, `economista`, `salud` o `humanidades` si ya existe; en otro caso se usa `ingeniero`. No se usa para la presentación nueva ni se modifica al editar preferencias. |
| `avatarPreferido` | Opcional: ID de retrato o `silueta-masculina` / `silueta-femenina`. `silueta` se admite como valor histórico; se presenta la silueta masculina si el valor es histórico, inválido o ausente. |
| `facultadPreferida` | Opcional: ID del catálogo. `sin-facultad` expresa una retirada explícita; un valor ausente o inválido también se muestra sin facultad. Tres IDs históricos se reconocen al leer, pero no se admiten como nuevas selecciones. No hay fallback al campo antiguo `facultad`. |
| `apodoPreferido` | Opcional: ID, no texto, válido para una facultad seleccionable y la categoría del retrato. En el parche, `null` elimina el campo. Sin ID válido se muestra el apodo fijo de la facultad si hay retrato; sin apodo aplicable, se usa el nombre corto de la facultad o `ESTUDIANTE`. |
| `personalizacionResuelta` | Booleano opcional. Solo `true` resuelve la invitación en RTDB, tanto al guardar como al omitir; `false` y ausencia no la resuelven. |

La edición desde el menú escribe un parche de preferencias en el mismo nodo.
El servicio valida los valores en el cliente; estas validaciones no son reglas
de seguridad. Los PR #6 y #7 no modificaron archivos de reglas; esto no
certifica las reglas desplegadas en producción. Véase [§9](#9-reglas-de-seguridad-y-mínimo-privilegio)
para el alcance documentado de los permisos.

Fuentes: [`studentProfile.ts`](../../User/src/features/auth/services/studentProfile.ts),
[`avatars.ts`](../../User/src/shared/config/avatars.ts) y
[`profilePresentation.ts`](../../User/src/features/auth/services/profilePresentation.ts).
La apariencia del Burrito no forma parte de `/usuarios/{uid}`: se guarda solo
en el dispositivo ([ADR-034](../adr/adr-034.md)).

## 6. Nodos de Feedback

### `/comentarios/{pushId}`

`MapService.sendFeedback()` crea un hijo; ninguna pantalla lo lee. R11 conserva el contrato I04: UID propio, `rating` numérico entero de 1 a 5 y, cuando existen, `username`, `avatar`, `mensaje` y `email` como strings y `timestamp` numérico positivo. No se permite leer, editar ni borrar comentarios desde clientes. No hay una lista cerrada de campos ni moderación o rate limiting en estas reglas.

## 7. Consistencia, Compatibilidad y Límites

- `/asignaciones`, `/choferes_uids`, `/directorioPiloto` y `publicacionPiloto` se retiraron del modelo operativo. Con ellos se retiraron cuentas individuales, permisos legados y el índice por `choferId`. No se retiran perfiles ni la programación/directorio mensual.
- Las escrituras multirruta son atómicas para las rutas enviadas; una lectura previa no es un bloqueo. El guardado mensual se serializa dentro de una instancia de CENTRAL, no entre pestañas o sesiones.
- Un cambio de bus no mueve una ejecución en curso. Las reglas protegen el catálogo operativo, pero no detectan un foreground service vivo ni exigen confirmar la parada para cambiar la selección. Ver [tracking §8](tracking.md#8-ciclo-de-vida-del-tracking).
- R11 autoriza a un UID técnico habilitado a escribir ubicación de **cualquier bus registrado**. Es el cliente el que usa `/busOperativo`; la regla no exige que la placa escrita coincida con ese valor. La operación utiliza una sola cuenta técnica y un teléfono compartido; las reglas no imponen por sí mismas esa cardinalidad.
- `/pilotoStop` es un canal de coordinación, no telemetría: `target.available:true` indica que PILOTO registró un destinatario, no que su proceso siga vivo. Si el proceso muere antes de retirarlo, el valor puede quedar obsoleto. Un `ack` puede llegar después de los 90 s de vigencia; CENTRAL lo aplica si coincide con la orden. Ver [tracking §9.7](tracking.md#97-detención-remota).

## 8. Índices Requeridos

Las rutas operativas de R11 no necesitan el antiguo `.indexOn: ["choferId"]`. Las consultas ahora son por clave o snapshot raíz.

## 9. Reglas de Seguridad y Mínimo Privilegio

| Ruta | Lectura | Escritura desde clientes |
|---|---|---|
| `/ubicacion_buses` | Pública en la raíz (El Burrito y PULSO) | Administradores; PILOTO habilitado solo bajo una placa registrada |
| `/pilotoStop` | Administradores; PILOTO solo su `target`/`request` propios | Administradores emiten `request`; PILOTO registra `target` y `ack` con reglas de identidad, destino y vigencia |
| `/pilotos` | Denegada | Denegada; provisión y retiro del vínculo desde Consola |
| `/busOperativo` | Administradores y cuenta técnica habilitada | Administradores; requiere string y bus existente antes y después de la escritura |
| `/buses`, `/choferes`, `/administradores` | Administradores | Administradores; no se puede borrar el bus operativo |
| `/programacionMensual` | Administradores | Administradores por mes válido |
| `/directorioMensualPiloto` | Administradores; cuenta técnica solo para un mes específico válido | Administradores por mes válido; solo nombres visibles, sin prioridad |
| `/usuarios/{uid}`, `/comentarios` | Perfil propio; comentarios denegados | Perfil propio; solo alta de comentario con las condiciones de §6 |

`readPilotAccess` no consulta `/pilotos`: obtiene un token actualizado, requiere acceso a `/busOperativo` y denegación en `/administradores/{uid}`. Esto distingue la sesión técnica de la administrativa, que también puede leer la placa. La existencia de `/administradores/{uid}` sigue siendo la base de la autorización de CENTRAL y de la API de PULSO.

## 10. Referencias Cruzadas

- [Arquitectura](overview.md), [tracking](tracking.md) y [PULSO](pulso.md).
- [ADR-032 y su evolución](../adr/adr-032.md) para el modelo técnico y los antecedentes diarios.
