# FirebaseLab — control local de permisos

Laboratorio local de permisos del Ecosistema El Burrito. Forma parte del
monorepo; CENTRAL puede conectarse explícitamente a sus emuladores en el modo
local `t04-local`. PILOTO puede usar la variante Android de laboratorio con `-PpilotLab=true`; El Burrito no usa este perfil. Las builds operativas no se conectan a estos emuladores.

**R11 es la referencia operativa**, publicada según el responsable. El laboratorio conserva su copia versionada y las políticas anteriores. Sus runners históricos no consultan producción ni verifican R11. Los escenarios siguientes describen los contratos de sus fixtures; no son procedimientos de migración ni de despliegue.

## Archivos de reglas

| Archivo | Uso |
|---|---|
| `database.rules.json` | Política ficticia de control para las seis pruebas originales. |
| `rules/i03-choferes.rules.json` | Candidata histórica I03 de conductores; se conserva intacta y no se usa en la regresión actual. |
| `rules/i03-choferes-asignaciones.rules.json` | Candidata acumulativa I03: conductores + asignaciones; se conserva intacta. |
| `rules/i03-i04.rules.json` | Candidata acumulativa histórica I03 + I04: conductores, asignaciones y comentarios. Se conserva intacta; solo la usa el escenario interactivo B2. |
| `rules/i03-i04-t03-piloto.rules.json` | Política histórica T03: vínculo por placa y directorio diario. |
| `rules/i03-i04-t03-r01-piloto.rules.json` | Política histórica R01: programación mensual en transición. |
| `rules/i03-i04-t03-r01-r03-piloto.rules.json` | Política histórica R03: autorización del dispositivo independiente de placa, con transición legada. |
| [`rules/i03-i04-t03-r01-r03-r11-piloto.rules.json`](rules/i03-i04-t03-r01-r03-r11-piloto.rules.json) | R11: contrato vigente sin permisos del modelo legado. Ver [esquema](../docs/architecture/firebase-schema.md). `lab.js` aún no tiene un modo propio para R11. |
| `rules/i03-i04-t03-r01-r03-r11-piloto-remote-stop.rules.json` | Copia local R11 con detención remota usada por T07-B; el modo `t07-b` la carga solo en RTDB Emulator. |

En la política histórica T03, `/choferes` conserva la regla de ese modelo
(administrador lee el catálogo; conductor lee su perfil mediante
`root.child('choferes_uids').child(auth.uid).val() === $dni`), con una exclusión
adicional: un UID que existe en `/pilotos` no usa la rama legada. En
`/asignaciones` conserva la restricción I03 con la misma exclusión:

```json
".read": "auth != null && (root.child('administradores').child(auth.uid).exists() || (!root.child('pilotos').child(auth.uid).exists() && root.child('choferes_uids').child(auth.uid).isString() && query.orderByChild === 'choferId' && query.equalTo === root.child('choferes_uids').child(auth.uid).val()))"
```

El administrador conserva lectura completa. Un conductor legado solo obtiene la
consulta `orderByChild('choferId').equalTo(suDni)`. `.indexOn` no cambió.

`/comentarios` deja de aceptar cualquier escritura autenticada. Conserva
`.read: false` y `.write: false` en el padre; la creación solo se permite en un
hijo nuevo (`$comentarioId`) cuando `auth != null`, `!data.exists()` y
`newData.exists()`. `uid` debe ser string e igual a `auth.uid`; `rating` debe
ser un entero de 1 a 5. `mensaje` vacío es válido y los demás campos actuales
(`username`, `avatar`, `email`, `timestamp`) son opcionales con tipo validado.
No se permiten sobrescrituras, modificaciones, eliminaciones ni lecturas.

## Candidata de PILOTO (T03)

**Antecedente histórico.** No aplicar sus prerrequisitos al modelo vigente.

`rules/i03-i04-t03-piloto.rules.json` agrega el contrato de reglas del modelo
aprobado en ADR-032. La implementación de cliente no forma parte de esta
candidata.

- `/pilotos/{uid}` solo se lee con `auth.uid === $uid`, cuando el vínculo tiene
  un `busId` string no vacío y ese bus publica `modo: "tecnico"` con el mismo
  `uid`. No hay `.write` de cliente: el nodo se aprovisiona manualmente.
- `/buses/{busId}/publicacionPiloto` exige `modo` explícito (`legado` o
  `tecnico`). `tecnico` admite y usa `uid`; `legado` no admite `uid`. Cualquier
  otro campo se rechaza.
- En `/ubicacion_buses`, la lectura sigue siendo pública y el administrador
  conserva la escritura del padre. La escritura legada dejó de estar en el
  padre: ahora se evalúa por placa en `$busId`. Un conductor indexado solo
  puede escribir una placa con `modo: "legado"` y sin `uid`, y su UID no debe
  existir en `/pilotos`. Una cuenta técnica solo puede escribir la placa cuyo
  `publicacionPiloto.uid` coincide con su `auth.uid` y cuyo
  `/pilotos/{uid}/busId` apunta a esa misma placa.
- `/directorioPiloto` es de lectura y escritura administrativa. La cuenta
  técnica solo puede leer una fecha concreta de su propio bus, con formato
  `YYYY-MM-DD`; no puede listar el directorio ni leer otro bus o una fecha con
  formato inválido. Cada fila contiene únicamente `nombreVisible` string no
  vacío; no se admiten otros campos ni días vacíos.

**Prerrequisito de migración.** Todo bus preexistente que siga usando el APK
anterior necesita `publicacionPiloto: { "modo": "legado" }` antes de desplegar
esta candidata. Sin un modo explícito, la escritura legada se rechaza y el bus
deja de actualizar su ubicación.

**Permisos residuales.** La cuenta técnica conserva los permisos genéricos de
`/usuarios/{uid}` (su propio perfil) y de `/comentarios` (creación con UID
propio y rating 1–5). No obtiene lectura de `/asignaciones`, `/choferes`,
`/buses`, `/administradores` ni `/choferes_uids`.

## Requisitos

- Node 24.12.0 o superior y npm.
- Firebase CLI global 15.20.0.
- Java 21 en `C:\Program Files\Android\Android Studio\jbr`.
- Puertos 9000, 9099, 4400 y 4500 libres.

Dos dependencias locales exactas: `@firebase/rules-unit-testing` 5.0.0 y
`firebase` 12.17.1. Se utiliza el runner incorporado `node:test`, sin Jest.
Para reinstalar desde el lockfile, desde la raíz del monorepo:

```powershell
Set-Location -LiteralPath .\FirebaseLab
npm ci --cache .npm-cache --no-audit --no-fund
```

Las primeras descargas de paquetes y del binario RTDB requieren internet.
La caché npm indicada y la caché de emuladores `.cache/emulators` permanecen
en el laboratorio. No son bases de datos ni copias de datos productivos.

## Ejecutar la regresión de reglas

Desde `FirebaseLab/`:

```powershell
npm test
```

El comando valida configuración y puertos, selecciona Java 21 solo para el
proceso hijo, arranca Authentication y RTDB, ejecuta los cinco archivos de
prueba de forma secuencial y detiene los emuladores mediante `emulators:exec`.
Un fallo devuelve código de salida distinto de cero. Repetir el comando realiza
un arranque nuevo y vuelve a cargar datos ficticios. La regresión suma 78
pruebas.

`tests/rules.test.js` conserva las seis pruebas originales de la política de
control:

- T1: lectura pública anónima permitida.
- T2: lectura privada anónima rechazada.
- T3: lectura del propietario permitida.
- T4: lectura de otro UID rechazada.
- T5: escritura prohibida rechazada.
- T6: configuraciones inseguras y servicios ausentes rechazados.

`tests/i03-choferes.test.js` conserva los 18 casos de conductores y se ejecuta
contra la candidata histórica de la suite: catálogo e individuos para administrador,
conductor y estudiante; usuario no autenticado; vínculo ausente, cruzado,
numérico y con objeto; escritura administrativa; escritura denegada para
conductor y estudiante; lectura cerrada de `/choferes_uids`; y perfil histórico
sin `uid`.

`tests/i03-asignaciones.test.js` conserva los 23 casos de asignaciones:
lectura completa e individual del administrador; consulta exacta del conductor;
denegación de otro DNI, colección completa, otro campo de ordenación y ausencia
de `equalTo`; estudiante y anónimo; vínculo ausente, cruzado, numérico y con
objeto; ceros iniciales; resultado vacío sin `PERMISSION_DENIED`; creación,
cancelación y edición de turnos por administrador; escritura denegada para
conductor y estudiante; dos conductores en el mismo bus; históricas y futuras;
comprobación administrativa de un bus; `/ubicacion_buses`; y ausencia de
lecturas individuales directas para el conductor.

`tests/i04-comentarios.test.js` añade 18 casos de comentarios: creación propia;
UID ajeno, ausente o no coincidente; usuario anónimo; sobrescritura;
modificación parcial; eliminación individual y de colección; lectura denegada;
ratings enteros válidos y fuera de rango o con tipo incorrecto; mensaje vacío;
timestamp de servidor; payload completo; actualización múltiple atómica;
escritura directa al padre; y campos obligatorios.

`tests/t03-piloto.test.js` añade 13 casos de PILOTO: convivencia de modos por
placa; escrituras desde el padre sin alcance sobre placas migradas; buses
preexistentes sin modo explícito; segundo UID y vínculo discordante; UID técnico
indexado por error; lectura del vínculo y de fechas concretas; ausencia de
listados y lecturas cruzadas; revocación con sesión activa; multipath
administrativo con día ausente; atomicidad ante una ruta denegada; dos
proyecciones en un solo guardado; formas válidas de `publicacionPiloto` y del
directorio; y permisos residuales de usuario y feedback.

`--test-concurrency=1` evita que un archivo cambie reglas mientras otro
ejecuta pruebas. Cada archivo inicializa su propio entorno con su archivo de
reglas; las suites I03, I04 y T03 cargan políticas históricas y el
archivo de control carga `database.rules.json`. Los fixtures se cargan con
`withSecurityRulesDisabled`; las aserciones de permisos usan clientes normales.
`authenticatedContext` simula identidad para reglas: no es una prueba de login.
La disponibilidad del emulador Auth se comprueba separadamente antes de cargar
datos.

### Integración de Auth y RTDB

```powershell
npm run test:integration
```

Ejecuta `tests/auth-rtdb.integration.test.js` (B1), que crea cuentas ficticias
e inicia sesión contra Auth Emulator para comprobar el acceso a RTDB con esa
identidad. A diferencia de `authenticatedContext`, ejercita el login local. La
suite carga la candidata T03 y fija su SHA-256; son ocho casos: los siete
históricos de I03/I04 más B1.8, que recorre una cuenta técnica desde el login
hasta la publicación, la parada, el rechazo en otro bus y la revocación con la
sesión y el token aún vigentes. No utiliza cuentas ni servicios de producción.

Para ejecutar integración y regresión en un mismo arranque:

```powershell
npm run test:all
```

`npm run test:all` ejecuta B1 y las cinco suites de regresión: 86 pruebas en
seis archivos. Ambos comandos usan las mismas validaciones, aislamiento y cierre
de emuladores que `npm test`. La ejecución sigue siendo secuencial.

## Modo interactivo

```powershell
npm run emulators
```

Detener con **Ctrl+C en esa misma terminal**. No ejecutar los comandos de
pruebas ni iniciar otro modo mientras este siga activo: el laboratorio
rechaza puertos ocupados. No matar procesos preexistentes para liberar puertos.

### Escenario B2 con datos ficticios

Desde `FirebaseLab/`:

```powershell
npm run b2
```

Arranca los emuladores, espera a que respondan y ejecuta `b2-seed.js` para
cargar `rules/i03-i04.rules.json`, cuentas ficticias y datos de ejemplo de
administración, conductores, bus y asignación. B2 conserva la candidata
histórica I03 + I04 y su hash fijo; no ejercita el modelo T03.

**La carga reemplaza la raíz de datos de RTDB Emulator.** No conserva
ediciones de una sesión local previa. Las identidades de prueba se imprimen
en la terminal; no usar credenciales reales.

El modo permanece abierto hasta **Ctrl+C en esa misma terminal**. No inicia
AdminWeb ni cambia su conexión a Firebase. La URL que imprime el seed es
solo una referencia: abrir AdminWeb normalmente no lo conecta al laboratorio.

### Escenario T07-B para CRONO

Desde la raíz del monorepo:

```powershell
node FirebaseLab/lab.js t07-b
```

El runner inicia una instancia nueva dedicada al proyecto
`demo-el-burrito-i03i04`, comprueba que el hub pertenezca al proceso iniciado
y que Auth, RTDB y hub usen los hosts y puertos esperados. Antes de escribir,
`Crono/tests/t07_b_seed.mjs` exige Auth sin cuentas ni tenants, RTDB vacía y las
reglas iniciales de `database.rules.json`. Una instancia ocupada, incompatible
o de identidad incierta se rechaza. Mantener el laboratorio dedicado: esas
comprobaciones y las escrituras no son una transacción frente a otros procesos.

El fixture carga las reglas locales R11 de detención remota y crea la cuenta
ficticia `crono-piloto@burrito.invalid`, el bus `CRONO-GPS-01` y el nombre
visible `Ana Laboratorio` en el directorio del mes de Lima. La contraseña
exclusivamente ficticia está en el propio seed. El fixture comprueba la
autorización técnica y deja `/ubicacion_buses` vacío: **no publica GPS**.
Mantener el runner abierto hasta terminar la prueba y detenerlo con Ctrl+C en
su terminal. El seed no se ejecuta directamente ni debe apuntarse a un
laboratorio existente.

El procedimiento de compilación, ADB, Metro y recopilación está en
[PILOTO — laboratorio para CRONO](../Driver/README.md#piloto-de-laboratorio-para-crono).
La corrección T07-B-R01 obtuvo 12/12 pruebas focalizadas con escenarios
simulados y una preparación real exitosa en emuladores locales temporales; no
demuestra exclusión de escrituras por un proceso concurrente ajeno.

### Entorno T04 para el directorio de CENTRAL

**Histórico.** T04 usaba `t04-seed.js`, la política de transición y el directorio diario. La validación de entonces registró 7/7 pruebas de integración, 3/3 unitarias, 86/86 de regresión  8/8 escenarios manuales. CENTRAL retiró el reconstruidor y las pruebas de proyección; El comando test:t04 fue retirado porque dependía de pruebas del modelo legado. `r02` y `r03` conservan escenarios de transición con sus propias reglas; no equivalen a una suite R11.

## Aislamiento

- Proyecto fijo y exclusivo: `demo-el-burrito-i03i04`.
- Namespace RTDB explícito con ese mismo nombre, tanto en CLI como en tests.
- Auth: `127.0.0.1:9099`; RTDB: `127.0.0.1:9000`.
- Hub `127.0.0.1:4400` y logging `127.0.0.1:4500` son servicios auxiliares
  internos de Emulator Suite; la interfaz web está deshabilitada.
- Sin credenciales, URL real de RTDB, `.firebaserc` ni detección de producción.
- `lab.js` rechaza proyectos/endpoints/variables contradictorios antes de
  iniciar. Los tests comprueban ambos servicios con timeout y sin redirects
  antes de inicializar Firebase o escribir fixtures.
- Una ejecución directa de `node --test tests/rules.test.js` sin emuladores
  debe fallar; no hay fallback a Firebase real.
- La política de control usa solo rutas ficticias `/publico`, `/privado/{uid}` y `/bloqueado`.
- Los escenarios históricos pueden usar rutas legadas con datos ficticios. Los nodos vigentes se definen en el esquema R11.
- Los logs automáticos de Firebase quedan en esta carpeta. No se exportan datos.

No se cambian variables globales de Windows. No usar comandos `deploy`,
credenciales reales ni las cuentas del ecosistema en este laboratorio.
