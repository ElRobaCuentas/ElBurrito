import AsyncStorage from '@react-native-async-storage/async-storage';

import { readProfilePreferences } from '../../../shared/config/avatars';
import type { StudentProfile } from './studentProfile';

const PROFILE_KEY = 'burrito-confirmed-profile';
const LEGACY_KEY = 'burrito-user-storage';
const omissionKey = (uid: string) => `burrito-profile-omission:${uid}`;

// Ordena escrituras y borrados locales aunque Auth cambie durante una operación.
let diskWrites = Promise.resolve();
const writeDisk = (write: () => Promise<void>): Promise<void> => {
  const result = diskWrites.then(write);
  diskWrites = result.catch(() => {});
  return result;
};

const readRecord = async (key: string): Promise<Record<string, unknown> | undefined> => {
  try {
    const raw = await AsyncStorage.getItem(key);
    const data: unknown = raw ? JSON.parse(raw) : undefined;
    return data && typeof data === 'object' && !Array.isArray(data)
      ? data as Record<string, unknown>
      : undefined;
  } catch {
    return undefined;
  }
};

const toProfile = (uid: string, name: unknown, email: unknown): StudentProfile | undefined =>
  typeof name === 'string' && name.trim()
    ? { uid, name, email: typeof email === 'string' ? email : null, preferences: {} }
    : undefined;

export const readStudentProfileCache = async (uid: string) => {
  await diskWrites;
  const [cached, legacy, omission] = await Promise.all([
    readRecord(PROFILE_KEY),
    readRecord(LEGACY_KEY),
    AsyncStorage.getItem(omissionKey(uid)).catch(() => null),
  ]);
  const confirmed = cached?.uid === uid ? toProfile(uid, cached.name, cached.email) : undefined;
  if (confirmed && cached) confirmed.preferences = readProfilePreferences(cached);

  const state = legacy?.state as Record<string, unknown> | undefined;
  const identity = state?.uuid === uid ? toProfile(uid, state.username, state.email) : undefined;
  return { profile: confirmed ?? identity, omissionPending: omission === 'true' };
};

export const writeStudentProfileCache = (profile: StudentProfile) =>
  writeDisk(() => AsyncStorage.setItem(PROFILE_KEY, JSON.stringify({
    uid: profile.uid,
    name: profile.name,
    email: profile.email,
    ...readProfilePreferences({ ...profile.preferences }),
  })));

export const clearStudentProfileCache = () =>
  writeDisk(() => AsyncStorage.multiRemove([PROFILE_KEY, LEGACY_KEY]));

export const writePendingOmission = (uid: string) =>
  writeDisk(() => AsyncStorage.setItem(omissionKey(uid), 'true'));

export const clearPendingOmission = (uid: string) =>
  writeDisk(() => AsyncStorage.removeItem(omissionKey(uid)));
