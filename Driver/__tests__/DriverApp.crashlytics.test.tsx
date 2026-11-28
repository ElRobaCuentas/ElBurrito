import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {DriverApp} from '../src/DriverApp';
import {PilotAccessScreen} from '../src/screen/PilotAccessScreen';
import {SendCoordinates} from '../src/screen/SendCoordinates';

const mockSetUserId = jest.fn();
const mockOnAuthStateChanged = jest.fn();
const mockUnsubscribe = jest.fn();
const mockSignOut = jest.fn();
let mockAuthUser: AuthUser;
let mockTrackingBusy = false;
let mockTrackingListener: () => void;

jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true,
  default: () => ({onAuthStateChanged: mockOnAuthStateChanged, currentUser: mockAuthUser, signOut: mockSignOut}),
}));
jest.mock('@react-native-firebase/database', () => ({
  __esModule: true,
  default: () => ({ref: () => ({on: jest.fn(), off: jest.fn()})}),
}));
jest.mock('../src/screen/SendCoordinates', () => ({
  SendCoordinates: () => null,
  isTrackingBusy: () => mockTrackingBusy,
  subscribeToTrackingState: (listener: () => void) => {
    mockTrackingListener = listener;
    return () => {};
  },
}));
jest.mock('@react-native-firebase/crashlytics', () => ({
  __esModule: true,
  default: () => ({setUserId: mockSetUserId}),
}));
jest.mock('../src/screen/PilotAccessScreen', () => ({
  PilotAccessScreen: () => null,
}));
jest.mock('../src/services/pilotAccess', () => ({
  initializePilotAuth: jest.fn(),
  isPilotLab: false,
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaProvider: ({children}: {children: React.ReactNode}) => children,
  SafeAreaView: ({children}: {children: React.ReactNode}) => children,
}));

type AuthUser = {uid: string; email: string} | null;
const user = (uid: string) => ({uid, email: '11112222@ficticio.invalid'});

describe('I11: identidad de Crashlytics sin bloquear el auth gate', () => {
  let renderer: ReturnType<typeof TestRenderer.create>;
  let notify: (currentUser: AuthUser) => void;

  const emitAuth = async (currentUser: AuthUser) => {
    await act(async () => {
      mockAuthUser = currentUser;
      notify(currentUser);
    });
  };
  const expectScreen = (authenticated: boolean) => {
    expect(Boolean(renderer.root.findByType(PilotAccessScreen).props.user)).toBe(authenticated);
  };

  beforeEach(async () => {
    mockTrackingBusy = false;
    mockAuthUser = null;
    mockSignOut.mockClear();
    mockSetUserId.mockReset().mockResolvedValue(null);
    mockUnsubscribe.mockReset();
    mockOnAuthStateChanged.mockReset().mockImplementation(callback => {
      notify = callback;
      return mockUnsubscribe;
    });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await act(async () => {
      renderer = TestRenderer.create(<DriverApp />);
    });
  });

  afterEach(async () => {
    await act(async () => renderer.unmount());
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
    jest.restoreAllMocks();
  });

  it('configura el UID autenticado y presenta la pantalla del conductor', async () => {
    await emitAuth(user('uid-ficticio-1'));
    expect(mockSetUserId).toHaveBeenCalledWith('uid-ficticio-1');
    expectScreen(true);
  });

  it('limpia al arrancar sin sesión y presenta el login', async () => {
    expect(mockSetUserId).not.toHaveBeenCalled();
    await emitAuth(null);
    expect(mockSetUserId).toHaveBeenCalledWith('');
    expectScreen(false);
  });

  it('solicita UID, limpieza y nuevo UID en orden aunque las promesas sigan pendientes', async () => {
    const resolvers: Array<() => void> = [];
    mockSetUserId.mockImplementation(() => new Promise<void>(resolve => resolvers.push(resolve)));
    await emitAuth(user('uid-ficticio-1'));
    expectScreen(true);
    await emitAuth(null);
    expectScreen(false);
    await emitAuth(user('uid-ficticio-2'));
    expectScreen(true);
    expect(mockSetUserId.mock.calls).toEqual([['uid-ficticio-1'], [''], ['uid-ficticio-2']]);
    // Solo prueba el orden de solicitudes: no simula la aplicación nativa del UID.
    await act(async () => resolvers.reverse().forEach(resolve => resolve()));
    expectScreen(true);
    expect(renderer.root.findByType(PilotAccessScreen).props.user.uid).toBe('uid-ficticio-2');
  });

  it('contiene el rechazo asíncrono sin impedir login ni autenticación posterior', async () => {
    let reject!: (error: Error) => void;
    mockSetUserId.mockReturnValueOnce(new Promise<null>((_, fail) => { reject = fail; }));
    await emitAuth(null);
    expectScreen(false);
    await act(async () => reject(new Error('SDK sintético no disponible')));
    expectScreen(false);
    await emitAuth(user('uid-ficticio-2'));
    expectScreen(true);
    expect(mockSetUserId).toHaveBeenLastCalledWith('uid-ficticio-2');
  });

  it('contiene fallos síncronos del SDK en login y logout sin bloquear las pantallas', async () => {
    mockSetUserId.mockImplementation(() => { throw new Error('Fallo sintético'); });
    await emitAuth(user('uid-ficticio-1'));
    expectScreen(true);
    await emitAuth(null);
    expectScreen(false);
    expect(mockSetUserId.mock.calls).toEqual([['uid-ficticio-1'], ['']]);
  });

  it('conserva el supervisor ante pérdida de sesión y al volver al PIN', async () => {
    const account = user('pilot');
    await emitAuth(account);
    expect(renderer.root.findAllByType(SendCoordinates)).toHaveLength(0);
    await act(async () => renderer.root.findByType(PilotAccessScreen).props.onUnlock(account.uid));
    const supervisor = renderer.root.findByType(SendCoordinates);
    await act(async () => { mockTrackingBusy = true; mockTrackingListener(); });
    await act(async () => supervisor.props.technical.onLock());
    expect(supervisor.props.technical.uid).toBe('pilot');
    await emitAuth(null);
    expect(renderer.root.findByType(SendCoordinates)).toBe(supervisor);
    expect(supervisor.props.technical.uid).toBeUndefined();
    await act(async () => { mockTrackingBusy = false; mockTrackingListener(); });
    await emitAuth(account);
    await act(async () => renderer.root.findByType(PilotAccessScreen).props.onUnlock(account.uid));
    await act(async () => supervisor.props.technical.onLock());
    expect(renderer.root.findByType(SendCoordinates)).toBe(supervisor);
    expect(supervisor.props.technical.uid).toBeUndefined();
    expect(mockSignOut).not.toHaveBeenCalled();
  });
});
