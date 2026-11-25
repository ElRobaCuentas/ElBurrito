import { NativeModules } from 'react-native';
import { getApp } from '@react-native-firebase/app';
import auth, { type FirebaseAuthTypes } from '@react-native-firebase/auth';
import { withTimeout } from '../shared/utils/timeout';

export type PinStatus = 'missing' | 'locked' | 'limited' | 'revoked';
export const pinStore = NativeModules.PilotPin as {
  lab: boolean;
  status(uid: string): Promise<PinStatus>;
  setRevoked(uid: string, revoked: boolean): Promise<void>;
  configure(uid: string, pin: string): Promise<void>;
  verify(uid: string, pin: string): Promise<'unlocked' | 'incorrect' | 'limited' | 'revoked'>;
} | undefined;

export const isPilotLab = pinStore?.lab === true;
const LAB_PROJECT = 'demo-el-burrito-i03i04';
const readTimeout = 6000;
let initialized = false;

export function initializePilotAuth() {
  if (initialized) return;
  if (isPilotLab) {
    if (getApp().options.projectId !== LAB_PROJECT) throw new Error('Configuración de laboratorio inválida.');
    auth().useEmulator('http://10.0.2.2:9099');
  }
  initialized = true;
}

export const isFourDigits = (pin: string) => /^[0-9]{4}$/.test(pin);
export type Authorization = 'authorized' | 'denied' | 'unavailable';

function errorCode(error: unknown) {
  return (error as { code?: string } | null)?.code ?? '';
}

export function credentialError(error: unknown): string {
  switch (errorCode(error)) {
    case 'auth/user-disabled':
    case 'auth/user-token-expired':
    case 'auth/invalid-user-token':
      return 'La cuenta ya no está habilitada. Comunícate con la oficina.';
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
    case 'auth/invalid-login-credentials':
    case 'auth/user-not-found':
    case 'auth/invalid-email':
    case 'auth/user-mismatch':
      return 'Correo o contraseña incorrectos.';
    case 'auth/too-many-requests':
      return 'Demasiados intentos de inicio de sesión. Intenta más tarde.';
    default:
      return 'No se pudo conectar para verificar las credenciales. Intenta de nuevo.';
  }
}

// R03 no expone /pilotos. /busOperativo también es legible por administradores;
// la lectura administrativa debe quedar denegada para identificar a PILOTO.
export async function checkPilotAuthorization(user: Pick<FirebaseAuthTypes.User, 'uid' | 'getIdToken'>): Promise<Authorization> {
  const controller = new AbortController();
  try {
    const token = await withTimeout(user.getIdToken(true), readTimeout);
    const origin = isPilotLab ? 'http://10.0.2.2:9000' : getApp().options.databaseURL;
    if (!origin || (!isPilotLab && !origin.startsWith('https://'))) return 'unavailable';
    const query = `${isPilotLab ? `ns=${LAB_PROJECT}&` : ''}auth=${encodeURIComponent(token)}`;
    const read = async (path: string) => {
      const response = await fetch(`${origin.replace(/\/$/, '')}/${path}.json?${query}`, { signal: controller.signal });
      if (response.status === 200) return 'allowed';
      if ((response.status === 401 || response.status === 403) && (await response.json())?.error === 'Permission denied') return 'denied';
      return 'unavailable';
    };
    const [admin, operatingBus] = await withTimeout(Promise.all([
      read(`administradores/${encodeURIComponent(user.uid)}`),
      read('busOperativo'),
    ]), readTimeout);
    if (admin === 'allowed' || operatingBus === 'denied') return 'denied';
    return admin === 'denied' && operatingBus === 'allowed' ? 'authorized' : 'unavailable';
  } catch (error) {
    return ['auth/user-disabled', 'auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-not-found'].includes(errorCode(error))
      ? 'denied' : 'unavailable';
  } finally {
    controller.abort();
  }
}
