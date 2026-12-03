import database from '@react-native-firebase/database';

import { firebaseAuth, firebaseDatabase } from '../../../shared/config/firebase';
import { describeError, profileDebug } from './profileDebug';
import {
  NEW_ACCOUNT_LEGACY_AVATAR,
  ProfilePreferences,
  isAvatarPreference,
  isProfileTagline,
  isSelectableFacultyPreference,
  isLegacyAvatarId,
  readProfilePreferences,
} from '../../../shared/config/avatars';

export interface StudentProfile {
  uid: string;
  name: string;
  email: string | null;
  preferences: ProfilePreferences;
}

type ProfileRead =
  | { status: 'existing'; profile: StudentProfile }
  | { status: 'absent' | 'incomplete' };

const readString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const requireStudentSession = (uid: string) => {
  const user = firebaseAuth.currentUser;
  if (!user || user.uid !== uid) throw new Error('La sesión de estudiante cambió.');
  return user;
};

const profileRef = (uid: string) => firebaseDatabase.ref(`/usuarios/${uid}`);
const PROFILE_READ_TIMEOUT_MS = 5000;

const parseProfile = (uid: string, value: unknown, authEmail: string | null): ProfileRead => {
  if (value === null) return { status: 'absent' };
  if (!isRecord(value)) return { status: 'incomplete' };

  const name = readString(value.nombre);
  if (!name) return { status: 'incomplete' };

  return {
    status: 'existing',
    profile: {
      uid,
      name,
      email: readString(value.email) ?? authEmail,
      preferences: readProfilePreferences(value),
    },
  };
};

export const readStudentProfile = async (uid: string, signal?: AbortSignal): Promise<ProfileRead> => {
  requireStudentSession(uid);
  // Una lectura rechazada se propaga; no equivale a un perfil ausente.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abort: (() => void) | undefined;
  try {
    const snapshot = await Promise.race([
      profileRef(uid).once('value'),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Tiempo de espera del perfil agotado.')), PROFILE_READ_TIMEOUT_MS);
        abort = () => reject(new Error('Lectura de perfil cancelada.'));
        signal?.addEventListener('abort', abort);
      }),
    ]);
    const user = requireStudentSession(uid);
    const parsed = parseProfile(uid, snapshot.val(), user.email);
    profileDebug('profile:read:result', { status: parsed.status });
    return parsed;
  } finally {
    clearTimeout(timer);
    if (abort) signal?.removeEventListener('abort', abort);
  }
};

export const completeStudentProfile = async (uid: string, name: string): Promise<StudentProfile> => {
  const user = requireStudentSession(uid);
  const trimmedName = name.trim();
  if (trimmedName.length < 3) throw new Error('El nombre debe tener al menos 3 caracteres.');

  // La transacción vuelve a aplicar el parche sobre la última versión si hay concurrencia.
  const result = await profileRef(uid).transaction((current: unknown) => {
    if (firebaseAuth.currentUser?.uid !== uid) return undefined;
    if (current !== null && !isRecord(current)) return undefined;

    const data = current ?? {};
    // Un perfil ya completo es histórico o se completó en otro dispositivo: no repararlo aquí.
    if (readString(data.nombre)) return undefined;

    return {
      ...data,
      nombre: trimmedName,
      email: readString(data.email) ?? user.email ?? '',
      rol: data.rol ?? 'estudiante',
      avatar: isLegacyAvatarId(data.avatar) ? data.avatar : NEW_ACCOUNT_LEGACY_AVATAR,
      ultimaConexion: data.ultimaConexion ?? database.ServerValue.TIMESTAMP,
    };
  }, undefined, false);

  requireStudentSession(uid);
  const profile = parseProfile(uid, result.snapshot.val(), user.email);
  if (profile.status !== 'existing') throw new Error('No se pudo completar el perfil.');
  return profile.profile;
};

export const recordStudentAccess = async (uid: string): Promise<void> => {
  requireStudentSession(uid);
  await profileRef(uid).update({ ultimaConexion: database.ServerValue.TIMESTAMP });
};

export type StudentPreferencePatch = Pick<ProfilePreferences, 'avatarPreferido' | 'facultadPreferida'> & {
  apodoPreferido?: string | null;
  personalizacionResuelta?: true;
};

export const updateStudentPreferences = async (
  uid: string,
  changes: StudentPreferencePatch,
  confirmed: ProfilePreferences,
): Promise<void> => {
  try {
    requireStudentSession(uid);
  } catch (error) {
    profileDebug('update:blocked', {
      reason: 'session-changed',
      ...describeError(error),
    });
    throw error;
  }
  const startedAt = Date.now();
  const inputFields = Object.keys(changes);
  const patch: StudentPreferencePatch = {};
  const { avatarPreferido, facultadPreferida, personalizacionResuelta } = changes;

  if (avatarPreferido !== undefined) {
    if (!isAvatarPreference(avatarPreferido)) {
      profileDebug('update:invalid', { reason: 'avatar', inputFields });
      throw new Error('Avatar no válido.');
    }
    patch.avatarPreferido = avatarPreferido;
  }
  if (facultadPreferida !== undefined) {
    if (!isSelectableFacultyPreference(facultadPreferida)) {
      profileDebug('update:invalid', { reason: 'faculty', inputFields });
      throw new Error('Facultad no válida.');
    }
    patch.facultadPreferida = facultadPreferida;
  }
  if (personalizacionResuelta === true) patch.personalizacionResuelta = true;
  if (changes.apodoPreferido !== undefined) {
    const id = changes.apodoPreferido;
    if (id !== null && !isProfileTagline(
      id,
      patch.avatarPreferido ?? confirmed.avatarPreferido,
      patch.facultadPreferida ?? confirmed.facultadPreferida,
    )) {
      profileDebug('update:invalid', { reason: 'tagline', inputFields });
      throw new Error('Apodo no válido.');
    }
    // RTDB interpreta null dentro de update como eliminación del campo.
    patch.apodoPreferido = id;
  }

  const fields = Object.keys(patch);
  if (!fields.length) {
    profileDebug('update:skip', { reason: 'empty-patch', inputFields });
  } else {
    try {
      profileDebug('update:firebase:start', { path: '/usuarios/{uid}', fields });
      await profileRef(uid).update(patch);
      profileDebug('update:firebase:success', {
        fields,
        durationMs: Date.now() - startedAt,
      });
    } catch (error) {
      profileDebug('update:firebase:error', {
        path: '/usuarios/{uid}',
        fields,
        durationMs: Date.now() - startedAt,
        ...describeError(error),
      });
      throw error;
    }
  }

  try {
    requireStudentSession(uid);
    profileDebug('update:post-session-ok', {
      durationMs: Date.now() - startedAt,
    });
  } catch (error) {
    profileDebug('update:post-session-lost', {
      durationMs: Date.now() - startedAt,
      ...describeError(error),
    });
    throw error;
  }
};
