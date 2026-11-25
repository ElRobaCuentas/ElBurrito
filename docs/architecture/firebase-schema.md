# Firebase Schema — El Burrito

## 1. Visión General

Firebase Realtime Database es el bus de datos compartido del dominio. No hay
backend intermedio ni base SQL. Firebase Auth mantiene las identidades y las
apps pueden conservar estado local; RTDB no es el único almacenamiento del
ecosistema.

- **Proyecto documentado**: `burritounmsm`
- **URL de RTDB documentada**: `https://burritounmsm-default-rtdb.firebaseio.com`
- **SDK**: `@react-native-firebase/database` v23.8.x en User/Driver;
  Firebase JS SDK v12.x en AdminWeb.

Los nodos son independientes. Las relaciones se resuelven por claves
compartidas (DNI, placa, pushId, uid). Este archivo describe el contrato de
datos y permisos; no certifica por sí solo las reglas desplegadas.

Al verificar permisos, distinguir tres niveles de evidencia: el contrato que
usa el código cliente, una captura local de reglas (si existe) y las reglas
efectivamente desplegadas. Una captura local no prueba los permisos actuales
del servidor. Sin evidencia del despliegue, indicar `[NO VERIFICABLE]` para
los permisos efectivos, sin confundirlos con el contrato documentado.

## 2. Convenciones de Datos

### Timestamps, fechas y horarios legacy

| Uso | Representación |
|-----|----------------|
| Tracking, creación de registros, `ultimaConexion`, feedback | Unix epoch en milisegundos (entero) |
| `fecha` de asignación | String `YYYY-MM-DD`, día calendario `America/Lima` |
| `turnos[].inicio` / `fin` | Legacy: entero en minutos desde medianoche (0–1439); no se escribe en altas nuevas |

Los clientes usan `Date.now()` al intentar publicar. `ServerValue.TIMESTAMP`
se usa en perfiles y feedback. El `timestamp` de tracking es el de la
publicación, no necesariamente el instante del fix GPS. No se usan strings
ISO ni fechas localizadas dentro de RTDB.

### Coordenadas y magnitudes

`latitude` y `longitude` son números flotantes sin truncamiento. `speed` se
expresa en **m/s** y `heading` en grados. Los valores ausentes o inválidos se
normalizan en la recepción según las reglas I06 descritas en §3.

### Booleanos de estado

| Campo | Nodos | Significado |
|-------|-------|-------------|
| `activo` | Administración (`choferes`, `buses`, `asignaciones`) | Registro habilitado/vigente. No revoca permisos ni detiene tracking. |
| `isActive` | Tracking (`ubicacion_buses`) | Último estado publicado por PILOTO. `true` no certifica que el bus siga transmitiendo. |

### Claves primarias

| Nodo | Clave | Ejemplo |
|------|-------|---------|
| `/ubicacion_buses/{placa}` | Placa | `ABC-123` |
| `/choferes/{dni}` | DNI | `12345678` |
| `/choferes_uids/{uid}` | Auth UID | `1u7VkXlh0ZaqE2ysbf024i2QXPo1` |
| `/pilotos/{uid}` | Auth UID de la cuenta técnica | `tEcN1c0A7xQ2` |
| `/buses/{placa}` | Placa | `ABC-123` |
| `/asignaciones/{pushId}` | Push ID | `-Nx9aBcDeFgHiJkLmNoP` |
| `/directorioPiloto/{busId}/{fechaLima}/{asignacionId}` | Placa, fecha y push ID | `ABC-123/2026-11-24/-Nx9aBc...` |
| `/usuarios/{uid}` | Auth UID | `abc123def456uid` |
| `/comentarios/{pushId}` | Push ID | `-Ny8GhIjKlMnOpQrStUv` |
| `/administradores/{auth.uid}` | Auth UID | `jDhveoruZpgX5ZksfrWd5qcrDcp1` |

El nodo legacy `/ubicacion_burrito` dejó de usarse en T3.1 y fue eliminado de
las reglas el 23/08/2026. El dato residual en RTDB no es verificable desde el
cliente; su borrado en Consola quedó pendiente.

## 3. Nodos de Tracking

### `/ubicacion_buses/{placa}`

Nodo único de tracking multi-bus. PILOTO escribe el estado; CENTRAL crea
un marcador al dar de alta un bus; El Burrito escucha la colección completa y
mantiene un `Record<string, BurritoLocation>` indexado por placa.

```json
{
  "ubicacion_buses": {
    "ABC-123": {
      "latitude": -12.056,
      "longitude": -77.084,
      "heading": 180,
      "speed": 4.2,
      "timestamp": 1718000000000,
      "isActive": true
    }
  }
}
```

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `latitude` | number | Latitud GPS, rango válido −90 a 90 |
| `longitude` | number | Longitud GPS, rango válido −180 a 180 |
| `heading` | number | Rumbo en grados; la recepción usa `0` si falta |
| `speed` | number | Velocidad en m/s; la recepción usa `0` si falta |
| `timestamp` | number | Unix ms del intento de publicación (GPS o heartbeat) |
| `isActive` | boolean | Último estado publicado; `false` indica detención explícita |

**Publicación y ciclo de vida.** `updateBusLocation()` actualiza coordenadas,
rumbo, velocidad, `timestamp` e `isActive: true`. El GPS publica cada ~3 s y
un heartbeat cada 8 s reutiliza la última ubicación conocida si el GPS no
emitió. `stopBusService()` escribe únicamente `isActive: false`: no borra
coordenadas ni renueva `timestamp`. Al crear un bus, CENTRAL escribe
`{ "isActive": false }` como marcador de existencia.

**Autorización de escritura (modelo aprobado; candidata T03).** Las reglas de
producción conservan la concesión legada: cualquier conductor indexado en
`/choferes_uids` puede escribir cualquier placa (ADR-023). La candidata T03
reemplaza esa concesión en el padre por una escritura evaluada por placa:

- `publicacionPiloto/modo === 'legado'`: exige que el bus no tenga
  `publicacionPiloto/uid`, que el UID esté en `/choferes_uids` y que no exista
  en `/pilotos`.
- `publicacionPiloto/modo === 'tecnico'`: exige
  `publicacionPiloto/uid === auth.uid` y
  `/pilotos/{auth.uid}/busId === $busId`.
- El administrador conserva la escritura del padre y la lectura sigue pública.

El payload no cambia: `updateBusLocation()` y `stopBusService()` escriben las
mismas claves, y las reglas no validan su contenido. El modelo aprobado y su
estado se detallan en ADR-032.

No existe `onDisconnect`. Una terminación anómala puede dejar `isActive: true`.
El Burrito además oculta el bus cuando el `timestamp` alcanza el umbral de
frescura (30 s en la implementación actual). Ninguna de estas señales demuestra
que el proceso de tracking siga vivo.

**Recepción I06 (cliente, no reglas RTDB).** El Burrito valida el snapshot
completo antes de actualizar el store:

- Rechaza tipos incorrectos, coordenadas fuera de rango, `timestamp` no
  entero o `<= 0` y timestamps futuros más allá de `receivedAt + 300 000 ms`.
  El límite exacto es aceptado.
- Acepta campos ausentes/null. I06-A normaliza latitud/longitud a `0` y
  `timestamp` a `Date.now()`; es una limitación aceptada desde el 30/10.
  `heading` y `speed` no se validan y usan `0` por defecto.
- Si `isActive: false`, no exige coordenadas válidas. MapService asigna
  `coordinatesValid: false` como metadato local; el store consume ese metadato
  y, si había una posición previa, conserva las coordenadas anteriores.
- El filtro temporal acepta una transición activo→inactivo con el mismo
  `timestamp`; fuera de ese caso rechaza timestamps anteriores o iguales.
  Un dato rechazado no renueva la posición ni la caducidad previa.
- I06-B no sincroniza relojes ni corrige adelantos dentro del margen
  (ADR-030). El commit `011a4b6` está integrado en `User/main` y sincronizado
  con `origin/main`. La validación del APK actualizado no está acreditada;
  esta referencia solo acredita la integración Git, no pruebas físicas.

## 4. Nodos de Administración

CENTRAL administra los nodos administrativos. PILOTO lee su perfil legado;
la lectura de su vínculo y de una fecha del directorio pertenece al modelo
técnico pendiente. En ese modelo, `/pilotos` y `publicacionPiloto` se
aprovisionan manualmente. CENTRAL implementa la proyección T04 de
`/asignaciones`, validada localmente y no desplegada. Las reglas y los datos de
producción permanecen intactos; las reglas y sus límites se detallan en §9.

### `/choferes/{dni}`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `nombre` | string | Nombre del conductor |
| `apellidos` | string | Apellidos |
| `activo` | boolean | Registro habilitado; no bloquea tracking ni permisos |
| `uid` | string | UID de Auth; puede faltar en registros anteriores al 23/08/2026 |
| `creadoEn` | number | Unix ms de creación |
| `creadoPor` | string | UID del admin creador |

`createChofer()` crea la cuenta Auth `${dni}@conductor.com` (contraseña = DNI)
con una app temporal e `inMemoryPersistence`; después envía el perfil, el
índice uid→DNI y los días afectados del directorio en un `update()` raíz.
Auth y RTDB no forman una transacción: si falla la escritura RTDB después de
crear la cuenta, puede quedar una cuenta Auth huérfana.

Lectura: CENTRAL escucha la colección; el conductor indexado puede leer solo
su propio `/choferes/{dni}`. No existe `deleteChofer`; desactivar solo cambia
`activo`.

### `/choferes_uids/{uid}`

Índice inverso `{ "<authUid>": "<dni>" }`, por ejemplo
`"1u7VkXlh0ZaqE2ysbf024i2QXPo1": "12345678"`. Permite a las reglas verificar
que un UID es conductor sin exponer el catálogo.
`.read: false`; solo las reglas lo consultan internamente. Se escribió por
backfill para conductores preexistentes y lo escribe `createChofer()`.

**La existencia en el índice significa “conductor registrado”, no “conductor
activo”.** `toggleChoferStatus()` no elimina el índice; por tanto desactivar a
un conductor no le revoca la autorización de escritura en tracking.

### `/buses/{placa}`

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `activo` | boolean | Bus habilitado; no borra tracking ni asignaciones |
| `creadoEn` | number | Unix ms de creación |
| `creadoPor` | string | UID del admin creador |
| `publicacionPiloto` | object | Modo de publicación de PILOTO; aprobado, aún no escrito por CENTRAL |

La placa se normaliza a mayúsculas. `createBus()` escribe el bus, el marcador
`/ubicacion_buses/{placa}` con `isActive: false` y los días afectados en un
único `update()` raíz. `deleteBus()` envía ambos borrados y las proyecciones
afectadas en otro multipath. La pantalla comprueba asignaciones activas de hoy
o futuras y el escritor repite la guarda antes de eliminar; no es una regla
de unicidad ni una transacción sobre la lectura previa.

### `/buses/{placa}/publicacionPiloto`

Modo de publicación del bus (ADR-032). Aprobado; CENTRAL todavía no lo escribe
y el APK nuevo no lo consume. Se aprovisiona manualmente.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `modo` | string | `legado` o `tecnico`; obligatorio y explícito |
| `uid` | string | UID titular; admitido en `tecnico`, prohibido en `legado` |

La candidata T03 valida `hasChildren(['modo'])` y que el modo sea uno de los dos
valores. `legado` no admite `uid`. `tecnico` admite `uid` como string no vacío;
sin `uid` sirve para revocar la titularidad, pero no autoriza publicación. Se
rechazan campos adicionales. No hay valor por defecto: un bus sin
`publicacionPiloto` no habilita ninguna escritura de tracking.

### `/pilotos/{uid}`

Vínculo entre una cuenta técnica de Firebase Auth y su bus (ADR-032). Aprobado;
el cliente, el PIN y el aprovisionamiento automático no están implementados.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `busId` | string | Placa del bus titular; único campo del contrato |

`.read` solo se concede al propio UID cuando `busId` es string no vacío y el bus
publica `modo: "tecnico"` con ese mismo UID. No existe `.write` de cliente: el
vínculo se aprovisiona manualmente desde Consola. No contiene PIN, horarios,
estado ni `_revision`. La unicidad «un UID titular por bus» se materializa en
`publicacionPiloto/uid`; las reglas no impiden que dos vínculos apunten a la
misma placa, pero solo el UID publicado puede publicar y leer el directorio de
ese bus. Si un UID técnico quedara indexado por error en `/choferes_uids`, su
presencia en `/pilotos` lo excluye de las ramas legadas.

### `/asignaciones/{pushId}`

Relación diaria conductor↔bus. CENTRAL escucha la colección y filtra por
fecha; crea y cancela. PILOTO solo lee. La lectura del conductor está limitada
a su propio `choferId` mediante consulta indexada. El alta exige una sesión
activa en el servicio. La autorización real de escritura la impone la regla
admin.

```json
{
  "asignaciones": {
    "-Nx9aBcDeFgHiJkLmNoP": {
      "choferId": "12345678",
      "busId": "ABC-123",
      "fecha": "2025-06-09",
      "activo": true,
      "createdAt": 1776948195000,
      "createdBy": "jDhveoruZpgX5ZksfrWd5qcrDcp1"
    }
  }
}
```

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `choferId` | string | DNI; coincide con `/choferes` |
| `busId` | string | Placa; coincide con `/buses` |
| `fecha` | string | `YYYY-MM-DD` en `America/Lima`; alta solo hoy o futuro |
| `activo` | boolean | Asignación vigente; cancelar solo lo pone en `false` |
| `turnos` | array | Legacy opcional; intervalos `{ inicio, fin }` en minutos. No se escribe en altas nuevas |
| `horaInicio` | number | Legacy opcional; espejo histórico de `turnos[0].inicio` |
| `horaFin` | number | Legacy opcional; espejo histórico de `turnos[0].fin` |
| `createdAt` | number | Unix ms de creación; se muestra en la UI |
| `createdBy` | string | UID del admin creador (coincide con `/administradores`); auditoría, no autorización |

**Horarios (legacy).** Las altas nuevas no incluyen horarios: la asignación se
define por fecha, conductor y bus (ADR-031). Los registros históricos pueden
conservar `turnos`, `horaInicio` y `horaFin`; se dejan intactos, sin migración,
y CENTRAL ya no los valida, edita ni muestra. Los horarios son informativos y
no inician ni detienen el tracking.

**Exclusividad.** `createAsignacion()` lee la colección y rechaza si el mismo
conductor ya tiene una asignación activa para la fecha. Es una validación
previa del servicio, **no una garantía atómica ni una restricción de las
reglas**: dos altas concurrentes podrían duplicar. No valida que el bus esté
libre; varios conductores pueden compartir bus. `hasActiveOrFutureBusAssignment`
protege el borrado desde la pantalla y el escritor comprueba nuevamente antes
de borrar.

**Compatibilidad.** Los registros históricos pueden carecer de `turnos` o
incluirlo como lista u objeto; algunos solo tienen `horaInicio`/`horaFin`. No
hay migración ni normalización en CENTRAL, y PILOTO no consume esos campos.
Pueden faltar `createdAt`/`createdBy`; la UI muestra `createdAt`
condicionalmente y hoy no renderiza `createdBy`.

**Proyección diaria (T04).** `/asignaciones` sigue siendo la fuente de verdad;
el directorio es derivado y no una segunda fuente. CENTRAL envía el cambio de
origen y los días afectados en un único `update()` raíz. RTDB guarda todas o
ninguna de las rutas enviadas, pero no protege la lectura previa. La cola
serializa operaciones de una instancia; la condición de un único escritor
administrativo entre sesiones es operativa, no una garantía de reglas. No hay
`_revision` ni recálculo en servidor. Implementación validada localmente y no
desplegada; PILOTO aún no consume el directorio.

**I08.** PILOTO valida al montar y al pulsar INICIAR con
`orderByChild('choferId').equalTo(dni)` y la fecha Lima del momento. Una
respuesta ausente, cancelada, duplicada, de otro conductor o inválida bloquea
el inicio. Si la consulta falla y `.info/connected` indica desconexión, puede
continuar con un respaldo **en memoria** del mismo conductor/día; no persiste
ni cubre cambios administrativos offline (ADR-028). `.info/connected` es una
ruta especial del SDK, no un nodo de datos ni una confirmación de escritura.

### `/directorioPiloto/{busId}/{fechaLima}/{asignacionId}`

Proyección diaria mínima para PILOTO (ADR-032). CENTRAL genera y mantiene la
proyección en T04, validada localmente; PILOTO aún no la consume y T04 no se
ha desplegado.

```json
{
  "directorioPiloto": {
    "ABC-123": {
      "2026-11-24": {
        "-Nx9aBcDeFgHiJkLmNoP": { "nombreVisible": "Ana Ficticia" }
      }
    }
  }
}
```

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `nombreVisible` | string | Único campo de la fila; no vacío |

- `fechaLima` es `YYYY-MM-DD` en `America/Lima` y la clave de fila coincide con
  el push ID de `/asignaciones`.
- No se admiten DNI, UID, horarios, `activo`, `desde`, `hasta` ni `_revision`.
- Un día sin asignaciones elegibles se representa por ausencia del nodo de
  fecha; no por un objeto vacío. Una lectura autorizada con
  `snapshot.exists() === false` significa «sin conductores»; un error de
  permisos o conexión no es un día vacío.
- El administrador lee y escribe el nodo. La cuenta técnica solo lee una fecha
  concreta de su propio bus; no puede listar el directorio, leer otro bus ni
  usar una fecha con formato inválido.
- La fuente de verdad sigue siendo `/asignaciones`. Si la proyección diverge,
  prevalece la asignación y la proyección debe repararse desde ella.

En T04 son elegibles las asignaciones activas con fecha válida de hoy o futura
en `America/Lima`, conductor existente y activo con nombre y apellidos no
vacíos, y bus existente, independientemente del estado de este. Si hay más de
una asignación activa del mismo conductor y fecha, se excluyen todas, incluso si
una tiene bus o perfil inválido. La reconstrucción local `npm run rebuild:t04`
recalcula el alcance, elimina días obsoletos, conserva la proyección histórica
y reporta incidencias; repetirla sin cambios no escribe días adicionales. El
[procedimiento reproducible](../../AdminWeb/README.md#entorno-local-del-directorio-t04)
usa exclusivamente emuladores.

### `/administradores/{auth.uid}`

Fuente de verdad de autorización administrativa. La existencia de la clave
define el rol; **no se lee ningún campo `rol`**. `createAdmin()` crea la cuenta
Auth `${dni}@admin.com` con el mismo mecanismo de app temporal y luego el
nodo. El primer administrador se crea manualmente en Consola (bootstrap).
`deleteAdmin()` borra solo el nodo RTDB; la cuenta Auth se elimina manualmente.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `dni` | string | DNI del administrador |
| `nombres` | string | Nombres del administrador |
| `apellidos` | string | Apellidos del administrador |
| `correo` | string | Email de Auth (`${dni}@admin.com`) |
| `creadoEn` | number | Unix ms de creación |
| `creadoPor` | string \| null | UID del admin creador; `null` en bootstrap por Consola |

Se aceptan formatos legacy para el valor del nodo: `true` o un objeto con
`nombre`/`dni`. `creadoPor` puede ser `null` en el bootstrap por Consola. La
autorización solo comprueba existencia. Un administrador existente puede crear
otros; no hay validación de campos hijos en las reglas.

## 5. Perfiles de Estudiantes

### `/usuarios/{uid}`

Perfil de la app estudiantil, separado de la identidad de Firebase Auth. Se
crea durante el registro o al completar el perfil tras Google Sign-In.
`SignUpScreen` y `AvatarPickerScreen` escriben el perfil; `SignInScreen` y
`SignUpScreen` actualizan `ultimaConexion`. La lectura es puntual desde esas
pantallas.

| Campo | Tipo | Descripción |
|-------|------|-------------|
| `nombre` | string | Nombre del estudiante |
| `avatar` | string | Facultad: `ingeniero`, `salud`, `economista`, `humanidades` |
| `email` | string | Email de Auth |
| `rol` | string | Siempre `estudiante`; valor `admin` deprecado |
| `ultimaConexion` | number | `ServerValue.TIMESTAMP` del último login |

`ultimaConexion` es la marca del último inicio de sesión, no presencia
continua. El cambio de avatar desde el drawer es una preferencia local del
store; no implica una escritura RTDB. El campo `rol` fue deprecado como
autorización porque el dueño puede escribir su propio nodo.

## 6. Nodos de Feedback

### `/comentarios/{pushId}`

`MapService.sendFeedback()` crea un hijo nuevo; ninguna pantalla lo lee. El
servicio exige que `uid` coincida con `auth.uid`. Campos: `username`, `avatar`,
`rating`, `mensaje`, `uid`, `email` y `timestamp` (`ServerValue.TIMESTAMP`).

**Contrato I04.** La colección no admite escritura directa; solo creación de
un hijo inexistente con `uid` string igual a `auth.uid` y `rating` numérico
entero entre 1 y 5. No se puede actualizar ni borrar, tampoco desde admin.
`username`, `avatar`, `mensaje` y `email`, si existen, deben ser strings;
`timestamp`, si existe, debe ser numérico positivo. No se impone lista
cerrada de campos, límites de longitud, moderación ni rate limiting. La
lectura permanece denegada.

## 7. Consistencia, Compatibilidad y Límites

### Funcionalidades no implementadas

- `/recorridos` no tiene productores ni consumidores en el código inspeccionado.
  Depende de geofencing/control de turnos; no debe tratarse como nodo activo.
- I09 (restringir tracking al bus asignado) está postergada en `../planning/roadmap.md` §3.
- `/ubicacion_burrito` es legacy: fuera de reglas y pendiente de limpieza en
  Consola. No se usa para tracking.
- El cliente técnico de PILOTO (ADR-032) está pendiente: aún no tiene
  autenticación técnica, PIN local ni lectura del vínculo o del directorio.
  CENTRAL implementa la generación del directorio T04, validada localmente; las
  reglas candidatas de FirebaseLab y T04 no están desplegadas.

### Compatibilidad

| Caso | Tratamiento actual |
|------|--------------------|
| Conductor anterior sin `uid` | Requiere backfill manual del índice para publicar tracking |
| Administrador legacy (`true` u objeto) | Válido para autorización por existencia |
| Asignación sin `turnos` | Forma esperada en las altas nuevas; no requiere migración |
| `turnos` como objeto legacy | Se conserva sin normalizar; CENTRAL y PILOTO no lo consumen |
| Asignación sin `createdAt`/`createdBy` | La UI tolera su ausencia; no hay migración masiva |
| Perfil local persistido | Puede sobrevivir offline; no sustituye la fuente RTDB |
| Bus sin `publicacionPiloto` | La candidata T03 rechaza toda escritura de tracking; el modo debe ser explícito |
| Bus con APK legado | Requiere `publicacionPiloto: { "modo": "legado" }`; cualquier conductor indexado puede publicar en esa placa |
| Cuenta técnica en `/pilotos` | Queda excluida de las ramas legadas de `/asignaciones` y `/choferes`; solo lee su vínculo y fechas de su bus |
| Día sin asignaciones | Nodo de fecha ausente; una lectura autorizada con `exists() === false` significa «sin conductores» |
| Directorio desactualizado | Prevalece `/asignaciones`; la proyección debe repararse desde ella |

### Operaciones parciales y concurrencia

- Alta de conductor: Auth y después un multipath RTDB con perfil, índice y
  directorio afectado. Si falla RTDB después de Auth puede quedar una cuenta
  huérfana.
- Alta de admin: Auth → nodo RTDB. Si falla el nodo, la cuenta Auth queda
  huérfana y debe limpiarse en Consola.
- Alta y borrado de bus: bus, marcador de tracking y proyección afectada se
  escriben juntos en RTDB; la lectura previa no es una transacción.
- `deleteAdmin()` no borra la cuenta Auth. `toggleChoferStatus()` y
  `toggleBusStatus()` solo cambian `activo`; no cancelan asignaciones,
  no borran índices y no detienen GPS.
- La exclusividad conductor/fecha se comprueba antes de escribir. No hay
  transacción ni índice único; las reglas no validan campos hijos de
  `/asignaciones`. La concurrencia puede producir duplicados.
- `createdBy` es auditoría, no seguridad: un cliente con permiso podría
  escribir un UID ajeno si las reglas lo admitieran.
- Proyección diaria: la operación administrativa lee y luego escribe. El
  `update()` multirruta es atómico para las rutas enviadas, pero no protege la
  lectura previa ni serializa a dos administradores. No hay recálculo en
  servidor ni `_revision`; la condición de escritor administrativo único es
  operativa (ADR-032).
- Revocación de dispositivo (candidata T03): retirar `publicacionPiloto/uid` y
  deshabilitar la cuenta Auth son dos pasos manuales. RTDB corta el acceso con
  el token anterior, pero el PIN local no se revoca remotamente.

### Persistencia y estado offline

- PILOTO mantiene la persistencia de disco desactivada (ADR-003). Las
  escrituras se entregan al SDK y pueden quedar pendientes en memoria; no se
  encola un reintento propio. El `timestamp` se toma al intentar publicar y
  el heartbeat puede reutilizar coordenadas anteriores.
- El Burrito mantiene el tracking en memoria y persiste el perfil local con
  Zustand. Ese perfil no refleja cambios remotos.
- El respaldo de asignación de PILOTO es en memoria, por conductor/día, y
  no cubre cambios administrativos hechos durante la desconexión (ADR-028).

## 8. Índices Requeridos

| Path | Campo índice | Consulta |
|------|--------------|----------|
| `/asignaciones` | `choferId` | PILOTO: `orderByChild('choferId').equalTo(dni)` |

```json
{
  "rules": {
    "asignaciones": {
      ".indexOn": "choferId"
    }
  }
}
```

Un índice ausente no impide por sí solo una consulta de cliente, pero degrada
el rendimiento y produce advertencia del SDK. La denegación por permisos se
debe a la regla basada en consulta, no al índice: el conductor solo puede
leer si `orderByChild` y `equalTo` coinciden con su DNI indexado. La candidata
local declara `.indexOn: ["choferId"]`; su publicación no está certificada por
esta auditoría.

## 9. Reglas de Seguridad y Mínimo Privilegio

### Niveles de evidencia

| Nivel | Fuente | Alcance |
|-------|--------|---------|
| **a. Contrato de datos** | Código de las tres apps | Rutas, campos, operaciones y validaciones de cliente |
| **b. Candidata local** | `../../FirebaseLab/rules/i03-i04-t03-piloto.rules.json` | Reglas de laboratorio; no es un espejo versionado de producción |
| **c. Permisos efectivos** | Firebase Console | Fuente autoritativa; no inspeccionada en esta auditoría |

La candidata vigente T03 (I03 + I04 + PILOTO técnico) tiene SHA-256
`5026E145273162185B8A3512503C572AA3C7523644C614AC00F5F759E538A1DA`.
La candidata histórica I03 + I04 sigue en
`../../FirebaseLab/rules/i03-i04.rules.json` con SHA-256
`0BFAC5C2D900F6900B3E975D6CEFA7A34DBC38DCF6929A4D5C4FD2BA283359C2`
y ya no es la política de la regresión.
FirebaseLab forma parte del monorepo; su laboratorio es independiente de las
apps y no se ejecuta en producción. `../../FirebaseLab/firebase.json`
apunta inicialmente a `database.rules.json`; la candidata completa es un
archivo separado que debe seleccionarse explícitamente en las pruebas. Por tanto, **no se puede afirmar que esa candidata sea la
política activa**.

Corte histórico I03/I04 (03/11/2026): el usuario informó la publicación y
validó operaciones reales; se habían aprobado 72/72 pruebas de reglas y la
integración B2 en emuladores. Es evidencia histórica, no una lectura live de
Firebase en esta fase. No hay volcado versionado de las reglas desplegadas.

La candidata T03 aprobó 86/86 pruebas en emuladores: 13 casos T03, 8 de
integración Auth + RTDB, 6 de control, 18 de conductores, 23 de asignaciones y
18 de comentarios. Cubre convivencia de modos por placa, aislamiento entre
buses, segundo UID, vínculo discordante, revocación con sesión activa,
atomicidad multirruta, día ausente y permisos residuales. Esta validación
acredita el contrato de reglas en FirebaseLab, no el despliegue ni el cliente.
Las reglas de producción permanecen intactas.

### Autorización administrativa

Predicado central:

```
root.child('administradores').child(auth.uid).exists()
```

La existencia de la clave concede acceso. El modelo anterior por
`/usuarios/{uid}/rol` fue descartado porque el dueño podía autoasignarse
`admin`. El primer administrador se crea en Consola; después, un admin
existente puede crear otros desde AdminWeb.

### Autorización de conductores

Predicado legado de tracking (reglas de producción y modo `legado` de T03):

```
root.child('choferes_uids').child(auth.uid).exists()
```

La regla de escritura de `/ubicacion_buses` admite conductores indexados o
administradores. `choferes_uids` solo lo escribe un admin, así que un usuario
no puede autoindexarse. T04 escribe el índice junto al perfil en RTDB después
de crear la cuenta Auth. La existencia en el índice no comprueba
que el conductor esté activo, que sea titular del bus ni que tenga una
asignación vigente.

Predicado técnico (candidata T03):

```
root.child('buses').child($busId).child('publicacionPiloto/modo').val() === 'tecnico'
&& root.child('buses').child($busId).child('publicacionPiloto/uid').val() === auth.uid
&& root.child('pilotos').child(auth.uid).child('busId').val() === $busId
```

La rama legada de T03 exige `modo === 'legado'`, ausencia de `uid` en el bus,
presencia en `/choferes_uids` y ausencia en `/pilotos`. La autenticación
técnica y el PIN son estado de cliente aprobado, aún no implementado (ADR-032);
las reglas solo reconocen el UID titular.

### Permisos por nodo

| Nodo | `.read` | `.write` | Notas |
|------|---------|----------|-------|
| `/usuarios/{uid}` | Solo dueño | Solo dueño | Perfil personal |
| `/comentarios` | Denegada | Colección denegada; creación de hijo propio con rating 1–5 | I04; sin editar ni borrar |
| `/administradores` | Admin existente | Admin existente | Primer admin por Consola; `PERMISSION_DENIED` se trata como sin rol |
| `/asignaciones` | Admin; conductor legado solo con consulta `choferId` propia | Solo admin | Sin listado general; excluye UID en `/pilotos`; `.indexOn: choferId` |
| `/ubicacion_buses` | `true` | Admin; conductor legado por placa o cuenta técnica titular | Lectura pública; escritura ligada a `publicacionPiloto` en la candidata T03 |
| `/choferes` | Colección solo admin; conductor indexado solo su DNI | Solo admin | El índice se consulta internamente; excluye UID en `/pilotos` |
| `/choferes_uids` | `false` | Solo admin | Índice uid→DNI; sin lectura de cliente |
| `/buses` | Solo admin | Solo admin | Gestión exclusiva de administradores |
| `/buses/{busId}/publicacionPiloto` | Admin | Admin | Modo explícito; no escrito por CENTRAL todavía |
| `/pilotos/{uid}` | Solo el UID titular con vínculo y bus técnico válidos | Sin `.write` de cliente | Aprovisionamiento manual; contrato `{ busId }` |
| `/directorioPiloto` | Admin; cuenta técnica solo una fecha de su bus | Admin | Proyección de `/asignaciones`; fila `{ nombreVisible }` |

La fila de escritura de `/ubicacion_buses` describe la candidata T03. Las reglas
de producción conservan la concesión legada en el padre, sin modo ni placa.

### Límites verificados

1. **Tracking no ligado a asignación.** En el modelo legado, cualquier
   conductor indexado o admin puede escribir cualquier placa. En T03 la
   escritura se acota por placa y modo, pero no se comprueba que el conductor
   tenga una asignación vigente. Restringirlo a la asignación del día es I09,
   postergada; no se agrega como tarea nueva.
2. **Lectura pública de ubicaciones.** Cualquiera con la URL puede leer
   `/ubicacion_buses`.
3. **Feedback abierto.** No hay rate limiting, moderación, límite de longitud
   ni lista cerrada de campos.
4. **Desactivación sin cascada.** `activo: false` no cancela asignaciones, no
   detiene tracking, no borra `/choferes_uids` y no revoca permisos. Revocar un
   dispositivo requiere retirar `publicacionPiloto/uid` y deshabilitar la cuenta
   Auth por separado.
5. **Asignaciones no atómicas en la operación actual.** La exclusividad se
   valida antes de escribir; no hay transacción ni restricción de unicidad en
   reglas. La proyección T04 usa multipath atómico para las rutas enviadas, pero
   tampoco protege la lectura previa.
6. **Administración parcial.** `deleteAdmin()` deja la cuenta Auth; crear un
   admin o conductor puede dejar cuentas huérfanas si falla una escritura
   posterior.
7. **Auditoría limitada.** `createdBy` no es seguridad y la pantalla actual no
   lo muestra.
8. **Reglas locales no certificadas.** La candidata de FirebaseLab no prueba
   el estado desplegado; cambios remotos requieren nueva comprobación en
   Console. Las reglas de producción permanecen intactas.
9. **PIN local no verificable en servidor.** El PIN de cuatro dígitos es un
   control de acceso al dispositivo, separado de Firebase Auth. No se transmite
  ni se valida en RTDB; un clon de credenciales del dispositivo no es
   detectable por este modelo.
10. **Aprovisionamiento y revocación manuales.** No hay pantalla administrativa
    para cuentas técnicas ni auditoría automática de instalaciones.
11. **Directorio derivado sin recálculo en servidor.** `/asignaciones` es la
    fuente de verdad; `/directorioPiloto` puede quedar desactualizado si falla
    la operación administrativa. La reconstrucción es responsabilidad de la
    operación; T04 incluye una reconstrucción local idempotente.
12. **Concurrencia de la proyección.** La atomicidad multirruta no serializa a
    dos administradores. El escritor administrativo único es una condición
    operativa, no una garantía de reglas.
13. **Prerrequisito de migración.** Antes de desplegar T03, cada bus
    preexistente que siga usando el APK anterior necesita
    `publicacionPiloto: { "modo": "legado" }`; sin modo explícito, la escritura
    se rechaza.
14. **Cliente pendiente.** La autenticación técnica, el PIN, el consumo del
    directorio y la nueva interfaz de PILOTO no están implementados. CENTRAL
    genera el directorio en T04 local; las reglas candidatas no están desplegadas.

### Antecedente S2

La captura local retirada documentó diferencias en `/choferes`, el nodo legacy
y `/administradores`. I03/I04, ADR-023 y ADR-025 resolvieron o alinearon esos
puntos. No se conserva como contrato vigente; sirve solo como antecedente.

## 10. Referencias Cruzadas

| Documento | Relación |
|-----------|----------|
| `overview.md` | Propósito, flujo de datos, ciclo de tracking y topología |
| `../diagnostics/troubleshooting.md` | Incidentes de persistencia, paths y tracking |
| `../adr/README.md` | ADR-003, ADR-019, ADR-023 a ADR-028, ADR-030 y ADR-032 |
| `../../AdminWeb/README.md` | Panel, auth admin y convenciones de correo |
| `../../Driver/README.md` | Setup, permisos Android y tracking |
| `../../User/README.md` | Setup, entorno y lectura de tracking |
| `../planning/roadmap.md` | Fases y tareas post-MVP; I09 es una referencia, no un requisito actual |
| `../diagnostics/resolved-bugs/` | Historial de bugs de RTDB y tracking |
| `../../FirebaseLab/rules/i03-i04-t03-piloto.rules.json` | Candidata local vigente; no certifica producción |

Firebase Console es la fuente autoritativa de las reglas efectivas. No existe
un volcado versionado de producción en este repositorio. Un cambio de path o
de contrato debe sincronizar `overview.md` y los READMEs/AGENTS de las
apps afectadas.
