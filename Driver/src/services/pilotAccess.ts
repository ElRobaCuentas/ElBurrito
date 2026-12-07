import { NativeModules } from 'react-native';
import { getApp } from '@react-native-firebase/app';
import auth, { type FirebaseAuthTypes } from '@react-native-firebase/auth';
import database from '@react-native-firebase/database';
import { withTimeout } from '../shared/utils/timeout';
import {isPilotLab, pilotLabDatabaseOrigin, pilotLabHost} from './pilotLabEndpoint';

export {isPilotLab} from './pilotLabEndpoint';

export type PinStatus = 'missing' | 'locked' | 'limited' | 'revoked';
export const pinStore = NativeModules.PilotPin as {
  lab: boolean;
  status(uid: string): Promise<PinStatus>;
  setRevoked(uid: string, revoked: boolean): Promise<void>;
  configure(uid: string, pin: string): Promise<void>;
  verify(uid: string, pin: string): Promise<'unlocked' | 'incorrect' | 'limited' | 'revoked'>;
} | undefined;

const LAB_PROJECT = 'demo-el-burrito-i03i04';
const readTimeout = 6000;
let initialized = false;

export function initializePilotAuth() {
  if (initialized) return;
  if (isPilotLab) {
    if (getApp().options.projectId !== LAB_PROJECT) throw new Error('Configuración de laboratorio inválida.');
    auth().useEmulator(`http://${pilotLabHost}:9099`);
    database().useEmulator(pilotLabHost, 9000);
  }
  initialized = true;
}

export const isFourDigits = (pin: string) => /^[0-9]{4}$/.test(pin);
export type Authorization = 'authorized' | 'denied' | 'unavailable';
export type PilotAccess =
  | {status: 'authorized'; busId: string | null}
  | {status: 'denied'}
  | {status: 'unavailable'; invalidBus?: true};
export type PilotUser = Pick<FirebaseAuthTypes.User, 'uid' | 'getIdToken'>;

const isBusId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 &&
  [...value].every(char => !/\s/.test(char) && !'.#$[]/'.includes(char) && char.charCodeAt(0) > 31 && char.charCodeAt(0) !== 127);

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
export async function readPilotAccess(user: PilotUser): Promise<PilotAccess> {
  const controller = new AbortController();
  let denied = false;
  let invalidBus = false;
  try {
    const token = await withTimeout(user.getIdToken(true), readTimeout);
    const origin = isPilotLab ? pilotLabDatabaseOrigin : getApp().options.databaseURL;
    if (!origin || (!isPilotLab && !origin.startsWith('https://'))) return {status: 'unavailable'};
    const query = `${isPilotLab ? `ns=${LAB_PROJECT}&` : ''}auth=${encodeURIComponent(token)}`;
    const read = async (path: string, readValue = false) => {
      try {
        const response = await fetch(`${origin.replace(/\/$/, '')}/${path}.json?${query}`, {
          signal: controller.signal, headers: {'Cache-Control': 'no-cache'},
        });
        if (response.status === 200) {
          const value: unknown = readValue ? await response.json().catch(() => null) : null;
          return {status: 'allowed', value};
        }
        if ((response.status === 401 || response.status === 403) && (await response.json())?.error === 'Permission denied') return {status: 'denied'};
      } catch { /* La otra lectura aún puede confirmar una denegación. */ }
      return {status: 'unavailable'};
    };
    const [admin, operatingBus] = await withTimeout(Promise.all([
      read(`administradores/${encodeURIComponent(user.uid)}`).then(result => {
        denied ||= result.status === 'allowed';
        return result;
      }),
      read('busOperativo', true).then(result => {
        denied ||= result.status === 'denied';
        invalidBus = result.status === 'allowed' && !isBusId(result.value);
        return result;
      }),
    ]), readTimeout);
    if (denied) return {status: 'denied'};
    if (admin.status === 'denied' && operatingBus.status === 'allowed') {
      return {status: 'authorized', busId: isBusId(operatingBus.value) ? operatingBus.value : null};
    }
    return invalidBus ? {status: 'unavailable', invalidBus: true} : {status: 'unavailable'};
  } catch (error) {
    if (denied || ['auth/user-disabled', 'auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-not-found'].includes(errorCode(error))) {
      return {status: 'denied'};
    }
    return invalidBus ? {status: 'unavailable', invalidBus: true} : {status: 'unavailable'};
  } finally {
    controller.abort();
  }
}
