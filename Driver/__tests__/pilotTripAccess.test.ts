import { createPilotTripAccess, getLimaDate } from '../src/services/pilotTripAccess';
import type { PilotAccess } from '../src/services/pilotAccess';

const pilot = {uid: 'pilot', getIdToken: jest.fn()};
const observe = () => {};
const unavailable: PilotAccess = {status: 'unavailable'};
const authorized: PilotAccess = {status: 'authorized', busId: 'EAP-439'};

it('solo respalda la última placa del mismo día de Lima tras una caída confirmada', async () => {
  let now = new Date('2027-01-01T04:59:59Z');
  const read = jest.fn().mockResolvedValueOnce(authorized).mockResolvedValue(unavailable);
  const gate = createPilotTripAccess(read, () => getLimaDate(now), pilot.uid);
  expect(getLimaDate(now)).toBe('2026-12-31');
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({busId: 'EAP-439', offline: false});
  gate.setConnection(false);
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({problem: 'unavailable'});
  gate.setConnection(true);
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({problem: 'unavailable'});
  gate.setConnection(false);
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({busId: 'EAP-439', offline: true});
  await expect(gate.resolveStart({...pilot, uid: 'other'}, observe)).resolves.toEqual({problem: 'denied'});
  now = new Date('2027-01-01T05:00:00Z');
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({problem: 'unavailable'});
});

it.each([
  [{status: 'authorized', busId: null}, 'invalid-bus'],
  [{status: 'unavailable', invalidBus: true}, 'invalid-bus'],
  [{status: 'denied'}, 'denied'],
] as const)('un dato negativo conocido (%o) invalida el respaldo', async (negative, problem) => {
  const read = jest.fn().mockResolvedValueOnce(authorized).mockResolvedValueOnce(negative).mockResolvedValue(unavailable);
  const gate = createPilotTripAccess(read);
  gate.setConnection(true);
  await gate.inspect(pilot, observe);
  gate.setConnection(false);
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({problem});
  await expect(gate.resolveStart(pilot, observe)).resolves.toEqual({problem: 'unavailable'});
});
