import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isValidMonth, partitionScheduledDrivers } from '../src/features/admin/services/monthlySchedule.ts';
import { getLimaDateString } from '../src/shared/utils/date.ts';

test('month validation and Lima calendar at the UTC month boundary', () => {
  assert.equal(getLimaDateString(new Date('2026-12-01T02:00:00Z')).slice(0, 7), '2026-11');
  for (const value of ['2026-01', '2026-12']) assert.equal(isValidMonth(value), true);
  for (const value of ['', '2026-00', '2026-13', '2026-1', '2026-01-01']) assert.equal(isValidMonth(value), false);
});

test('monthly selection offers only active drivers while preserving saved inactive drivers', () => {
  const drivers = [{ dni: '11111111', activo: true }, { dni: '22222222', activo: false },
    { dni: '33333333', activo: false }];
  const selected = ['11111111', '22222222'];
  const result = partitionScheduledDrivers(drivers, selected);
  assert.deepEqual(result.available.map(driver => driver.dni), ['11111111']);
  assert.deepEqual(result.previouslySelected.map(driver => driver.dni), ['22222222']);
  assert.deepEqual(selected, ['11111111', '22222222']);
  assert.deepEqual(partitionScheduledDrivers(drivers, []).previouslySelected, []);
});
