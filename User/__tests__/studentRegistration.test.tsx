import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { Alert, Image, Text, TextInput, TouchableOpacity } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

import { AvatarPickerScreen } from '../src/features/auth/screen/AvatarPickerScreen';
import { SignInScreen } from '../src/features/auth/screen/SignInScreen';
import { SignUpScreen } from '../src/features/auth/screen/SignUpScreen';
import { completeStudentProfile, readStudentProfile } from '../src/features/auth/services/studentProfile';
import { useUserStore } from '../src/store/userStore';

jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@react-native-firebase/auth', () => ({ GoogleAuthProvider: { credential: jest.fn() } }));
jest.mock('@react-native-firebase/analytics', () => () => ({ logEvent: async () => {} }));
jest.mock('@react-native-firebase/database', () => ({ ServerValue: { TIMESTAMP: { '.sv': 'timestamp' } } }));
jest.mock('@react-native-google-signin/google-signin', () => ({
  GoogleSignin: {
    hasPlayServices: () => mockHasPlayServices(),
    signIn: () => mockGoogleSignIn(),
    signOut: () => mockGoogleSignOut(),
  },
  statusCodes: { SIGN_IN_CANCELLED: 'cancelled' },
}));
jest.mock('../src/shared/config/firebase', () => ({
  firebaseAuth: {
    get currentUser() { return mockCurrentUser; },
    onAuthStateChanged: (callback: (user: typeof mockCurrentUser) => void) => {
      callback(mockCurrentUser);
      return () => {};
    },
    createUserWithEmailAndPassword: (...args: unknown[]) => mockCreate(...args),
    signInWithEmailAndPassword: (...args: unknown[]) => mockEmailSignIn(...args),
    signInWithCredential: (...args: unknown[]) => mockCredentialSignIn(...args),
    signOut: () => mockSignOut(),
  },
  firebaseDatabase: { ref: (path: string) => path === '.info/connected'
    ? { on: jest.fn(), off: jest.fn() }
    : mockRef(path) },
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => ({ params: mockRouteParams }),
  usePreventRemove: (_enabled: boolean, handler: typeof mockBeforeRemove) => {
    mockBeforeRemove = handler;
  },
}));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => () => null);
jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  const animation = { delay: () => animation, springify: () => animation, damping: () => animation };
  return { __esModule: true, default: { View }, FadeInDown: animation, FadeInUp: animation };
});

const account = { uid: 'student', email: 'student@example.invalid', displayName: 'Nombre de prueba' };
type Node = Record<string, unknown> | null;
type TransactionUpdate = (current: unknown) => Node | undefined;
let mockCurrentUser: typeof account | null;
let mockNode: Node;
let mockRouteParams: { uid: string; displayName: string; method: 'email' | 'google' };
const back = { data: { action: { type: 'GO_BACK' } } };
let mockBeforeRemove: (event: typeof back) => Promise<void>;
const mockNavigation = { navigate: jest.fn(), dispatch: jest.fn(), goBack: jest.fn() };
const mockCreate = jest.fn();
const mockEmailSignIn = jest.fn();
const mockCredentialSignIn = jest.fn();
const mockSignOut = jest.fn();
const mockHasPlayServices = jest.fn();
const mockGoogleSignIn = jest.fn();
const mockGoogleSignOut = jest.fn();
const mockRead = jest.fn();
const mockTransaction = jest.fn();
const mockUpdate = jest.fn();
const mockRef = jest.fn<{
  once: typeof mockRead;
  transaction: typeof mockTransaction;
  update: typeof mockUpdate;
}, [string]>();

const signIn = async () => {
  mockCurrentUser = account;
  return { user: account };
};

const snapshot = (value: Node) => ({ val: () => value });

const commit = (proposed: Node | undefined) => {
  if (proposed !== undefined) mockNode = proposed;
  return { committed: proposed !== undefined, snapshot: snapshot(mockNode) };
};

let renderer: TestRenderer.ReactTestRenderer | undefined;
const render = async (element: React.ReactElement) => {
  await act(async () => {
    renderer?.unmount();
    renderer = TestRenderer.create(element);
  });
  return renderer!;
};

const press = async (view: TestRenderer.ReactTestRenderer, label: string) => {
  const button = view.root.findAllByType(TouchableOpacity).find(item =>
    label === 'Google'
      ? item.findAllByType(Image).length > 0
      : item.findAllByType(Text).some(text => text.props.children === label),
  );
  if (!button) throw new Error(`No se encontró el botón ${label}`);
  expect(button.props.disabled).not.toBe(true);
  await act(async () => { await button.props.onPress(); });
};

const fill = async (view: TestRenderer.ReactTestRenderer, values: Record<string, string>) => {
  await act(async () => {
    for (const [placeholder, value] of Object.entries(values)) {
      const field = view.root.findAllByType(TextInput).find(input => input.props.placeholder === placeholder);
      if (!field) throw new Error(`No se encontró el campo ${placeholder}`);
      field.props.onChangeText(value);
    }
  });
};

const fillRegistration = (view: TestRenderer.ReactTestRenderer) => fill(view, {
  'Nombre de usuario': 'Estudiante de ejemplo',
  'Correo electrónico': account.email,
  Contraseña: 'synthetic-password',
  'Confirmar contraseña': 'synthetic-password',
});

const assertCompatibleRegistration = (name: string) => {
  expect(mockNode).toEqual({
    nombre: name, email: account.email, rol: 'estudiante', avatar: 'ingeniero',
    ultimaConexion: { '.sv': 'timestamp' },
  });
  expect(useUserStore.getState()).toMatchObject({
    uuid: account.uid, username: name, isLoggedIn: true, avatar: null, faculty: null, nickname: null,
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockCurrentUser = null;
  mockNode = null;
  useUserStore.getState().logout();
  mockCreate.mockImplementation(signIn);
  mockEmailSignIn.mockImplementation(signIn);
  mockCredentialSignIn.mockImplementation(signIn);
  mockSignOut.mockImplementation(async () => { mockCurrentUser = null; });
  mockGoogleSignIn.mockResolvedValue({ type: 'success', data: { idToken: 'synthetic-id' } });
  mockRef.mockImplementation(() => ({ once: mockRead, transaction: mockTransaction, update: mockUpdate }));
  mockRead.mockImplementation(async () => snapshot(mockNode));
  mockTransaction.mockImplementation(async (update: TransactionUpdate) => commit(update(mockNode)));
  mockUpdate.mockResolvedValue(undefined);
});

afterEach(async () => {
  await act(async () => renderer?.unmount());
  renderer = undefined;
  jest.restoreAllMocks();
});

it('registra por correo y no preselecciona preferencias', async () => {
  const view = await render(<SignUpScreen />);
  await fillRegistration(view);
  await press(view, 'Registrarse');

  expect(mockCreate).toHaveBeenCalledWith(account.email, 'synthetic-password');
  expect(mockRef).toHaveBeenCalledWith('/usuarios/student');
  assertCompatibleRegistration('Estudiante de ejemplo');
});

it('reintenta el perfil por correo autenticando el mismo UID sin otra alta', async () => {
  mockTransaction.mockRejectedValueOnce(new Error('offline'));
  const view = await render(<SignUpScreen />);
  await fillRegistration(view);
  await press(view, 'Registrarse');
  expect(useUserStore.getState().isLoggedIn).toBe(false);

  await press(view, 'Registrarse');
  expect(mockCreate).toHaveBeenCalledTimes(1);
  expect(mockEmailSignIn).toHaveBeenCalledTimes(1);
  assertCompatibleRegistration('Estudiante de ejemplo');
});

it('reanuda un alta por correo desde Iniciar sesión después de perder el formulario original', async () => {
  const view = await render(<SignInScreen />);
  await fill(view, { 'correo electrónico': account.email, contraseña: 'synthetic-password' });
  await press(view, 'Iniciar Sesión');

  expect(mockNavigation.navigate).toHaveBeenCalledWith('AvatarPickerScreen', expect.objectContaining({ uid: account.uid, method: 'email' }));
  mockRouteParams = mockNavigation.navigate.mock.calls[0][1];
  const confirmation = await render(<AvatarPickerScreen />);
  await press(confirmation, '¡Listo, vamos!');
  expect(mockCreate).not.toHaveBeenCalled();
  assertCompatibleRegistration(account.displayName);
});

it('registra por Google luego de confirmar el nombre, sin preselecciones', async () => {
  await press(await render(<SignUpScreen />), 'Google');
  expect(mockGoogleSignOut.mock.invocationCallOrder[0]).toBeLessThan(mockGoogleSignIn.mock.invocationCallOrder[0]);
  expect(mockTransaction).not.toHaveBeenCalled();
  expect(mockNavigation.navigate).toHaveBeenCalledWith('AvatarPickerScreen', {
    uid: account.uid, displayName: account.displayName, method: 'google',
  });

  mockRouteParams = mockNavigation.navigate.mock.calls[0][1];
  await press(await render(<AvatarPickerScreen />), '¡Listo, vamos!');
  expect(mockCredentialSignIn).toHaveBeenCalledTimes(1);
  assertCompatibleRegistration(account.displayName);
});

it.each([undefined, 'invalido', 'silueta', 'salud'])('Google reconoce un perfil histórico con avatar %s sin repararlo', async avatar => {
  const original = { nombre: 'Usuario existente', avatar, facultad: 'odontologia', otro: 'conservar' };
  mockNode = original;
  mockUpdate.mockRejectedValueOnce(new Error('timestamp denied'));
  await press(await render(<SignInScreen />), 'Google');

  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(mockTransaction).not.toHaveBeenCalled();
  expect(mockUpdate).toHaveBeenCalledWith({ ultimaConexion: { '.sv': 'timestamp' } });
  expect(mockNode).toBe(original);
  expect(useUserStore.getState()).toMatchObject({ isLoggedIn: true, avatar: null, faculty: null });
});

it('lee una facultad elegida sin asignar género, avatar ni apodo', async () => {
  mockNode = { nombre: 'Usuario existente', avatar: 'economista', facultadPreferida: 'odontologia' };
  await press(await render(<SignInScreen />), 'Google');
  expect(useUserStore.getState()).toMatchObject({ isLoggedIn: true, avatar: null, faculty: 'odontologia', nickname: null });
});

it('hidrata identidad legada sin importar elecciones ni usar el campo antiguo para IDs nuevos', async () => {
  mockCurrentUser = account;
  const key = 'burrito-user-storage';
  await AsyncStorage.setItem(key, JSON.stringify({
    version: 0,
    state: { uuid: account.uid, username: account.displayName, avatar: 'ingeniero', faculty: 'ingenieria-industrial', nickname: 'Anterior', isLoggedIn: true },
  }));
  let stop = () => {};
  await act(async () => { stop = useUserStore.getState().observeSession(); });
  expect(useUserStore.getState()).toMatchObject({
    uuid: account.uid, username: account.displayName, avatar: null, faculty: null, nickname: null,
  });

  useUserStore.getState().login({ uid: account.uid, name: account.displayName, email: account.email,
    preferences: { avatarPreferido: 'mujer-01', facultadPreferida: 'odontologia' },
  });
  await act(async () => {});
  const saved = JSON.parse((await AsyncStorage.getItem('burrito-confirmed-profile'))!);
  expect(saved).toMatchObject({ avatarPreferido: 'mujer-01', facultadPreferida: 'odontologia' });
  expect(saved).not.toHaveProperty('avatar');
  expect(saved).not.toHaveProperty('nickname');
  expect(JSON.parse((await AsyncStorage.getItem(key))!).state.avatar).toBe('ingeniero');
  stop();
});

it.each(['permission-denied', 'network-error'])('una lectura %s no se trata como alta', async code => {
  mockRead.mockRejectedValueOnce(Object.assign(new Error(code), { code }));
  await press(await render(<SignInScreen />), 'Google');
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(mockTransaction).not.toHaveBeenCalled();
  expect(mockUpdate).not.toHaveBeenCalled();
  expect(useUserStore.getState().isLoggedIn).toBe(false);
  expect(Alert.alert).toHaveBeenCalled();
});

it('distingue ausencia, falta de identidad y error de lectura', async () => {
  mockCurrentUser = account;
  await expect(readStudentProfile(account.uid)).resolves.toEqual({ status: 'absent' });
  mockNode = { avatar: 'salud' };
  await expect(readStudentProfile(account.uid)).resolves.toEqual({ status: 'incomplete' });
  const error = new Error('permission-denied');
  mockRead.mockRejectedValueOnce(error);
  await expect(readStudentProfile(account.uid)).rejects.toBe(error);
});

it('completa un perfil incompleto preservando el legado, preferencias y otros datos', async () => {
  mockCurrentUser = account;
  const original = { avatar: 'humanidades', email: 'stored@example.invalid', avatarPreferido: 'mujer-04', otro: 17 };
  mockNode = original;
  await expect(completeStudentProfile(account.uid, 'Nombre nuevo')).resolves.toMatchObject({
    name: 'Nombre nuevo', email: original.email, preferences: { avatarPreferido: 'mujer-04' },
  });
  expect(mockNode).toMatchObject(original);
  const completed = mockNode;
  await expect(completeStudentProfile(account.uid, 'No reemplazar')).resolves.toMatchObject({ name: 'Nombre nuevo' });
  expect(mockNode).toBe(completed);
});

it.each([false, true])('una transacción reevaluada conserva escrituras concurrentes (identidad completa: %s)', async complete => {
  mockCurrentUser = account;
  const concurrent = { avatar: 'salud', facultadPreferida: 'odontologia', extra: 'remoto', ...(complete ? { nombre: 'Otro dispositivo' } : {}) };
  mockTransaction.mockImplementationOnce(async (update: TransactionUpdate) => {
    expect(update(null)).toMatchObject({ nombre: 'Nombre local', avatar: 'ingeniero' });
    mockNode = concurrent;
    return commit(update(mockNode));
  });

  const profile = await completeStudentProfile(account.uid, 'Nombre local');
  expect(profile.name).toBe(complete ? 'Otro dispositivo' : 'Nombre local');
  expect(mockNode).toMatchObject(concurrent);
  if (complete) expect(mockNode).toBe(concurrent);
});

it('rechaza lectura de otro UID y no completa la transacción si cambia la sesión', async () => {
  mockCurrentUser = account;
  await expect(readStudentProfile('otro')).rejects.toThrow('La sesión de estudiante cambió.');
  expect(mockRef).not.toHaveBeenCalled();
  mockTransaction.mockImplementationOnce(async (update: TransactionUpdate) => {
    mockCurrentUser = { ...account, uid: 'otro' };
    return commit(update(null));
  });
  await expect(completeStudentProfile(account.uid, 'Nombre local')).rejects.toThrow('La sesión de estudiante cambió.');
  expect(mockNode).toBeNull();
});

it('cancela la confirmación de Google tras cerrar Auth, sin escribir el perfil', async () => {
  mockCurrentUser = account;
  mockRouteParams = { uid: account.uid, displayName: account.displayName, method: 'google' };
  await render(<AvatarPickerScreen />);
  await act(async () => { await mockBeforeRemove(back); });
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  expect(mockGoogleSignOut).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(back.data.action);
  expect(mockTransaction).not.toHaveBeenCalled();
  expect(useUserStore.getState().isLoggedIn).toBe(false);
});

it('mantiene la confirmación si falla el cierre y no cierra una cuenta distinta', async () => {
  mockCurrentUser = account;
  mockRouteParams = { uid: account.uid, displayName: account.displayName, method: 'google' };
  mockSignOut.mockRejectedValueOnce(new Error('sign out failed'));
  await render(<AvatarPickerScreen />);
  await act(async () => { await mockBeforeRemove(back); });
  expect(Alert.alert).toHaveBeenCalled();
  expect(mockNavigation.dispatch).not.toHaveBeenCalled();

  mockCurrentUser = { ...account, uid: 'otro' };
  await act(async () => { await mockBeforeRemove(back); });
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  expect(mockNavigation.dispatch).toHaveBeenCalledWith(back.data.action);
});
