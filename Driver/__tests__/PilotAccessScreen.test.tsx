import React from 'react';
import { AppState, TextInput } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { PilotAccessScreen } from '../src/screen/PilotAccessScreen';
import { checkPilotAuthorization, pinStore } from '../src/services/pilotAccess';
import type { FirebaseAuthTypes } from '@react-native-firebase/auth';

const mockSignOut = jest.fn();
const mockReauthenticate = jest.fn();
const mockCredential = jest.fn();
jest.mock('@react-native-firebase/auth', () => ({
  __esModule: true,
  default: Object.assign(() => ({ currentUser: { uid: 'pilot' }, signOut: mockSignOut }), {
    EmailAuthProvider: { credential: (email: string, password: string) => mockCredential(email, password) },
  }),
}));
jest.mock('../src/services/pilotAccess', () => ({
  checkPilotAuthorization: jest.fn(),
  isFourDigits: (pin: string) => /^\d{4}$/.test(pin),
  pinStore: { status: jest.fn(), setRevoked: jest.fn(), configure: jest.fn(), verify: jest.fn() },
}));

const user = { uid: 'pilot', email: 'pilot@example.invalid', reauthenticateWithCredential: mockReauthenticate } as unknown as FirebaseAuthTypes.User;
const check = jest.mocked(checkPilotAuthorization);
const store = jest.mocked(pinStore!);

describe('Acceso técnico de PILOTO', () => {
  let screen: ReturnType<typeof TestRenderer.create>;
  const has = (text: string) => JSON.stringify(screen.toJSON()).includes(text);
  const mount = async () => { await act(async () => { screen = TestRenderer.create(<PilotAccessScreen user={user} />); }); };
  const press = async (label: string) => {
    const control = screen.root.findAll(node => node.props.accessibilityLabel === label && typeof node.props.onPress === 'function')[0];
    if (!control) throw new Error(`Control ausente: ${label}`);
    expect(control.props.disabled).toBeFalsy();
    await act(async () => { await control.props.onPress(); });
  };
  const enter = async (pin: string) => { for (const digit of pin) await press(digit); };
  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(console, 'error').mockImplementation(() => {});
    jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  });
  afterEach(async () => { await act(async () => screen?.unmount()); jest.restoreAllMocks(); });

  it('requiere confirmación coincidente antes de guardar el PIN', async () => {
    check.mockResolvedValue('authorized');
    store.status.mockResolvedValue('missing');
    await mount();
    await enter('1234'); await press('Continuar');
    await enter('1235'); await press('Continuar');
    expect(has('Los PIN no coinciden')).toBe(true);
    expect(store.configure).not.toHaveBeenCalled();
    await enter('1234'); await press('Continuar');
    await enter('1234'); await press('Continuar');
    expect(store.configure).toHaveBeenCalledWith('pilot', '1234');
    expect(has('Desbloquear PILOTO')).toBe(true);
  });

  it('permite desbloquear sin conexión tras remontar, y bloquea sin cerrar Auth', async () => {
    check.mockResolvedValue('unavailable');
    store.status.mockResolvedValue('locked');
    store.verify.mockResolvedValueOnce('incorrect').mockResolvedValueOnce('unlocked');
    await mount();
    await enter('1235'); await press('Desbloquear');
    expect(has('PIN incorrecto')).toBe(true);
    await enter('1234'); await press('Desbloquear');
    expect(has('El seguimiento aún no está disponible')).toBe(true);
    await press('BLOQUEAR APP');
    expect(has('Desbloquear PILOTO')).toBe(true);
    expect(mockSignOut).not.toHaveBeenCalled();
    await act(async () => screen.unmount());
    await mount();
    expect(has('Desbloquear PILOTO')).toBe(true);
  });

  it('no permite el PIN sin autorización inicial ni tras una revocación conocida', async () => {
    check.mockResolvedValueOnce('unavailable').mockResolvedValueOnce('denied');
    store.status.mockResolvedValue('missing');
    await mount();
    expect(has('No se pudo verificar el acceso')).toBe(true);
    await press('Reintentar');
    expect(has('Teléfono no autorizado')).toBe(true);
    expect(store.setRevoked).toHaveBeenCalledWith('pilot', true);
    expect(store.configure).not.toHaveBeenCalled();
  });

  it('el límite obliga a reautenticar en línea y confirmar otro PIN antes de desbloquear', async () => {
    check.mockResolvedValue('authorized');
    store.status.mockResolvedValue('limited');
    mockReauthenticate.mockResolvedValue(undefined);
    await mount();
    expect(has('Demasiados intentos')).toBe(true);
    await press('Olvidé el PIN');
    const password = screen.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === 'Contraseña técnica');
    await act(async () => { password?.props.onChangeText('ficticia'); });
    await press('Verificar credenciales');
    expect(mockCredential).toHaveBeenCalledWith(user.email, 'ficticia');
    expect(mockReauthenticate).toHaveBeenCalledTimes(1);
    expect(has('Elige un PIN')).toBe(true);
    expect(store.configure).not.toHaveBeenCalled();
    expect(has('PILOTO desbloqueado')).toBe(false);
  });
});
