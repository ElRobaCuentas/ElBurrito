import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { DATABASE_URL, PROJECT_ID, checkEmulators, loadConfiguration } from '../lab.js';

const rulesFile = name => new URL(`../rules/i03-i04-t03-r01-r03-r11-piloto${name}.rules.json`, import.meta.url);
const BASE = await readFile(rulesFile(''), 'utf8');
const CANDIDATE = await readFile(rulesFile('-remote-stop'), 'utf8');
const BUS = 'T01-101';
const OTHER_BUS = 'T01-202';
const LOCATION = `ubicacion_buses/${BUS}`;
const CHANNEL = `pilotoStop/${BUS}`;
const TARGET = `${CHANNEL}/target`;
const REQUEST = `${CHANNEL}/request`;
const SIGNAL = `${REQUEST}/commandId`;
const ACK = `${CHANNEL}/ack`;
const RUN_A = 'A'.repeat(20);
const RUN_B = 'B'.repeat(20);
const CMD_A = 'x'.repeat(20);
const CMD_B = 'y'.repeat(20);
const CMD_C = 'z'.repeat(20);
const STAMP = { '.sv': 'timestamp' };
const GPS = { latitude: -12.05, longitude: -77.05, heading: 90, speed: 8, timestamp: 1795536000000, isActive: true };

let env;
let admin, secondAdmin, pilot, otherPilot, student;

async function account({ host, port }) {
  const response = await fetch(`http://${host}:${port}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ returnSecureToken: true }),
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200, 'El emulador Auth debe emitir una sesión ficticia');
  const { localId: uid, idToken: token } = await response.json();
  assert.ok(uid && token);
  return { uid, token };
}

async function rest(actor, path, { method = 'GET', body, headers = {} } = {}) {
  // El origen y el namespace solo provienen del arnés local validado.
  const url = new URL(DATABASE_URL);
  url.pathname = `/${path.split('/').map(encodeURIComponent).join('/')}.json`;
  if (actor) url.searchParams.set('auth', actor.token);
  const response = await fetch(url, {
    method, headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error', signal: AbortSignal.timeout(5000),
  });
  return { status: response.status, body: await response.json(), etag: response.headers.get('etag') };
}

function expectStatus(result, status, label) {
  assert.equal(result.status, status, `${label}: ${JSON.stringify(result.body)}`);
  return result;
}

const put = (actor, path, body, headers) => rest(actor, path, { method: 'PUT', body, headers });
const patch = (actor, path, body) => rest(actor, path, { method: 'PATCH', body });
const read = async (actor, path) => expectStatus(await rest(actor, path), 200, path).body;
const allow = async (operation, label) => expectStatus(await operation, 200, label);
const deny = async (operation, label) => {
  const { body } = expectStatus(await operation, 401, label);
  assert.match(body.error, /permission denied/i, label);
};

const privileged = operation => env.withSecurityRulesDisabled(context => operation(context.database(DATABASE_URL)));
const seed = (path, value) => privileged(db => db.ref(path).set(value));
const target = (runId = RUN_A, available = true) => ({ runId, pilotUid: pilot.uid, available });
const request = (issuer = admin, extra = {}) => ({
  commandId: CMD_A, runId: RUN_A, pilotUid: pilot.uid, action: 'STOP', issuedBy: issuer.uid,
  issuedAt: STAMP, expiresAt: Date.now() + 90_000, ...extra,
});
const ack = (extra = {}) => ({ commandId: CMD_A, runId: RUN_A, status: 'confirmed', recordedAt: STAMP, ...extra });

before(async () => {
  const config = await loadConfiguration();
  await checkEmulators(config);
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID, database: { ...config.emulators.database, rules: CANDIDATE },
  });
  [admin, secondAdmin, pilot, otherPilot, student] = await Promise.all(
    Array.from({ length: 5 }, () => account(config.emulators.auth)),
  );
});

beforeEach(() => seed('/', {
  administradores: { [admin.uid]: true, [secondAdmin.uid]: { activo: true } },
  pilotos: { [pilot.uid]: true, [otherPilot.uid]: true },
  buses: { [BUS]: { activo: true }, [OTHER_BUS]: { activo: true } },
  busOperativo: BUS,
  ubicacion_buses: { [BUS]: GPS, [OTHER_BUS]: { isActive: false } },
}));

after(async () => { await env?.cleanup(); });

test('T01: la candidata añade exclusivamente pilotoStop a R11', () => {
  const { pilotoStop, ...rules } = JSON.parse(CANDIDATE).rules;
  assert.deepEqual(rules, JSON.parse(BASE).rules);
  assert.deepEqual(Object.keys(pilotoStop.$busId), ['.read', 'target', 'request', 'ack']);
});

test('T01: solo el piloto autorizado puede anunciar y retirar su recorrido', async () => {
  for (const actor of [undefined, student, admin, otherPilot]) {
    await deny(put(actor, TARGET, target()), 'Otro actor no anuncia para el destinatario');
  }
  await deny(put(pilot, 'pilotoStop/DESCONOCIDO/target', target()), 'Placa ausente');
  await deny(put(pilot, TARGET, target(RUN_A, false)), 'No se puede retirar un alta inexistente');
  await deny(put(pilot, TARGET, { ...target(), location: GPS }), 'No se admiten campos ajenos al canal');
  await allow(put(pilot, TARGET, target()), 'Alta');
  assert.deepEqual(await read(pilot, TARGET), target());
  await deny(put(otherPilot, TARGET, { ...target(RUN_B), pilotUid: otherPilot.uid }), 'Otro piloto no toma la placa');
  await deny(put(pilot, TARGET, null), 'No se elimina la referencia');
  await deny(put(pilot, `${TARGET}/.priority`, 1), 'No se añade prioridad');
  await allow(put(pilot, TARGET, target(RUN_A, false)), 'Retiro');
  await deny(put(pilot, TARGET, target()), 'No se reabre el mismo runId');
});

test('T01: orden privada, emitida solo por el administrador y leída por el piloto destinatario', async () => {
  await deny(put(admin, REQUEST, request()), 'Todavía no hay destino');
  await allow(put(pilot, TARGET, target()), 'Alta');
  for (const actor of [undefined, student, pilot, otherPilot]) {
    await deny(put(actor, REQUEST, request(actor ?? admin)), 'No es administrador');
  }
  await deny(put(admin, REQUEST, request(secondAdmin)), 'El emisor no puede suplantar otro UID');
  await allow(put(secondAdmin, REQUEST, request(secondAdmin)), 'Un nodo de administrador R11 otorga permiso');
  assert.equal((await read(admin, CHANNEL)).request.commandId, CMD_A);
  assert.equal((await read(pilot, REQUEST)).action, 'STOP');
  assert.equal(await read(pilot, SIGNAL), CMD_A);
  for (const actor of [undefined, student, otherPilot]) {
    for (const path of [CHANNEL, TARGET, REQUEST, SIGNAL, ACK]) await deny(rest(actor, path), path);
  }
  await deny(rest(pilot, CHANNEL), 'El permiso puntual no permite leer el padre');
  await deny(rest(admin, 'pilotoStop'), 'La lectura administrativa se concede por placa');
  await allow(put(admin, `administradores/${secondAdmin.uid}`, null), 'Revocación del emisor');
  await deny(rest(pilot, REQUEST), 'Una orden de administrador revocado no se puede ejecutar');
  assert.equal(await read(pilot, SIGNAL), CMD_A);
  await deny(put(secondAdmin, REQUEST, request(secondAdmin, { commandId: CMD_B })), 'Sesión de emisor revocado');
  await seed(`pilotos/${pilot.uid}`, false);
  await deny(rest(pilot, SIGNAL), 'La revocación técnica retira la señal');
  await deny(put(pilot, ACK, ack()), 'Piloto revocado no confirma');
});

test('T01: el listener SDK reconoce una nueva señal sin suscribirse a la orden completa', async () => {
  await allow(put(pilot, TARGET, target()), 'Alta');
  const signal = env.authenticatedContext(pilot.uid).database(DATABASE_URL).ref(SIGNAL);
  let observed;
  let initial;
  const first = new Promise(resolve => { initial = resolve; });
  const next = new Promise((resolve, reject) => { observed = { resolve, reject }; });
  // Evita un rechazo no manejado si el listener es cancelado antes de que llegue la primera señal.
  void next.catch(() => {});
  const listener = signal.on('value', snapshot => {
    if (snapshot.exists()) observed.resolve(snapshot.val());
    else initial();
  }, error => { initial(); observed.reject(error); });
  const deadline = AbortSignal.timeout(5000);
  const timedOut = new Promise((_, reject) => deadline.addEventListener('abort', () => reject(deadline.reason), { once: true }));
  try {
    await Promise.race([first, timedOut]);
    await allow(put(admin, REQUEST, request()), 'Emisión');
    assert.equal(await Promise.race([next, timedOut]), CMD_A);
  } finally {
    signal.off('value', listener);
  }
});

test('T01: valida el destino, el esquema de STOP y los plazos en el servidor', async () => {
  await allow(put(pilot, TARGET, target()), 'Alta');
  for (const [label, extra] of Object.entries({
    'otra acción': { action: 'START' }, 'otro recorrido': { runId: RUN_B }, otroUid: { pilotUid: otherPilot.uid },
    'id inválido': { commandId: 'id-corto' }, 'campo extra': { retry: true }, 'campo omitido': { issuedAt: null },
    'fecha futura': { issuedAt: Date.now() + 10_000 }, 'fecha antigua': { issuedAt: Date.now() - 20_000 },
    'plazo vencido': { expiresAt: Date.now() - 10_000 }, 'margen insuficiente': { expiresAt: Date.now() + 1000 },
    'plazo excesivo': { expiresAt: Date.now() + 180_000 }, 'plazo textual': { expiresAt: '9999999999999' },
  })) await deny(put(admin, REQUEST, request(admin, extra)), label);
  await allow(patch(pilot, LOCATION, { isActive: false }), 'Tracking inactivo');
  await deny(put(admin, REQUEST, request()), 'No se emite STOP para telemetría inactiva');
  await allow(patch(pilot, LOCATION, GPS), 'Tracking activo');
  const results = await Promise.all([put(admin, REQUEST, request()), put(secondAdmin, REQUEST, request(secondAdmin, { commandId: CMD_B }))]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 401], 'Solo una orden vigente gana');
  const stored = await read(admin, REQUEST);
  assert.equal(typeof stored.issuedAt, 'number');
  await deny(patch(admin, REQUEST, { expiresAt: Date.now() + 100_000 }), 'No se renueva la misma orden');
  await deny(put(admin, REQUEST, null), 'La orden no se borra');
  // Simula el estado persistido tras vencer sin depender de esperas o del reloj falso de Node.
  await seed(REQUEST, { ...stored, issuedAt: Date.now() - 90_000, expiresAt: Date.now() - 5000 });
  assert.equal(await read(pilot, SIGNAL), stored.commandId);
  await deny(rest(pilot, REQUEST), 'Leer la señal no permite ejecutar una orden vencida');
  await allow(put(admin, REQUEST, request(admin, { commandId: CMD_C })), 'Una orden nueva puede reemplazar la vencida');
  await allow(put(pilot, TARGET, target(RUN_B)), 'Otro recorrido');
  await deny(rest(pilot, REQUEST), 'B no puede ejecutar la orden aún vigente de A');
  await allow(put(admin, REQUEST, request(admin, { commandId: CMD_A === stored.commandId ? CMD_B : CMD_A, runId: RUN_B })), 'B puede reemplazar la orden de A');
});

test('T01: ACK correlacionado, con resultado único; puede llegar después del retiro y vencimiento', async () => {
  await allow(put(pilot, TARGET, target()), 'Alta');
  await deny(put(pilot, ACK, ack()), 'No se puede confirmar sin orden');
  await allow(put(admin, REQUEST, request()), 'Emisión');
  for (const actor of [undefined, student, admin, otherPilot]) await deny(put(actor, ACK, ack()), 'Solo el destinatario confirma');
  for (const extra of [{ commandId: CMD_C }, { runId: RUN_B }, { status: 'inventado' }, { recordedAt: null }, { extra: true }]) {
    await deny(put(pilot, ACK, ack(extra)), 'Resultado no permitido o no correlacionado');
  }
  await allow(put(pilot, TARGET, target(RUN_A, false)), 'Retiro de la disponibilidad');
  const stored = await read(admin, REQUEST);
  await seed(REQUEST, { ...stored, issuedAt: Date.now() - 90_000, expiresAt: Date.now() - 5000 });
  await allow(put(pilot, ACK, ack()), 'Resultado posterior al retiro y al vencimiento');
  assert.equal((await read(admin, ACK)).status, 'confirmed');
  await deny(put(pilot, ACK, ack({ status: 'stop_failed' })), 'No se cambia un resultado registrado');
  await deny(put(pilot, ACK, null), 'No se borra un resultado');
  await allow(put(pilot, TARGET, target(RUN_B)), 'Alta de B');
  await allow(put(admin, REQUEST, request(admin, { commandId: CMD_B, runId: RUN_B })), 'Orden de B');
  await deny(put(pilot, ACK, ack()), 'El ACK atrasado de A no confirma B');
  await allow(put(pilot, ACK, ack({ commandId: CMD_B, runId: RUN_B, status: 'publication_failed' })), 'Resultado de B');
  await allow(put(pilot, TARGET, target(CMD_C)), 'Alta de otro recorrido');
  await allow(put(admin, REQUEST, request(admin, { commandId: CMD_C, runId: CMD_C })), 'Otra orden');
  await allow(put(pilot, ACK, ack({ commandId: CMD_C, runId: CMD_C, status: 'stop_failed' })), 'Resultado de falla local');
});

test('T01: el ACK retenido impide reutilizar su commandId aun después de reemplazar la solicitud', async () => {
  await allow(put(pilot, TARGET, target()), 'Alta');
  await allow(put(admin, REQUEST, request()), 'Emisión de A');
  await allow(put(pilot, ACK, ack()), 'ACK de A');
  const stored = await read(admin, REQUEST);
  await seed(REQUEST, { ...stored, issuedAt: Date.now() - 90_000, expiresAt: Date.now() - 5000 });
  await allow(put(admin, REQUEST, request(admin, { commandId: CMD_B })), 'Nueva solicitud mientras el ACK de A permanece');
  const replacement = await read(admin, REQUEST);
  await seed(REQUEST, { ...replacement, issuedAt: Date.now() - 90_000, expiresAt: Date.now() - 5000 });
  await deny(put(admin, REQUEST, request()), 'El ACK retenido no debe parecer el resultado de una orden nueva');
});

test('T01: el retiro atrasado se rechaza por reglas; el alta atrasada requiere ETag', async () => {
  const current = () => rest(pilot, TARGET, { headers: { 'X-Firebase-ETag': 'true' } });
  const initial = expectStatus(await current(), 200, 'Referencia inicial');
  assert.ok(initial.etag);
  await allow(put(pilot, TARGET, target(), { 'If-Match': initial.etag }), 'Alta de A');
  const a = expectStatus(await current(), 200, 'ETag de A');
  assert.ok(a.etag && a.etag !== initial.etag);
  await allow(put(pilot, TARGET, target(RUN_B), { 'If-Match': a.etag }), 'Alta de B');
  await deny(put(pilot, TARGET, target(RUN_A, false)), 'El retiro de A no se aplica a B aun sin ETag');
  expectStatus(await put(pilot, TARGET, target(RUN_A), { 'If-Match': initial.etag }), 412, 'El alta atrasada de A pierde por ETag');
  assert.deepEqual(await read(admin, TARGET), target(RUN_B));
  // Control: el servidor no puede ordenar IDs opacos si un cliente omite la precondición.
  await allow(put(pilot, TARGET, target()), 'Alta del mismo UID sin precondición');
  assert.deepEqual(await read(admin, TARGET), target());
});

test('T01: telemetría del APK legado y operaciones existentes de R11 funcionan con la candidata', async () => {
  assert.equal(await read(admin, TARGET), null);
  await allow(patch(pilot, LOCATION, GPS), 'Publicación del APK legado sin target');
  await allow(patch(pilot, LOCATION, { isActive: false }), 'Parada del APK legado sin metadatos');
  assert.deepEqual(await read(undefined, LOCATION), { ...GPS, isActive: false });
  await allow(put(pilot, TARGET, target()), 'Presencia del canal privado');
  await allow(patch(pilot, LOCATION, GPS), 'La publicación sigue sin enviar runId');
  await allow(patch(otherPilot, LOCATION, { isActive: false }), 'Se conserva el permiso R11 por placa registrada');
  await deny(patch(pilot, 'ubicacion_buses/DESCONOCIDO', GPS), 'Placa no registrada');
  await deny(patch(student, LOCATION, GPS), 'La cuenta estudiante no publica GPS');

  assert.equal(await read(admin, `administradores/${admin.uid}`), true);
  await deny(rest(student, `administradores/${admin.uid}`), 'Rol privado');
  await deny(put(admin, `pilotos/${pilot.uid}`, false), 'Autorización técnica cerrada al cliente');
  await deny(rest(pilot, `pilotos/${pilot.uid}`), 'La autorización no se publica');
  await allow(patch(admin, 'choferes/12345678', { nombre: 'Ficticio', activo: true }), 'Catálogo de choferes');
  await deny(rest(pilot, 'choferes'), 'Lectura de choferes no concedida');
  await allow(put(student, `usuarios/${student.uid}`, { nombre: 'Estudiante' }), 'Perfil propio');
  await deny(rest(pilot, `usuarios/${student.uid}`), 'Perfil ajeno');
  await allow(put(student, 'comentarios/ejemplo', { uid: student.uid, rating: 5 }), 'Comentario propio');
  await deny(put(student, 'comentarios/ejemplo', { uid: student.uid, rating: 4 }), 'Comentario no editable');
  await deny(rest(undefined, 'comentarios'), 'Comentarios privados');

  const month = '2026-12';
  const schedule = `programacionMensual/${month}`;
  const directory = `directorioMensualPiloto/${month}`;
  const names = { opaque: { nombreVisible: 'Nombre ficticio' } };
  await allow(patch(admin, '', { [schedule]: { busPrevistoId: OTHER_BUS }, [directory]: names }), 'Guardado mensual multipath');
  assert.deepEqual(await read(pilot, directory), names);
  await deny(rest(pilot, schedule), 'Programación privada');
  await deny(rest(student, directory), 'Directorio no público');
  await deny(put(admin, `buses/${BUS}`, null), 'No se borra la placa operativa');
  await allow(put(admin, 'busOperativo', OTHER_BUS), 'Cambio de placa');
  assert.equal(await read(pilot, 'busOperativo'), OTHER_BUS);
  await allow(patch(admin, '', { [`buses/${BUS}`]: null, [LOCATION]: null }), 'Borrado conjunto R11');
  assert.equal(await read(undefined, LOCATION), null);
});
