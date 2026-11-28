import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { after, before, beforeEach, test } from 'node:test';
import { assertFails, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, inMemoryPersistence, initializeAuth, signOut } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, get, goOffline, ref, update } from 'firebase/database';
import { DATABASE_URL, R01_RULES_FILE, PROJECT_ID, checkEmulators, loadConfiguration } from '../lab.js';

const ADMIN = 'admin-t03';
const LEGACY = 'conductor-t03';
const TECH = 'piloto-t03';
const SECOND = 'segundo-t03';
const OTHER = 'otro-t03';
const STUDENT = 'estudiante-t03';
const DNI = '12345678';
const BUS = 'TEC-101';
const TODAY = '2026-11-24';
const DAY = `/directorioPiloto/${BUS}/${TODAY}`;
const LOCATION = '/ubicacion_buses';
const TARGET = `${LOCATION}/${BUS}`;
const MONTH = '2026-11';
const PROGRAM = `/programacionMensual/${MONTH}`;
const MONTH_DIRECTORY = '/directorioMensualPiloto';
const MONTH_NAMES = `${MONTH_DIRECTORY}/${MONTH}`;
const PLANNED_BUS = 'LEG-101';
const program = { busPrevistoId: PLANNED_BUS, conductores: { [DNI]: true } };
const pilotPath = uid => `/pilotos/${uid}`;
const publicationPath = bus => `/buses/${bus}/publicacionPiloto`;

// Payloads de updateBusLocation() y stopBusService(), sin campos de identidad.
const publication = {
  latitude: -12.05, longitude: -77.05, heading: 90, speed: 8, timestamp: 1795536000000, isActive: true,
};
const stop = { isActive: false };
const assignment = { choferId: DNI, busId: BUS, fecha: TODAY, activo: true, createdAt: 1, createdBy: ADMIN };
const row = { nombreVisible: 'Ana Ficticia' };
let config;
let environment;
const db = uid => (uid ? environment.authenticatedContext(uid) : environment.unauthenticatedContext()).database(DATABASE_URL);
const writeLocation = (client, bus, data = publication) => client.ref(`${LOCATION}/${bus}`).update(data);
const consoleWrite = async values => environment.withSecurityRulesDisabled(async context => {
  await context.database(DATABASE_URL).ref('/').update(values);
});
const transfer = (destination, uid = TECH, source = BUS) => ({
  [`${pilotPath(uid).slice(1)}/busId`]: destination,
  [publicationPath(source).slice(1)]: { modo: 'tecnico' },
  [publicationPath(destination).slice(1)]: { modo: 'tecnico', uid },
});

before(async () => {
  config = await loadConfiguration();
  await checkEmulators(config);
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    database: { ...config.emulators.database, rules: await readFile(R01_RULES_FILE, 'utf8') },
  });
});

beforeEach(async () => {
  await environment.withSecurityRulesDisabled(async context => {
    await context.database(DATABASE_URL).ref('/').set({
      administradores: { [ADMIN]: true },
      choferes_uids: { [LEGACY]: DNI },
      choferes: { [DNI]: { nombre: 'Ana', apellidos: 'Ficticia', activo: true } },
      buses: {
        [BUS]: { activo: true, publicacionPiloto: { modo: 'tecnico', uid: TECH } },
        'TEC-202': { publicacionPiloto: { modo: 'tecnico', uid: OTHER } },
        'LEG-101': { publicacionPiloto: { modo: 'legado' } },
        'LEG-102': { publicacionPiloto: { modo: 'legado' } },
        'SIN-MODO': { activo: true },
        'SIN-TITULAR': { publicacionPiloto: { modo: 'tecnico' } },
        'MODO-INVALIDO': { publicacionPiloto: { modo: 'compartido', uid: TECH } },
        'LEG-MALFORMADO': { publicacionPiloto: { modo: 'legado', uid: TECH } },
      },
      pilotos: { [TECH]: { busId: BUS }, [SECOND]: { busId: BUS }, [OTHER]: { busId: 'TEC-202' } },
      ubicacion_buses: { [BUS]: stop, 'LEG-101': stop, 'LEG-102': stop, 'SIN-MODO': stop },
      directorioPiloto: {
        [BUS]: { [TODAY]: { 'asig-1': row }, '2026-11-25': { 'asig-2': row } },
        'TEC-202': { [TODAY]: { 'asig-ajena': { nombreVisible: 'Otro Nombre' } } },
      },
      asignaciones: { 'asig-1': assignment },
    });
  });
});

after(async () => {
  if (environment) await environment.cleanup();
});

test('T03.1 - Convivencia por placa: cada modelo publica y detiene con el payload vigente', async () => {
  const tech = db(TECH);
  const legacy = db(LEGACY);
  const anonymous = db();
  for (const [client, bus] of [[tech, BUS], [legacy, 'LEG-101']]) {
    await writeLocation(client, bus);
    const location = anonymous.ref(`${LOCATION}/${bus}`);
    assert.deepEqual((await location.once('value')).val(), publication);
    await writeLocation(client, bus, stop);
    assert.deepEqual((await location.once('value')).val(), { ...publication, ...stop });
  }
  await writeLocation(legacy, 'LEG-102');
  await assertFails(writeLocation(legacy, BUS));
  await assertFails(writeLocation(tech, 'LEG-101'));
  await assertFails(writeLocation(tech, 'TEC-202'));
  await assertFails(writeLocation(db(STUDENT), BUS));
  await assertFails(writeLocation(anonymous, BUS));
  assert.ok((await anonymous.ref(LOCATION).once('value')).child(BUS).exists());
});

test('T03.2 - Escrituras desde un padre no conceden alcance sobre placas migradas', async () => {
  const legacy = db(LEGACY);
  await assertFails(legacy.ref(LOCATION).set({ 'LEG-101': publication, [BUS]: publication }));
  await assertFails(legacy.ref(LOCATION).update({ 'LEG-101': publication, [BUS]: publication }));
  await assertFails(legacy.ref('/').update({ [`ubicacion_buses/${BUS}/isActive`]: true }));
  const location = (await db().ref(LOCATION).once('value')).val();
  assert.deepEqual(location['LEG-101'], stop);
  assert.deepEqual(location[BUS], stop);
  await db(ADMIN).ref(LOCATION).update({ 'LEG-101': publication, [BUS]: publication });
  await db(ADMIN).ref(TARGET).update(stop);
  assert.deepEqual((await db().ref(TARGET).once('value')).val(), { ...publication, ...stop });
});

test('T03.3 - Los buses preexistentes requieren modo legado explícito para el APK anterior', async () => {
  const legacy = db(LEGACY);
  for (const bus of ['SIN-MODO', 'MODO-INVALIDO', 'SIN-TITULAR', 'LEG-MALFORMADO']) {
    await assertFails(writeLocation(legacy, bus));
    await assertFails(writeLocation(db(TECH), bus));
  }
  await consoleWrite({ 'buses/SIN-MODO/publicacionPiloto': { modo: 'legado' } });
  await writeLocation(legacy, 'SIN-MODO');
  assert.deepEqual((await db().ref(`${LOCATION}/SIN-MODO`).once('value')).val(), publication);
});

test('T03.4 - Un segundo UID o un vínculo discordante no autoriza lectura ni publicación', async () => {
  const second = db(SECOND);
  await assertFails(writeLocation(second, BUS));
  await assertFails(second.ref(`/pilotos/${SECOND}`).once('value'));
  await assertFails(second.ref(DAY).once('value'));
  await consoleWrite({ [`pilotos/${TECH}/busId`]: 'TEC-202' });
  const tech = db(TECH);
  await assertFails(writeLocation(tech, BUS));
  await assertFails(tech.ref(`/pilotos/${TECH}`).once('value'));
  await assertFails(tech.ref(DAY).once('value'));
});

test('T03.5 - Un UID técnico indexado por error no adquiere acceso legado', async () => {
  await consoleWrite({ [`choferes_uids/${TECH}`]: DNI });
  const tech = db(TECH);
  await writeLocation(tech, BUS);
  await assertFails(writeLocation(tech, 'LEG-101'));
  await assertFails(tech.ref(`/choferes/${DNI}`).once('value'));
  await assertFails(tech.ref('/asignaciones').orderByChild('choferId').equalTo(DNI).once('value'));
});

test('T03.6 - Vínculo propio y días conocidos: fecha presente, otra fecha y fecha inexistente', async () => {
  const tech = db(TECH);
  assert.deepEqual((await tech.ref(`/pilotos/${TECH}`).once('value')).val(), { busId: BUS });
  assert.deepEqual((await tech.ref(DAY).once('value')).val(), { 'asig-1': row });
  assert.deepEqual((await tech.ref(`/directorioPiloto/${BUS}/2026-11-25`).once('value')).val(), { 'asig-2': row });
  assert.equal((await tech.ref(`/directorioPiloto/${BUS}/2026-11-26`).once('value')).exists(), false);
});

test('T03.7 - No se conceden listados privados, lecturas cruzadas ni escrituras de configuración', async () => {
  const tech = db(TECH);
  for (const path of [
    '/', '/pilotos', `/pilotos/${OTHER}`, '/directorioPiloto', `/directorioPiloto/${BUS}`,
    `/directorioPiloto/${BUS}/no-es-fecha`, `/directorioPiloto/TEC-202/${TODAY}`,
    '/directorioPiloto/TEC-202/2026-11-26', '/buses', `/buses/${BUS}`,
    '/administradores', `/administradores/${ADMIN}`, '/choferes', `/choferes/${DNI}`,
    '/choferes_uids', `/choferes_uids/${LEGACY}`, '/asignaciones', '/asignaciones/asig-1',
  ]) await assertFails(tech.ref(path).once('value'));
  for (const uid of [undefined, STUDENT, LEGACY]) await assertFails(db(uid).ref(DAY).once('value'));
  await assertFails(tech.ref(`/pilotos/${TECH}`).set({ busId: 'TEC-202' }));
  await assertFails(tech.ref(`/buses/${BUS}/publicacionPiloto`).set({ modo: 'legado' }));
  await assertFails(tech.ref(`${DAY}/asig-1`).set(row));
});

test('T03.8 - Revocar la titularidad corta el acceso aunque la sesión de Auth siga activa', async () => {
  const app = initializeApp({ apiKey: 'demo-api-key', projectId: PROJECT_ID, databaseURL: DATABASE_URL }, 't03-auth');
  let auth;
  let client;
  try {
    auth = initializeAuth(app, { persistence: inMemoryPersistence });
    connectAuthEmulator(auth, `http://${config.emulators.auth.host}:${config.emulators.auth.port}`, { disableWarnings: true });
    client = getDatabase(app, DATABASE_URL);
    connectDatabaseEmulator(client, config.emulators.database.host, config.emulators.database.port);
    const { user } = await createUserWithEmailAndPassword(auth, 'piloto-t03@example.invalid', 'Ficticio-T03-2026!');
    const token = await user.getIdToken();
    const titular = `buses/${BUS}/publicacionPiloto/uid`;
    await consoleWrite({
      [`pilotos/${user.uid}`]: { busId: BUS }, [titular]: user.uid,
      [MONTH_NAMES.slice(1)]: { 'id-opaco': row },
    });
    assert.ok((await get(ref(client, DAY))).exists());
    assert.ok((await get(ref(client, `/pilotos/${user.uid}`))).exists());
    assert.deepEqual((await get(ref(client, MONTH_NAMES))).val(), { 'id-opaco': row });
    await update(ref(client, TARGET), publication);

    await consoleWrite({ [titular]: null });
    assert.equal(auth.currentUser.uid, user.uid);
    assert.equal(await user.getIdToken(), token);
    await assertFails(get(ref(client, DAY)));
    await assertFails(get(ref(client, MONTH_NAMES)));
    await assertFails(get(ref(client, `/pilotos/${user.uid}`)));
    await assertFails(update(ref(client, TARGET), stop));
    await assertFails(writeLocation(db(LEGACY), BUS));

    await consoleWrite({ [titular]: SECOND });
    await writeLocation(db(SECOND), BUS);
    await assertFails(update(ref(client, TARGET), publication));
    assert.ok((await db().ref(TARGET).once('value')).exists());
  } finally {
    if (client) goOffline(client);
    try {
      if (auth?.currentUser) await signOut(auth);
    } finally {
      await deleteApp(app);
    }
  }
});

test('T03.9 - Multipath administrativo guarda asignación y directorio; la última fila deja el día ausente', async () => {
  const admin = db(ADMIN);
  const tech = db(TECH);
  const day = `/directorioPiloto/${BUS}/2026-11-26`;
  const source = 'asignaciones/asig-nueva';
  const projection = `${day.slice(1)}/asig-nueva`;
  const created = { ...assignment, fecha: '2026-11-26' };
  await admin.ref('/').update({ [source]: created, [projection]: row });
  assert.deepEqual((await admin.ref(source).once('value')).val(), created);
  assert.deepEqual((await tech.ref(day).once('value')).val(), { 'asig-nueva': row });
  await admin.ref('/').update({ [`${source}/activo`]: false, [projection]: null });
  assert.deepEqual((await admin.ref(source).once('value')).val(), { ...created, activo: false });
  assert.equal((await tech.ref(day).once('value')).exists(), false);
});

test('T03.10 - Si una ruta se deniega o falla la validación, no se guarda ninguna', async () => {
  const admin = db(ADMIN);
  const writes = { 'asignaciones/asig-1/activo': false, [`${DAY.slice(1)}/asig-1`]: null };
  await assertFails(admin.ref('/').update({ ...writes, [`pilotos/${TECH}`]: null }));
  await assertFails(admin.ref('/').update({ ...writes, [`${DAY.slice(1)}/invalida`]: { ...row, dni: DNI } }));
  assert.deepEqual((await admin.ref('/asignaciones/asig-1').once('value')).val(), assignment);
  assert.deepEqual((await admin.ref(DAY).once('value')).val(), { 'asig-1': row });
});

test('T03.11 - Las reglas admiten actualizar ambas proyecciones de un conflicto en un único guardado', async () => {
  const admin = db(ADMIN);
  const otherDay = `/directorioPiloto/TEC-202/${TODAY}`;
  await consoleWrite({
    'asignaciones/asig-2': { ...assignment, busId: 'TEC-202' },
    [`${DAY.slice(1)}/asig-1`]: null,
    [`${otherDay.slice(1)}/asig-2`]: row,
  });
  // Se entrega al emulador el resultado del recálculo; T04 implementará ese cálculo.
  await admin.ref('/').update({
    'asignaciones/asig-2/activo': false,
    [`${otherDay.slice(1)}/asig-2`]: null,
    [`${DAY.slice(1)}/asig-1`]: row,
  });
  assert.deepEqual((await db(TECH).ref(DAY).once('value')).val(), { 'asig-1': row });
  assert.deepEqual((await db(OTHER).ref(otherDay).once('value')).val(), {
    'asig-ajena': { nombreVisible: 'Otro Nombre' },
  });
  assert.equal((await admin.ref('/asignaciones/asig-2/activo').once('value')).val(), false);
});

test('T03.12 - El cliente administrativo solo escribe las formas acordadas para modo y directorio', async () => {
  const admin = db(ADMIN);
  const mode = admin.ref(`/buses/${BUS}/publicacionPiloto`);
  for (const invalid of [{ uid: TECH }, { modo: 'compartido' }, { modo: 'legado', uid: TECH },
    { modo: 'tecnico', uid: 1 }, { modo: 'tecnico', uid: TECH, activo: true }]) {
    await assertFails(mode.set(invalid));
  }
  await assertFails(mode.set({ modo: 'tecnico' }));
  await mode.set({ modo: 'tecnico', uid: TECH });
  await assertFails(admin.ref(`/directorioPiloto/${BUS}/no-es-fecha`).set({ asig: row }));
  for (const invalid of [1, { nombreVisible: 1 }, { nombreVisible: '' }, { ...row, desde: 1 }]) {
    await assertFails(admin.ref(`${DAY}/asig-1`).set(invalid));
  }
});

test('T03.13 - La cuenta técnica conserva únicamente los permisos genéricos vigentes de usuario y feedback', async () => {
  const tech = db(TECH);
  const profile = tech.ref(`/usuarios/${TECH}`);
  await profile.set({ nombre: 'Cuenta ficticia' });
  assert.deepEqual((await profile.once('value')).val(), { nombre: 'Cuenta ficticia' });
  await assertFails(tech.ref(`/usuarios/${STUDENT}`).once('value'));
  await assertFails(tech.ref(`/usuarios/${STUDENT}`).set({ nombre: 'Otro' }));
  const comment = tech.ref('/comentarios/comentario-tecnico');
  await comment.set({ uid: TECH, rating: 5 });
  await assertFails(comment.once('value'));
  await assertFails(comment.update({ rating: 4 }));
  await assertFails(tech.ref('/comentarios/comentario-ajeno').set({ uid: STUDENT, rating: 5 }));
});

test('R01.1 - Solo CENTRAL administra la programación; PILOTO lee nombres de un mes concreto', async () => {
  const admin = db(ADMIN);
  await admin.ref(PROGRAM).set(program);
  await admin.ref(MONTH_NAMES).set({ 'id-opaco': row });
  assert.deepEqual((await admin.ref(PROGRAM).once('value')).val(), program);
  assert.deepEqual((await admin.ref(MONTH_DIRECTORY).once('value')).val(), { [MONTH]: { 'id-opaco': row } });
  assert.deepEqual((await db(TECH).ref(MONTH_NAMES).once('value')).val(), { 'id-opaco': row });
  assert.equal((await db(TECH).ref(`${MONTH_DIRECTORY}/2026-12`).once('value')).exists(), false);
  await assertFails(db(TECH).ref(`${MONTH_DIRECTORY}/2026-13`).once('value'));
  await assertFails(db(TECH).ref(MONTH_DIRECTORY).once('value'));
  for (const uid of [undefined, STUDENT, LEGACY, SECOND, TECH]) {
    const client = db(uid);
    await assertFails(client.ref(PROGRAM).once('value'));
    await assertFails(client.ref(PROGRAM).set(program));
    await assertFails(client.ref(MONTH_NAMES).set({ 'id-opaco': row }));
    if (uid !== TECH) await assertFails(client.ref(MONTH_NAMES).once('value'));
  }
});

test('R01.2 - Guardado mensual multipath valida ambos formatos y revierte el conjunto si uno falla', async () => {
  const admin = db(ADMIN);
  const names = { 'id-opaco': row };
  const save = (source, projection) => admin.ref('/').update({
    [PROGRAM.slice(1)]: source, [MONTH_NAMES.slice(1)]: projection,
  });
  await save(program, names);
  const nextProgram = { ...program, busPrevistoId: BUS };
  const nextNames = { 'nuevo-id': { nombreVisible: 'Otro Nombre' } };
  await assertFails(save(nextProgram, { 'nuevo-id': { ...row, dni: DNI } }));
  await assertFails(save({ ...nextProgram, conductores: { [DNI]: false } }, nextNames));
  assert.deepEqual((await admin.ref(PROGRAM).once('value')).val(), program);
  assert.deepEqual((await db(TECH).ref(MONTH_NAMES).once('value')).val(), names);
  await save(nextProgram, nextNames);
  assert.deepEqual((await admin.ref(PROGRAM).once('value')).val(), nextProgram);
  assert.deepEqual((await db(TECH).ref(MONTH_NAMES).once('value')).val(), nextNames);
  await assertFails(admin.ref(`${PROGRAM}/busPrevistoId`).remove());
  await assertFails(admin.ref(PROGRAM).set({ ...program, turno: 'mañana' }));
  await assertFails(admin.ref(PROGRAM).set({ ...program, busPrevistoId: 'buses/otra' }));
  await assertFails(admin.ref(`${MONTH_NAMES}/nuevo-id`).set({ nombreVisible: '   ' }));
  await assertFails(admin.ref('/programacionMensual/2026-00').set(program));
  await assertFails(admin.ref(`${MONTH_DIRECTORY}/2026-13`).set(names));
  await save({ busPrevistoId: BUS }, null);
  assert.equal((await db(TECH).ref(MONTH_NAMES).once('value')).exists(), false);
});

test('R01.3 - CENTRAL transfiere el bus, mantiene la programación y la publicación cambia de placa', async () => {
  const admin = db(ADMIN);
  const tech = db(TECH);
  const destination = 'LEG-102';
  await admin.ref(PROGRAM).set({ ...program, busPrevistoId: BUS });
  await assertFails(admin.ref('/pilotos').once('value'));
  assert.deepEqual((await admin.ref(pilotPath(TECH)).once('value')).val(), { busId: BUS });
  await writeLocation(tech, BUS);
  await writeLocation(tech, BUS, stop);
  await admin.ref('/').update(transfer(destination));
  assert.deepEqual((await tech.ref(pilotPath(TECH)).once('value')).val(), { busId: destination });
  assert.deepEqual((await admin.ref(publicationPath(BUS)).once('value')).val(), { modo: 'tecnico' });
  assert.deepEqual((await admin.ref(publicationPath(destination)).once('value')).val(), { modo: 'tecnico', uid: TECH });
  assert.equal((await admin.ref(`${PROGRAM}/busPrevistoId`).once('value')).val(), BUS);
  await assertFails(writeLocation(tech, BUS));
  await assertFails(writeLocation(tech, BUS, stop));
  await assertFails(writeLocation(db(LEGACY), BUS));
  await assertFails(admin.ref(publicationPath(BUS)).set({ modo: 'legado' }));
  await writeLocation(tech, destination);
  assert.deepEqual((await db().ref(`${LOCATION}/${destination}`).once('value')).val(), publication);
  await writeLocation(tech, destination, stop);
  assert.deepEqual((await db().ref(`${LOCATION}/${destination}`).once('value')).val(), { ...publication, ...stop });
  await assertFails(writeLocation(db(LEGACY), destination));
  await writeLocation(db(LEGACY), PLANNED_BUS);
  await admin.ref('/').update({
    [`${pilotPath(TECH).slice(1)}/busId`]: BUS,
    [`${publicationPath(destination).slice(1)}/uid`]: null,
    [publicationPath(BUS).slice(1)]: { modo: 'tecnico', uid: TECH },
  });
  assert.deepEqual((await tech.ref(pilotPath(TECH)).once('value')).val(), { busId: BUS });
});

test('R01.4 - Rechaza transferencias parciales, sustitución de otro titular y borrados del vínculo', async () => {
  const admin = db(ADMIN);
  const sourceKey = publicationPath(BUS).slice(1);
  const changes = transfer('SIN-TITULAR');
  const entries = Object.entries(changes);
  for (const key of Object.keys(changes)) {
    await assertFails(admin.ref('/').update(Object.fromEntries(entries.filter(([path]) => path !== key))));
    await assertFails(admin.ref('/').update({ [key]: changes[key] }));
  }
  for (const values of [
    transfer('TEC-202'), transfer('NO-REGISTRADO'),
    { ...changes, [sourceKey]: { modo: 'legado' } },
    { ...changes, [sourceKey]: null },
    { ...Object.fromEntries(entries.filter(([path]) => path !== sourceKey)), [`buses/${BUS}`]: null },
  ]) await assertFails(admin.ref('/').update(values));
  await assertFails(admin.ref(`${publicationPath(BUS)}/uid`).remove());
  await assertFails(admin.ref(pilotPath(TECH)).remove());
  await assertFails(admin.ref(`${pilotPath(TECH)}/busId`).remove());
  await assertFails(admin.ref('/buses').remove());
  await assertFails(db(TECH).ref('/').update(changes));
  assert.deepEqual((await admin.ref(pilotPath(TECH)).once('value')).val(), { busId: BUS });
  assert.deepEqual((await admin.ref(publicationPath(BUS)).once('value')).val(), { modo: 'tecnico', uid: TECH });
  assert.deepEqual((await admin.ref(publicationPath('SIN-TITULAR')).once('value')).val(), { modo: 'tecnico' });
  assert.deepEqual((await admin.ref(publicationPath('TEC-202')).once('value')).val(), { modo: 'tecnico', uid: OTHER });
});

test('R01.5 - CENTRAL conserva el CRUD por placa, sin aprovisionar ni reactivar dispositivos', async () => {
  const admin = db(ADMIN);
  const values = { 'buses/CRUD-101': { activo: true }, 'ubicacion_buses/CRUD-101': stop };
  await admin.ref('/').update(values);
  await admin.ref('/buses/CRUD-101/activo').set(false);
  await admin.ref(`/buses/${BUS}/activo`).set(false);
  await assertFails(admin.ref('/').update({
    [`${pilotPath(STUDENT).slice(1)}/busId`]: 'CRUD-101',
    [publicationPath('CRUD-101').slice(1)]: { modo: 'tecnico', uid: STUDENT },
  }));
  await consoleWrite({ [`${publicationPath(BUS).slice(1)}/uid`]: null });
  await assertFails(admin.ref('/').update(transfer('CRUD-101')));
  await assertFails(admin.ref(`${publicationPath(BUS)}/uid`).set(TECH));
  assert.equal((await admin.ref(pilotPath(STUDENT)).once('value')).exists(), false);
  assert.deepEqual((await admin.ref(pilotPath(TECH)).once('value')).val(), { busId: BUS });
  await admin.ref('/').update(Object.fromEntries(Object.keys(values).map(key => [key, null])));
  assert.equal((await admin.ref('/buses/CRUD-101').once('value')).exists(), false);
});
