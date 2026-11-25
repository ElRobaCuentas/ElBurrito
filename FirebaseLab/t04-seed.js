import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from 'firebase/auth';
import { ref, set } from 'firebase/database';
import { checkEmulators, DATABASE_URL, loadConfiguration, PILOTO_RULES_FILE, R01_RULES_FILE, R03_RULES_FILE, PROJECT_ID } from './lab.js';
import { getLimaDateString } from '../AdminWeb/src/shared/utils/date.ts';
import { T04_AUTH_URL, T04_FIREBASE_CONFIG } from '../AdminWeb/src/shared/config/t04Emulators.ts';

const config = await loadConfiguration();
await checkEmulators(config);
assert.equal(T04_FIREBASE_CONFIG.databaseURL, DATABASE_URL);
assert.equal(T04_AUTH_URL, `http://${config.emulators.auth.host}:${config.emulators.auth.port}`);
const r02 = process.argv[2] === 'r02';
const r03 = process.argv[2] === 'r03';
assert.ok(process.argv.length === 2 || (process.argv.length === 3 && (r02 || r03)));
const rules = await readFile(r03 ? R03_RULES_FILE : r02 ? R01_RULES_FILE : PILOTO_RULES_FILE, 'utf8');
if (!r02 && !r03) assert.equal(createHash('sha256').update(rules).digest('hex').toUpperCase(),
  '5026E145273162185B8A3512503C572AA3C7523644C614AC00F5F759E538A1DA');

const environment = await initializeTestEnvironment({
  projectId: PROJECT_ID, database: { ...config.emulators.database, rules },
});
const app = initializeApp(T04_FIREBASE_CONFIG, 't04-seed');
const auth = getAuth(app);
connectAuthEmulator(auth, T04_AUTH_URL);
try {
  const { user } = await createUserWithEmailAndPassword(auth, '90000004@admin.com', 'T04-Admin-Local!');
  const pilot = r03 ? (await createUserWithEmailAndPassword(auth, 'piloto@burrito.invalid', 'Piloto-Lab-2026!')).user : null;
  const now = Date.now();
  const today = getLimaDateString(new Date(now));
  const tomorrow = getLimaDateString(new Date(now + 86400000));
  const yesterday = getLimaDateString(new Date(now - 86400000));
  const assignment = (choferId, busId, fecha) => ({ choferId, busId, fecha, activo: true });
  await environment.withSecurityRulesDisabled(async context => {
    await set(ref(context.database(DATABASE_URL)), {
      administradores: { [user.uid]: { dni: '90000004', nombres: 'Admin', apellidos: 'T04' } },
      choferes: {
        '34000001': { nombre: 'Ana', apellidos: 'Quispe', activo: true },
        '34000002': { nombre: 'Bruno', apellidos: 'Rojas', activo: true },
        '34000003': { nombre: 'Celia', apellidos: 'Vega', activo: true },
        '34000004': { nombre: 'Diego', apellidos: 'Paz', activo: false },
      },
      buses: {
        'T04-101': { activo: true, publicacionPiloto: r02 ? { modo: 'tecnico', uid: 'piloto-ficticio' } : { modo: 'legado' } },
        'T04-202': { activo: true, publicacionPiloto: { modo: 'legado' } },
        ...(r03 ? { 'EAP-439': { activo: true, publicacionPiloto: { modo: 'legado' } } } : {}),
      },
      ...(r02 ? {
        pilotos: { 'piloto-ficticio': { busId: 'T04-101' } },
        ubicacion_buses: { 'T04-101': { isActive: false }, 'T04-202': { isActive: false } },
      } : {}),
      ...(r03 ? {
        busOperativo: 'EAP-439',
        pilotos: { [pilot.uid]: true },
        ubicacion_buses: { 'EAP-439': { isActive: false }, 'T04-101': { isActive: false }, 'T04-202': { isActive: false } },
      } : {}),
      asignaciones: {
        'ana-hoy': assignment('34000001', 'T04-101', today),
        'celia-conflicto-a': assignment('34000003', 'T04-101', tomorrow),
        'celia-conflicto-b': assignment('34000003', 'T04-202', tomorrow),
        'sin-perfil': assignment('34000009', 'T04-101', tomorrow),
        'diego-inactivo': assignment('34000004', 'T04-202', tomorrow),
        'ana-historica': assignment('34000001', 'T04-101', yesterday),
      },
      directorioPiloto: {
        'T04-101': { [yesterday]: { 'ana-historica': { nombreVisible: 'Ana Histórica' } } },
        'T04-202': { [tomorrow]: { obsoleta: { nombreVisible: 'Entrada obsoleta' } } },
      },
    });
  });
  console.log(`${r03 ? 'R03' : r02 ? 'R02' : 'T04'}: datos ficticios listos. Lima: hoy ${today}; mañana ${tomorrow}; histórico ${yesterday}.`);
  console.log('CENTRAL: DNI 90000004 / T04-Admin-Local!');
  if (pilot) console.log(`PILOTO: piloto@burrito.invalid / Piloto-Lab-2026! (UID: ${pilot.uid})`);
} finally {
  await deleteApp(app);
  await environment.cleanup();
}
