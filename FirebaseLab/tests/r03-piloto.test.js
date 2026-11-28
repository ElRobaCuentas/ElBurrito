import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { DATABASE_URL, PROJECT_ID, R03_RULES_FILE, checkEmulators, loadConfiguration } from '../lab.js';

const ADMIN = 'admin-r03';
const TECH = 'piloto-r03';
const LEGACY = 'conductor-r03';
const STUDENT = 'estudiante-r03';
const OLD_TECH = 'piloto-r01';
const DNI = '12345678';
const MAIN = 'EAP-439';
const REPLACEMENT = 'R03-202';
const LEGACY_BUS = 'R03-303';
const MONTH = '2026-11';
const SCHEDULE = `programacionMensual/${MONTH}`;
const NAMES = `directorioMensualPiloto/${MONTH}`;
const publication = { latitude: -12.05, longitude: -77.05, timestamp: 1795536000000, heading: 90, speed: 8, isActive: true };
const stop = { isActive: false };
let environment;

const db = uid => (uid ? environment.authenticatedContext(uid) : environment.unauthenticatedContext()).database(DATABASE_URL);
const read = async (uid, path) => (await db(uid).ref(path).once('value')).val();
const publish = (uid, bus, payload = publication) => db(uid).ref(`ubicacion_buses/${bus}`).update(payload);
const privileged = operation => environment.withSecurityRulesDisabled(context => operation(context.database(DATABASE_URL)));

before(async () => {
  const config = await loadConfiguration();
  await checkEmulators(config);
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    database: { ...config.emulators.database, rules: await readFile(R03_RULES_FILE, 'utf8') },
  });
});

beforeEach(() => privileged(database => database.ref('/').set({
  administradores: { [ADMIN]: true },
  pilotos: { [TECH]: true, [OLD_TECH]: { busId: MAIN } },
  busOperativo: MAIN,
  buses: {
    [MAIN]: { activo: true, publicacionPiloto: { modo: 'tecnico', uid: OLD_TECH } },
    [REPLACEMENT]: { activo: false },
    [LEGACY_BUS]: { activo: true, publicacionPiloto: { modo: 'legado' } },
  },
  ubicacion_buses: { [MAIN]: stop, [REPLACEMENT]: stop, [LEGACY_BUS]: stop },
  choferes: { [DNI]: { nombre: 'Ana', apellidos: 'Ficticia' } },
  choferes_uids: { [LEGACY]: DNI, [TECH]: DNI },
  asignaciones: { ejemplo: { choferId: DNI, busId: LEGACY_BUS, fecha: '2026-11-24', activo: true } },
  programacionMensual: { [MONTH]: { busPrevistoId: MAIN, conductores: { [DNI]: true } } },
  directorioMensualPiloto: { [MONTH]: { opaca: { nombreVisible: 'Ana Ficticia' } } },
})));

after(async () => { await environment?.cleanup(); });

test('R03.1 - El cambio solo guarda la placa; el teléfono conserva publicación y parada en buses registrados', async () => {
  const admin = db(ADMIN);
  const tech = db(TECH);
  await publish(TECH, MAIN);
  const unchangedPaths = ['buses', 'pilotos', 'ubicacion_buses', 'choferes', SCHEDULE, NAMES];
  const snapshot = () => privileged(database => Promise.all(unchangedPaths.map(async path => (await database.ref(path).once('value')).val())));
  const before = await snapshot();
  await admin.ref('busOperativo').set(REPLACEMENT);
  assert.equal(await read(ADMIN, 'busOperativo'), REPLACEMENT);
  assert.equal((await tech.ref('busOperativo').once('value')).val(), REPLACEMENT);
  assert.deepEqual(await snapshot(), before);
  await publish(TECH, MAIN, stop);
  assert.equal(await read(undefined, `ubicacion_buses/${MAIN}/isActive`), false);
  await publish(TECH, REPLACEMENT);
  await publish(TECH, REPLACEMENT, stop);
  await publish(TECH, LEGACY_BUS);
  await assertFails(publish(TECH, 'NO-REGISTRADO'));
  await assertFails(publish(OLD_TECH, MAIN));
});

test('R03.2 - Solo un administrador elige una placa registrada y no se puede eliminar la placa operativa', async () => {
  const admin = db(ADMIN);
  for (const value of [null, true, { busId: MAIN }, 'NO-REGISTRADO', `${MAIN}/activo`]) {
    await assertFails(admin.ref('busOperativo').set(value));
  }
  await assertFails(admin.ref(`buses/${MAIN}`).remove());
  await assertFails(admin.ref('buses').remove());
  await assertFails(admin.ref('/').update({ busOperativo: REPLACEMENT, [`buses/${REPLACEMENT}`]: null }));
  await admin.ref('busOperativo').set(REPLACEMENT);
  await assertFails(admin.ref(`buses/${REPLACEMENT}`).remove());
  await admin.ref('/').update({ [`buses/${MAIN}`]: null, [`ubicacion_buses/${MAIN}`]: null });
  assert.equal(await read(ADMIN, `buses/${MAIN}`), null);
});

test('R03.3 - Autorización privada, revocación inmediata y directorio mensual acotado', async () => {
  const tech = db(TECH);
  const admin = db(ADMIN);
  assert.deepEqual(await read(TECH, NAMES), { opaca: { nombreVisible: 'Ana Ficticia' } });
  assert.equal(await read(TECH, 'directorioMensualPiloto/2026-12'), null);
  for (const path of ['pilotos', `pilotos/${TECH}`, SCHEDULE, 'buses', 'directorioMensualPiloto']) {
    await assertFails(tech.ref(path).once('value'));
  }
  for (const uid of [undefined, STUDENT, LEGACY, OLD_TECH]) {
    await assertFails(db(uid).ref('busOperativo').once('value'));
    await assertFails(db(uid).ref(NAMES).once('value'));
  }
  for (const uid of [undefined, STUDENT, LEGACY, TECH]) await assertFails(db(uid).ref('busOperativo').set(REPLACEMENT));
  await assertFails(admin.ref(`pilotos/${STUDENT}`).set(true));
  await assertFails(admin.ref(`pilotos/${TECH}`).set(false));
  await assertFails(tech.ref(`pilotos/${TECH}`).set(true));
  await privileged(database => database.ref(`pilotos/${TECH}`).set(false));
  await assertFails(tech.ref('busOperativo').once('value'));
  await assertFails(tech.ref(NAMES).once('value'));
  await assertFails(publish(TECH, MAIN, stop));
  await assertFails(publish(TECH, LEGACY_BUS));
});

test('R03.4 - Continúan la consulta legada, su publicación por placa y el guardado mensual R02', async () => {
  const legacy = db(LEGACY);
  assert.ok((await legacy.ref('asignaciones').orderByChild('choferId').equalTo(DNI).once('value')).child('ejemplo').exists());
  assert.ok(await read(LEGACY, `choferes/${DNI}`));
  await publish(LEGACY, LEGACY_BUS);
  await publish(LEGACY, LEGACY_BUS, stop);
  assert.equal(await read(undefined, `ubicacion_buses/${LEGACY_BUS}/isActive`), false);
  for (const uid of [undefined, STUDENT, LEGACY]) await assertFails(publish(uid, MAIN));
  await assertFails(publish(LEGACY, REPLACEMENT));
  await db(ADMIN).ref('/').update({ [SCHEDULE]: { busPrevistoId: REPLACEMENT }, [NAMES]: null });
  assert.deepEqual(await read(ADMIN, SCHEDULE), { busPrevistoId: REPLACEMENT });
  assert.equal(await read(TECH, NAMES), null);
  assert.equal(await read(TECH, 'busOperativo'), MAIN);
});
