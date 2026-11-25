import assert from 'node:assert/strict';
import test from 'node:test';
import { planPilotDirectory } from '../src/features/admin/services/pilotDirectory.ts';
import { getLimaDateString } from '../src/shared/utils/date.ts';

const today = '2026-11-24';
const tomorrow = '2026-11-25';
const ana = '00000001';
const bruno = '00000002';
const sources = () => ({
  drivers: {
    [ana]: { nombre: '  Ana ', apellidos: ' Quispe ', activo: true, uid: 'not-in-directory' },
    [bruno]: { nombre: 'Bruno', apellidos: 'Rojas', activo: true },
  },
  buses: { A: { activo: true }, B: { activo: false } },
});
const row = (choferId: string, busId: string, fecha = today, activo = true) => ({ choferId, busId, fecha, activo });

test('projects assignments by bus and Lima calendar date, with name only', () => {
  const cutoff = getLimaDateString(new Date('2026-11-25T03:00:00Z'));
  assert.equal(cutoff, today);
  const data = {
    ...sources(), assignments: {
      historical: row(ana, 'A', '2026-11-23'),
      a: { ...row(ana, 'A'), horaInicio: 1, createdBy: 'admin' }, b: row(bruno, 'A'),
      c: row(ana, 'B', tomorrow), d: row(bruno, 'A', tomorrow),
    },
  };
  assert.deepEqual(planPilotDirectory(data, null, cutoff).updates, {
    [`directorioPiloto/A/${today}`]: { a: { nombreVisible: 'Ana Quispe' }, b: { nombreVisible: 'Bruno Rojas' } },
    [`directorioPiloto/B/${tomorrow}`]: { c: { nombreVisible: 'Ana Quispe' } },
    [`directorioPiloto/A/${tomorrow}`]: { d: { nombreVisible: 'Bruno Rojas' } },
  });
});

test('reports invalid records and excludes every side of a conflict even with a missing bus', () => {
  const data = {
    ...sources(),
    drivers: {
      ...sources().drivers, '00000003': { nombre: '', apellidos: 'Paz', activo: true },
      '00000004': { nombre: 'Luz', apellidos: 'Paz', activo: false },
    },
    assignments: {
      left: row(ana, 'A'), right: row(ana, 'MISSING'),
      sameBus1: row(bruno, 'B'), sameBus2: row(bruno, 'B'),
      invalid: row(ana, 'A', '2026-11-31'), noProfile: row('00000005', 'B'),
      badName: row('00000003', 'B'), inactive: row('00000004', 'A'),
      cancelled: row(bruno, 'A', tomorrow, false),
    },
  };
  const plan = planPilotDirectory(data, null, today);
  assert.deepEqual(plan.updates, {});
  assert.deepEqual(plan.issues.filter(issue => issue.kind === 'conflict').map(issue => issue.ids), [
    ['left', 'right'], ['sameBus1', 'sameBus2'],
  ]);
  for (const [kind, id] of [['invalid-assignment', 'invalid'], ['missing-driver', 'noProfile'],
    ['invalid-driver', 'badName'], ['missing-bus', 'right']]) {
    assert.ok(plan.issues.some(issue => issue.kind === kind && issue.ids.includes(id)));
  }
});

test('reconciles changed days only, removes stale rows and preserves past or unselected days', () => {
  const data = { ...sources(), assignments: { id: row(ana, 'A') } };
  const canonical = { id: { nombreVisible: 'Ana Quispe' } };
  const current = {
    A: {
      [today]: { id: { nombreVisible: 'Ana Quispe', extra: true } },
      '2026-11-23': { past: { nombreVisible: 'Historical' } },
      [tomorrow]: { stale: { nombreVisible: 'Stale' } },
    },
    B: { [today]: { orphan: { nombreVisible: 'Orphan' } } },
  };
  assert.deepEqual(planPilotDirectory(data, current, today, new Set([today])).updates, {
    [`directorioPiloto/A/${today}`]: canonical, [`directorioPiloto/B/${today}`]: null,
  });
  assert.deepEqual(planPilotDirectory(data, { A: { [today]: canonical } }, today).updates, {});
});
