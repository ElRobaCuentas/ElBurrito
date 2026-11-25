import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { get, ref, update } from 'firebase/database';
import { createPilotDirectoryWriter } from '../src/features/admin/services/pilotDirectoryWriter.ts';
import { getLimaDateString } from '../src/shared/utils/date.ts';
import { openT04Admin } from '../scripts/t04-session.ts';

let session: Awaited<ReturnType<typeof openT04Admin>>;
let writer: ReturnType<typeof createPilotDirectoryWriter>;
const now = new Date();
const today = getLimaDateString(now);
const dateOffset = (days: number) => getLimaDateString(new Date(now.getTime() + days * 86400000));
const tomorrow = dateOffset(1);
const yesterday = dateOffset(-1);
const busA = 'T04-101';
const busB = 'T04-202';
const ana = '34000001';
const bruno = '34000002';
const diego = '34000004';
const read = async (path: string) => (await get(ref(session.db, path))).val();
const day = (bus: string, date: string) => `directorioPiloto/${bus}/${date}`;

before(async () => {
  session = await openT04Admin();
  writer = createPilotDirectoryWriter(session.db, () => session.auth.currentUser?.uid, () => now);
});
after(async () => { await session?.close(); });

test('rebuild removes stale projected data, reports conflicts and keeps sources unchanged', async () => {
  const original = await Promise.all(['asignaciones', 'choferes', 'buses'].map(read));
  const report = await writer.rebuild();
  assert.equal(report.upsertedDays, 1);
  assert.equal(report.removedDays, 1);
  assert.ok(report.issues.some(issue => issue.kind === 'conflict' && issue.ids.length === 2));
  assert.ok(report.issues.some(issue => issue.kind === 'missing-driver' && issue.ids.includes('sin-perfil')));
  assert.deepEqual(await read(day(busA, today)), { 'ana-hoy': { nombreVisible: 'Ana Quispe' } });
  assert.equal(await read(day(busB, tomorrow)), null);
  assert.deepEqual(await read(day(busA, yesterday)), { 'ana-historica': { nombreVisible: 'Ana Histórica' } });
  assert.deepEqual(await Promise.all(['asignaciones', 'choferes', 'buses'].map(read)), original);
  assert.deepEqual(await writer.rebuild(), { ...report, upsertedDays: 0, removedDays: 0 });
});

test('queued creates enforce per-driver/day exclusion and support shared buses and future dates', async () => {
  const [first, duplicate, future] = await Promise.allSettled([
    writer.createAssignment(bruno, busA, today), writer.createAssignment(bruno, busB, today),
    writer.createAssignment(bruno, busB, tomorrow),
  ]);
  assert.equal(first.status, 'fulfilled');
  assert.equal(duplicate.status, 'rejected');
  if (duplicate.status === 'rejected') assert.match(duplicate.reason.message, /ya tiene un bus asignado/);
  assert.equal(future.status, 'fulfilled');
  const assignments = await read('asignaciones');
  const id = Object.keys(assignments).find(id => assignments[id].choferId === bruno && assignments[id].fecha === today)!;
  assert.deepEqual(Object.keys(assignments[id]).sort(), ['activo', 'busId', 'choferId', 'createdAt', 'createdBy', 'fecha']);
  assert.deepEqual(await read(day(busA, today)), {
    'ana-hoy': { nombreVisible: 'Ana Quispe' }, [id]: { nombreVisible: 'Bruno Rojas' },
  });
  assert.deepEqual(Object.values(await read(day(busB, tomorrow))), [{ nombreVisible: 'Bruno Rojas' }]);
  assert.equal(await read(day(busB, today)), null);
});

test('rename, deactivate and reactivate change present/future names without editing assignments or history', async () => {
  await writer.createAssignment(ana, busB, tomorrow);
  const original = await read('asignaciones');
  await writer.updateDriver(ana, { nombre: ' Ana María ', apellidos: ' Ramos ' });
  assert.deepEqual(await read(`${day(busA, today)}/ana-hoy`), { nombreVisible: 'Ana María Ramos' });
  assert.ok(Object.values(await read(day(busB, tomorrow))).some((row) =>
    (row as { nombreVisible: string }).nombreVisible === 'Ana María Ramos'));
  await writer.updateDriver(ana, { activo: false });
  assert.equal(await read(`${day(busA, today)}/ana-hoy`), null);
  assert.deepEqual(Object.values(await read(day(busB, tomorrow))), [{ nombreVisible: 'Bruno Rojas' }]);
  await writer.updateDriver(ana, { activo: true });
  await writer.updateDriver(diego, { activo: true });
  assert.deepEqual(await read(`${day(busA, today)}/ana-hoy`), { nombreVisible: 'Ana María Ramos' });
  assert.deepEqual(await read(`${day(busB, tomorrow)}/diego-inactivo`), { nombreVisible: 'Diego Paz' });
  assert.deepEqual(await read(`${day(busA, yesterday)}/ana-historica`), { nombreVisible: 'Ana Histórica' });
  assert.deepEqual(await read('asignaciones'), original);
});

test('cancelling a conflict restores the other bus; cancelling its final row removes the day', async () => {
  await writer.cancelAssignment('celia-conflicto-b');
  assert.deepEqual(await read(day(busA, tomorrow)), { 'celia-conflicto-a': { nombreVisible: 'Celia Vega' } });
  assert.equal(await read(`${day(busB, tomorrow)}/celia-conflicto-b`), null);
  await writer.cancelAssignment('celia-conflicto-a');
  assert.equal(await read(day(busA, tomorrow)), null);
  assert.deepEqual(await read('asignaciones/celia-conflicto-a'), {
    choferId: '34000003', busId: busA, fecha: tomorrow, activo: false,
  });
});

test('creating a missing bus/profile makes existing assignments eligible and preserves the bus-delete guard', async () => {
  const date = dateOffset(2);
  await writer.createAssignment(bruno, 'T04-303', date);
  await writer.createAssignment('34000009', 'T04-303', date);
  assert.equal(await read(day('T04-303', date)), null);
  await writer.createBus('T04-303');
  await writer.createDriver('34000009', { nombre: 'Eva', apellidos: 'Luna' }, async () => 'demo-driver-9');
  assert.deepEqual(Object.values(await read(day('T04-303', date))).map(row => (row as { nombreVisible: string }).nombreVisible).sort(),
    ['Bruno Rojas', 'Eva Luna']);
  assert.equal(await read('choferes/34000009/uid'), 'demo-driver-9');
  assert.deepEqual(await read('ubicacion_buses/T04-303'), { isActive: false });
  await assert.rejects(writer.deleteBus('T04-303'), /asignaciones activas/);
});

test('T03 rejects an invalid directory entry without applying the origin mutation', async () => {
  const saved = await read('asignaciones/ana-hoy');
  const directory = await read(day(busA, today));
  await assert.rejects(update(ref(session.db), {
    'asignaciones/ana-hoy/activo': false,
    [`${day(busA, today)}/ana-hoy`]: { nombreVisible: 'Ana', extra: true },
  }), /permission.denied/i);
  assert.deepEqual(await read('asignaciones/ana-hoy'), saved);
  assert.deepEqual(await read(day(busA, today)), directory);
});

test('confirmed directory persists independently of the client session', async () => {
  const expected = await read('directorioPiloto');
  assert.ok(expected[busA][today]);
  await session.close();
  session = await openT04Admin();
  assert.deepEqual(await read('directorioPiloto'), expected);
});
