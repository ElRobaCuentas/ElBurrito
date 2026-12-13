import AsyncStorage from '@react-native-async-storage/async-storage';
import { selectPersonalizationResolved, useUserStore } from '../src/store/userStore';
import { useBusSkinStore } from '../src/store/busSkinStore';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@react-native-firebase/database', () => ({}));
jest.mock('../src/shared/config/firebase', () => ({
  firebaseAuth: {
    get currentUser() { return mockUser; },
    onAuthStateChanged: (callback: (user: Account | null) => void) => {
      mockAuthChanged = callback;
      return mockStopAuth;
    },
  },
  firebaseDatabase: { ref: (path: string) => mockRef(path) },
}));

type Account = { uid: string; email: string };
const a = { uid: 'account-a', email: 'a@example.invalid' };
const b = { uid: 'account-b', email: 'b@example.invalid' };
const PROFILE = 'burrito-confirmed-profile';
const LEGACY = 'burrito-user-storage';
const OMISSION_A = 'burrito-profile-omission:account-a';
let mockUser: Account | null;
let mockAuthChanged: (user: Account | null) => void;
let mockConnection: (snapshot: { val: () => boolean }) => void;
const mockStopAuth = jest.fn();
const mockStopConnection = jest.fn();
const mockRead = jest.fn();
const mockUpdate = jest.fn();
const mockRef = jest.fn((path: string) => path === '.info/connected' ? {
  on: (_event: string, callback: typeof mockConnection) => { mockConnection = callback; return callback; },
  off: mockStopConnection,
} : { once: mockRead, update: mockUpdate });

const state = useUserStore.getState;
const flush = async () => { for (let i = 0; i < 35; i++) await Promise.resolve(); };
const authChange = (user: Account | null) => { mockUser = user; mockAuthChanged(user); };
const connectionChange = (connected: boolean) => mockConnection({ val: () => connected });
const remote = (data: Record<string, unknown>) => ({ val: () => data });
const identity = (user: Account, name: string) => ({ uid: user.uid, email: user.email, name, preferences: {} });
const deferred = <T>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};

let stop: () => void;
beforeEach(async () => {
  jest.clearAllMocks();
  mockRead.mockReset();
  mockUpdate.mockReset().mockResolvedValue(undefined);
  mockUser = null;
  state().logout();
  await flush();
  await AsyncStorage.clear();
  stop = state().observeSession();
});

afterEach(() => stop());

it('restaura una sesión con copia confirmada sin red y la refresca al reconectar', async () => {
  await AsyncStorage.setItem(PROFILE, JSON.stringify({ uid: a.uid, name: 'Cuenta A', avatarPreferido: 'mujer-02' }));
  authChange(a);
  await flush();
  expect(state()).toMatchObject({ _hasHydrated: true, isLoggedIn: true, uuid: a.uid, avatar: 'mujer-02' });
  expect(mockRead).not.toHaveBeenCalled();

  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', avatar: 'ingeniero', avatarPreferido: 'silueta', facultadPreferida: 'odontologia' }));
  connectionChange(true);
  await flush();
  expect(state()).toMatchObject({ avatar: null, faculty: 'odontologia', nickname: null, profileStatus: 'confirmed' });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject({
    uid: a.uid, avatarPreferido: 'silueta', facultadPreferida: 'odontologia',
  });
});

it('conserva una facultad histórica excluida sin modificar la preferencia remota', async () => {
  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', facultadPreferida: 'farmacia-bioquimica' }));
  authChange(a);
  connectionChange(true);
  await flush();
  expect(state()).toMatchObject({ faculty: 'farmacia-bioquimica', profileStatus: 'confirmed' });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!).facultadPreferida).toBe('farmacia-bioquimica');
  expect(mockUpdate).not.toHaveBeenCalled();

  await state().savePreferences({ avatarPreferido: 'mujer-02' });
  await flush();
  expect(mockUpdate).toHaveBeenCalledWith({ avatarPreferido: 'mujer-02', apodoPreferido: null });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject({
    avatarPreferido: 'mujer-02',
    facultadPreferida: 'farmacia-bioquimica',
  });
});

it('rechaza guardar una facultad histórica como nueva selección', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));

  await expect(
    state().savePreferences({ facultadPreferida: 'farmacia-bioquimica' }),
  ).rejects.toThrow('Facultad no válida.');
  expect(mockUpdate).not.toHaveBeenCalled();
});

it.each(['silueta-masculina', 'silueta-femenina'] as const)('guarda y recupera %s sin alterar la facultad ni generar apodo', async avatarPreferido => {
  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', avatar: 'ingeniero', facultadPreferida: 'odontologia' }));
  authChange(a);
  connectionChange(true);
  await flush();
  expect(mockUpdate).not.toHaveBeenCalled();

  await state().savePreferences({ avatarPreferido });
  await flush();
  expect(mockUpdate).toHaveBeenCalledWith({ avatarPreferido });
  const savedCache = (await AsyncStorage.getItem(PROFILE))!;
  expect(JSON.parse(savedCache)).toMatchObject({ avatarPreferido, facultadPreferida: 'odontologia' });

  stop();
  state().logout();
  await flush();
  await AsyncStorage.setItem(PROFILE, savedCache);
  stop = state().observeSession();
  authChange(a);
  await flush();
  expect(state()).toMatchObject({ avatar: avatarPreferido, faculty: 'odontologia', nickname: null });

  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', avatarPreferido, facultadPreferida: 'odontologia' }));
  connectionChange(true);
  await flush();
  expect(state()).toMatchObject({ avatar: avatarPreferido, nickname: null, profileStatus: 'confirmed' });
  expect(mockUpdate).toHaveBeenCalledTimes(1);
});

it('no usa la copia ni la sesión legada de un UID distinto, y restaura del servidor sin copia', async () => {
  await AsyncStorage.setItem(PROFILE, JSON.stringify({ uid: a.uid, name: 'Cuenta A', avatarPreferido: 'mujer-02' }));
  await AsyncStorage.setItem(LEGACY, JSON.stringify({ state: { uuid: a.uid, username: 'Cuenta A', isLoggedIn: true } }));
  authChange(b);
  await flush();
  expect(state()).toMatchObject({ _hasHydrated: true, isLoggedIn: false, username: null, avatar: null });
  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta B', avatarPreferido: 'hombre-06' }));
  connectionChange(true);
  await flush();
  expect(mockRef).toHaveBeenCalledWith(`/usuarios/${b.uid}`);
  expect(state()).toMatchObject({ uuid: b.uid, avatar: 'hombre-06' });
});

it('Auth sin sesión invalida identidad y preferencias en disco incluso si el legado dice que inició sesión', async () => {
  await AsyncStorage.setItem(LEGACY, JSON.stringify({ state: { uuid: a.uid, isLoggedIn: true } }));
  await AsyncStorage.setItem(PROFILE, JSON.stringify({ uid: a.uid, name: 'Cuenta A' }));
  authChange(null);
  await flush();
  expect(state()).toMatchObject({ _hasHydrated: true, isLoggedIn: false });
  await expect(AsyncStorage.getItem(PROFILE)).resolves.toBeNull();
  await expect(AsyncStorage.getItem(LEGACY)).resolves.toBeNull();
});

it('limpia el perfil al cerrar sesión y conserva el icono del dispositivo', async () => {
  authChange(null);
  authChange(a);
  state().login(identity(a, 'Cuenta A'));
  await useBusSkinStore.getState().save('rojo');
  expect(state().isLoggedIn).toBe(true);

  state().logout();
  await flush();
  expect(state().isLoggedIn).toBe(false);
  await expect(AsyncStorage.getItem(PROFILE)).resolves.toBeNull();
  await expect(AsyncStorage.getItem('@burrito_bus_skin')).resolves.toBe('rojo');
  expect(useBusSkinStore.getState().skin).toBe('rojo');
});

it('conserva la última copia ante fallo de lectura y reintenta al recuperar la conexión', async () => {
  await AsyncStorage.setItem(PROFILE, JSON.stringify({ uid: a.uid, name: 'Cuenta A', avatarPreferido: 'mujer-02' }));
  mockRead.mockRejectedValueOnce(new Error('red'));
  authChange(a);
  connectionChange(true);
  await flush();
  expect(state()).toMatchObject({ profileStatus: 'unavailable', avatar: 'mujer-02', isLoggedIn: true });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!).avatarPreferido).toBe('mujer-02');

  connectionChange(false);
  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', avatarPreferido: 'mujer-03' }));
  connectionChange(true);
  await flush();
  expect(state()).toMatchObject({ profileStatus: 'confirmed', avatar: 'mujer-03' });
});

it('no bloquea la hidratación si el servidor no responde y descarta esa lectura al reconectar', async () => {
  const first = deferred<ReturnType<typeof remote>>();
  mockRead.mockReturnValueOnce(first.promise);
  await AsyncStorage.setItem(PROFILE, JSON.stringify({ uid: a.uid, name: 'Cuenta A' }));
  authChange(a);
  connectionChange(true);
  await flush();
  expect(state()).toMatchObject({ _hasHydrated: true, isLoggedIn: true, profileStatus: 'pending' });

  connectionChange(false);
  mockRead.mockResolvedValue(remote({ nombre: 'Actual', avatarPreferido: 'hombre-02' }));
  connectionChange(true);
  await flush();
  first.resolve(remote({ nombre: 'Desactualizado', avatarPreferido: 'hombre-01' }));
  await flush();
  expect(state()).toMatchObject({ username: 'Actual', avatar: 'hombre-02' });
});

it('libera la lectura tras el plazo aunque no haya caché y permite reintentar', async () => {
  jest.useFakeTimers();
  try {
    mockRead.mockReturnValueOnce(new Promise(() => {}));
    authChange(a);
    connectionChange(true);
    await flush();
    expect(state()).toMatchObject({ _hasHydrated: true, isLoggedIn: false, profileStatus: 'pending' });
    jest.advanceTimersByTime(5000);
    await flush();
    expect(state().profileStatus).toBe('unavailable');
    mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A' }));
    await state().refreshProfile();
    expect(state()).toMatchObject({ isLoggedIn: true, uuid: a.uid });
  } finally {
    jest.useRealTimers();
  }
});

it('guarda exclusivamente campos modificados y espera confirmación antes de actualizar la copia', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login({ ...identity(a, 'Cuenta A'), preferences: { avatarPreferido: 'mujer-02' } });
  const write = deferred<void>();
  mockUpdate.mockReturnValueOnce(write.promise);

  const saving = state().savePreferences({ avatarPreferido: 'mujer-02', facultadPreferida: 'odontologia' });
  await flush();
  expect(mockUpdate).toHaveBeenCalledWith({ facultadPreferida: 'odontologia', apodoPreferido: null });
  expect(state()).toMatchObject({ isSavingPreferences: true, faculty: null });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).not.toHaveProperty('facultadPreferida');

  write.resolve();
  await saving;
  await flush();
  expect(state()).toMatchObject({ isSavingPreferences: false, faculty: 'odontologia', nickname: 'Caza-muelas' });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject({ facultadPreferida: 'odontologia' });
});

it('preserva preferencias ante rechazo y evita encolar guardados sin conexión', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login({ ...identity(a, 'Cuenta A'), preferences: { avatarPreferido: 'mujer-02' } });
  mockUpdate.mockRejectedValueOnce(new Error('rechazado'));
  await expect(state().savePreferences({ avatarPreferido: 'silueta' })).rejects.toThrow('rechazado');
  connectionChange(false);
  await expect(state().savePreferences({ avatarPreferido: 'silueta' })).rejects.toThrow('Sin conexión');
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(state()).toMatchObject({ isSavingPreferences: false, avatar: 'mujer-02' });
});

it('guarda el nombre normalizado y espera la confirmación antes de actualizar la copia', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));
  const write = deferred<void>();
  mockUpdate.mockReturnValueOnce(write.promise);

  const saving = state().savePreferences({ nombre: '  Cuenta Nueva  ' });
  await flush();
  expect(mockUpdate).toHaveBeenCalledWith({ nombre: 'Cuenta Nueva' });
  expect(state()).toMatchObject({ username: 'Cuenta A', isSavingPreferences: true });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!).name).toBe('Cuenta A');

  write.resolve();
  await saving;
  await flush();
  expect(state()).toMatchObject({ username: 'Cuenta Nueva', isSavingPreferences: false, profileStatus: 'confirmed' });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!).name).toBe('Cuenta Nueva');
});

it('guarda nombre y preferencias en una única actualización', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login({ ...identity(a, 'Cuenta A'), preferences: { avatarPreferido: 'mujer-02' } });

  await state().savePreferences({ nombre: 'Ana María', avatarPreferido: 'hombre-01', facultadPreferida: 'odontologia' });
  await flush();
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledWith({
    nombre: 'Ana María',
    avatarPreferido: 'hombre-01',
    facultadPreferida: 'odontologia',
    apodoPreferido: null,
  });
  expect(state()).toMatchObject({ username: 'Ana María', avatar: 'hombre-01', faculty: 'odontologia' });
});

it('rechaza un nombre inválido sin escribir ni cambiar la copia', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));

  await expect(state().savePreferences({ nombre: '   ' })).rejects.toThrow('al menos 3');
  await expect(state().savePreferences({ nombre: 'Al' })).rejects.toThrow('al menos 3');
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(state().username).toBe('Cuenta A');
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!).name).toBe('Cuenta A');
});

it('no escribe cuando el nombre solo difiere en espacios extremos', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));

  await state().savePreferences({ nombre: '  Cuenta A ' });
  await flush();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(state().username).toBe('Cuenta A');
});

it('no reescribe nombres históricos cortos al editar preferencias', async () => {
  mockRead.mockResolvedValue(remote({ nombre: 'Al', facultadPreferida: 'odontologia' }));
  authChange(a);
  connectionChange(true);
  await flush();
  expect(state().username).toBe('Al');

  await state().savePreferences({ avatarPreferido: 'mujer-02' });
  await flush();
  expect(mockUpdate).toHaveBeenCalledWith({ avatarPreferido: 'mujer-02', apodoPreferido: null });
  expect(state().username).toBe('Al');
});

it('no reencola el nombre tras un rechazo ni sin conexión', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));
  mockUpdate.mockRejectedValueOnce(new Error('rechazado'));

  await expect(state().savePreferences({ nombre: 'Nombre Nuevo' })).rejects.toThrow('rechazado');
  connectionChange(false);
  await expect(state().savePreferences({ nombre: 'Nombre Nuevo' })).rejects.toThrow('Sin conexión');
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(state()).toMatchObject({ username: 'Cuenta A', isSavingPreferences: false });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!).name).toBe('Cuenta A');
});

it('descarta lecturas y escrituras tardías al cambiar de cuenta y volver al mismo UID', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Primera sesión A'));
  const read = deferred<ReturnType<typeof remote>>();
  const write = deferred<void>();
  mockRead.mockReturnValueOnce(read.promise);
  mockUpdate.mockReturnValueOnce(write.promise);
  const refreshing = state().refreshProfile();
  const saving = state().savePreferences({ avatarPreferido: 'mujer-02' });

  authChange(b);
  expect(state()).toMatchObject({ uuid: null, avatar: null });
  state().login({ ...identity(b, 'Cuenta B'), preferences: { avatarPreferido: 'hombre-06' } });
  expect(state()).toMatchObject({ uuid: b.uid, avatar: 'hombre-06' });
  authChange(a);
  state().login(identity(a, 'Segunda sesión A'));
  read.resolve(remote({ nombre: 'Anterior', avatarPreferido: 'hombre-05' }));
  write.resolve();
  await refreshing;
  await expect(saving).rejects.toThrow('sesión');
  await flush();
  expect(state()).toMatchObject({ uuid: a.uid, username: 'Segunda sesión A', avatar: null });
  expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject({ uid: a.uid, name: 'Segunda sesión A' });
});

it('borra el caché al salir, conserva la omisión sin conexión por UID y la confirma al reingresar', async () => {
  authChange(null);
  authChange(a);
  state().login(identity(a, 'Cuenta A'));
  await state().omitPersonalization();
  expect(selectPersonalizationResolved(state())).toBe(true);
  expect(state().preferences.personalizacionResuelta).toBeUndefined();
  authChange(null);
  await flush();
  await expect(AsyncStorage.getItem(PROFILE)).resolves.toBeNull();
  await expect(AsyncStorage.getItem(OMISSION_A)).resolves.toBe('true');

  authChange(b);
  state().login(identity(b, 'Cuenta B'));
  await flush();
  expect(selectPersonalizationResolved(state())).toBe(false);

  authChange(a);
  state().login({ ...identity(a, 'Cuenta A'), preferences: { facultadPreferida: 'odontologia' } });
  await flush();
  expect(state()).toMatchObject({ hasPendingOmission: true, faculty: 'odontologia' });
  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', facultadPreferida: 'odontologia' }));
  connectionChange(true);
  await flush();
  expect(mockUpdate).toHaveBeenCalledTimes(1);
  expect(mockUpdate).toHaveBeenCalledWith({ personalizacionResuelta: true });
  expect(state()).toMatchObject({ hasPendingOmission: false, preferences: { personalizacionResuelta: true } });
  await expect(AsyncStorage.getItem(OMISSION_A)).resolves.toBeNull();
});

it('distingue guardar elecciones explícitas de omitir y no persiste apodo ni escribe el avatar legado', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));
  await state().savePreferences({ avatarPreferido: 'silueta', facultadPreferida: 'sin-facultad', personalizacionResuelta: true });
  await flush();
  expect(mockUpdate).toHaveBeenCalledWith({ avatarPreferido: 'silueta', facultadPreferida: 'sin-facultad', apodoPreferido: null, personalizacionResuelta: true });
  expect(selectPersonalizationResolved(state())).toBe(true);
  const cached = JSON.parse((await AsyncStorage.getItem(PROFILE))!);
  expect(cached).not.toHaveProperty('avatar');
  expect(cached).not.toHaveProperty('nickname');
  expect(cached).not.toHaveProperty('apodoPreferido');
  expect(cached).toMatchObject({ avatarPreferido: 'silueta', facultadPreferida: 'sin-facultad' });
});

describe('preferencia confirmada de apodo', () => {
  const selection = { avatarPreferido: 'hombre-04', facultadPreferida: 'odontologia', apodoPreferido: 'modo-brackets' } as const;

  const confirmProfile = async () => {
    mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', ...selection }));
    authChange(a);
    connectionChange(true);
    await flush();
  };

  it('restaura el ID de la caché y luego aplica el ID confirmado de Firebase sin escribir', async () => {
    await AsyncStorage.setItem(PROFILE, JSON.stringify({ uid: a.uid, name: 'Cuenta A', ...selection }));
    authChange(a);
    await flush();
    expect(state()).toMatchObject({ taglineId: 'modo-brackets', nickname: 'Modo brackets' });
    mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', ...selection, apodoPreferido: 'don-colmillo' }));
    connectionChange(true);
    await flush();
    expect(state()).toMatchObject({ taglineId: 'don-colmillo', nickname: 'Don Colmillo', profileStatus: 'confirmed' });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('guarda solo el apodo, sin publicar el borrador antes de confirmarlo', async () => {
    await confirmProfile();
    const write = deferred<void>();
    mockUpdate.mockReturnValueOnce(write.promise);
    const saving = state().savePreferences({ apodoPreferido: 'don-colmillo' });
    await flush();
    expect(mockUpdate).toHaveBeenCalledWith({ apodoPreferido: 'don-colmillo' });
    expect(state().taglineId).toBe('modo-brackets');
    expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject(selection);
    write.resolve();
    await saving;
    await flush();
    expect(state().taglineId).toBe('don-colmillo');
    expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject({
      ...selection, apodoPreferido: 'don-colmillo',
    });
  });

  it('guarda avatar, facultad y apodo en una única actualización del perfil', async () => {
    await confirmProfile();
    const changes = { avatarPreferido: 'mujer-03', facultadPreferida: 'psicologia', apodoPreferido: 'mente-maestra' } as const;
    await state().savePreferences(changes);
    expect(mockUpdate).toHaveBeenCalledTimes(1);
    expect(mockUpdate).toHaveBeenCalledWith(changes);
    expect(state()).toMatchObject({ avatar: 'mujer-03', faculty: 'psicologia', taglineId: 'mente-maestra' });
  });

  it.each([
    { avatarPreferido: 'silueta-femenina' }, { facultadPreferida: 'sin-facultad' },
  ] as const)('elimina el apodo remoto con null al guardar %j y omite el campo en la caché', async changes => {
    await confirmProfile();
    await state().savePreferences(changes);
    await flush();
    expect(mockUpdate).toHaveBeenCalledWith({ ...changes, apodoPreferido: null });
    expect(state()).toMatchObject({ taglineId: null, nickname: null });
    expect(state().preferences).not.toHaveProperty('apodoPreferido');
    expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).not.toHaveProperty('apodoPreferido');
  });

  it('rechaza IDs incompatibles y conserva la última elección confirmada si falla RTDB', async () => {
    await confirmProfile();
    await expect(state().savePreferences({ apodoPreferido: 'reina-del-taladro' })).rejects.toThrow('Apodo no válido.');
    expect(mockUpdate).not.toHaveBeenCalled();
    mockUpdate.mockRejectedValueOnce(new Error('rechazado'));
    await expect(state().savePreferences({ apodoPreferido: 'don-colmillo' })).rejects.toThrow('rechazado');
    expect(state()).toMatchObject({ taglineId: 'modo-brackets', nickname: 'Modo brackets', isSavingPreferences: false });
    expect(JSON.parse((await AsyncStorage.getItem(PROFILE))!)).toMatchObject(selection);
  });
});

it('retiene una omisión rechazada y reintenta solo el marcador al reconectar', async () => {
  authChange(null);
  authChange(a);
  connectionChange(true);
  state().login(identity(a, 'Cuenta A'));
  mockUpdate.mockRejectedValueOnce(new Error('rechazado'));
  await state().omitPersonalization();
  await flush();
  expect(state()).toMatchObject({ hasPendingOmission: true, preferences: {} });
  await expect(AsyncStorage.getItem(OMISSION_A)).resolves.toBe('true');
  expect(mockUpdate).toHaveBeenCalledTimes(1);

  connectionChange(false);
  mockRead.mockResolvedValue(remote({ nombre: 'Cuenta A', avatar: 'ingeniero' }));
  connectionChange(true);
  await flush();
  expect(mockUpdate).toHaveBeenCalledTimes(2);
  expect(mockUpdate).toHaveBeenLastCalledWith({ personalizacionResuelta: true });
  await expect(AsyncStorage.getItem(OMISSION_A)).resolves.toBeNull();
});
