import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { get, ref, update } from 'firebase/database';
import { createMonthlyScheduleWriter } from '../src/features/admin/services/monthlySchedule.ts';
import { openT04Admin } from '../scripts/t04-session.ts';

let session: Awaited<ReturnType<typeof openT04Admin>>;
let save: ReturnType<typeof createMonthlyScheduleWriter>;
const read = async (path: string) => (await get(ref(session.db, path))).val();
const ana = '34000001';
const bruno = '34000002';
before(async () => {
  session = await openT04Admin('r02');
  save = createMonthlyScheduleWriter(session.db, () => session.auth.currentUser?.uid);
});
after(async () => { await session?.close(); });

test('create, edit and isolate months without changing technical links or locations', async () => {
  const before = await Promise.all(['pilotos/piloto-ficticio', 'ubicacion_buses', 'buses'].map(read));
  await save('2026-11', 'T04-101', [ana, bruno]);
  assert.deepEqual(await read('programacionMensual/2026-11'), { busPrevistoId: 'T04-101', conductores: { [ana]: true, [bruno]: true } });
  const names = await read('directorioMensualPiloto/2026-11');
  assert.deepEqual(Object.values(names).map((row: unknown) => (row as { nombreVisible: string }).nombreVisible).sort(), ['Ana Quispe', 'Bruno Rojas']);
  assert.ok(Object.keys(names).every(key => key !== ana && key !== bruno));
  await save('2026-12', 'T04-202', [bruno]);
  const december = await read('directorioMensualPiloto/2026-12');
  await save('2026-11', 'T04-202', [ana]);
  assert.deepEqual(await read('programacionMensual/2026-11'), { busPrevistoId: 'T04-202', conductores: { [ana]: true } });
  assert.deepEqual(await read('directorioMensualPiloto/2026-12'), december);
  assert.deepEqual(await Promise.all(['pilotos/piloto-ficticio', 'ubicacion_buses', 'buses'].map(read)), before);
});

test('empty selection deletes the projection; missing drivers leave both paths unchanged', async () => {
  const previous = await read('programacionMensual/2026-11');
  const names = await read('directorioMensualPiloto/2026-11');
  await assert.rejects(save('2026-11', 'T04-101', ['34000099']), /registrado/);
  assert.deepEqual(await read('programacionMensual/2026-11'), previous);
  assert.deepEqual(await read('directorioMensualPiloto/2026-11'), names);
  await assert.rejects(update(ref(session.db), {
    'programacionMensual/2026-11': { busPrevistoId: 'T04-101' },
    'directorioMensualPiloto/2026-11': { invalid: { nombreVisible: 'Ana', dni: ana } },
  }), /permission.denied/i);
  assert.deepEqual(await read('programacionMensual/2026-11'), previous);
  assert.deepEqual(await read('directorioMensualPiloto/2026-11'), names);
  await save('2026-11', 'T04-101', []);
  assert.deepEqual(await read('programacionMensual/2026-11'), { busPrevistoId: 'T04-101' });
  assert.equal(await read('directorioMensualPiloto/2026-11'), null);
});

test('registered inactive drivers can be scheduled', async () => {
  await save('2027-01', 'T04-101', ['34000004']);
  assert.deepEqual(await read('programacionMensual/2027-01'), { busPrevistoId: 'T04-101', conductores: { '34000004': true } });
  assert.deepEqual(Object.values(await read('directorioMensualPiloto/2027-01')), [{ nombreVisible: 'Diego Paz' }]);
});

test('profile edits do not rewrite saved names until the month is saved again', async () => {
  const before = await read('directorioMensualPiloto/2026-12');
  await update(ref(session.db, `choferes/${bruno}`), { nombre: 'Bruno Nuevo' });
  assert.deepEqual(await read('directorioMensualPiloto/2026-12'), before);
  await save('2026-12', 'T04-202', [bruno]);
  assert.deepEqual(Object.values(await read('directorioMensualPiloto/2026-12')), [{ nombreVisible: 'Bruno Nuevo Rojas' }]);
});
