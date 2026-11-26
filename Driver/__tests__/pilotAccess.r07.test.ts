import { readPilotAccess } from '../src/services/pilotAccess';

jest.mock('@react-native-firebase/app', () => ({
  getApp: () => ({options: {databaseURL: 'https://example.invalid'}}),
}));
jest.mock('@react-native-firebase/auth', () => ({}));
jest.mock('@react-native-firebase/database', () => ({}));

const user = {uid: 'pilot', getIdToken: jest.fn().mockResolvedValue('fixture')};
const response = (status: number, value: unknown) => ({status, json: async () => value}) as Response;
const denied = () => response(401, {error: 'Permission denied'});

afterEach(() => jest.restoreAllMocks());

it.each(['EAP-439', null, 'EAP-439/ruta', '  '])('valida los datos devueltos por R03: %p', async value => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(denied()).mockResolvedValueOnce(response(200, value));
  await expect(readPilotAccess(user)).resolves.toEqual({status: 'authorized', busId: value === 'EAP-439' ? value : null});
});

it('distingue cuenta administrativa y denegación explícita aunque falle la otra lectura', async () => {
  const fetch = jest.spyOn(globalThis, 'fetch');
  fetch.mockResolvedValueOnce(response(200, true)).mockRejectedValueOnce(new Error('network'));
  await expect(readPilotAccess(user)).resolves.toEqual({status: 'denied'});
  fetch.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(denied());
  await expect(readPilotAccess(user)).resolves.toEqual({status: 'denied'});
  fetch.mockRejectedValueOnce(new Error('network')).mockResolvedValueOnce(response(200, null));
  await expect(readPilotAccess(user)).resolves.toEqual({status: 'unavailable', invalidBus: true});
});
