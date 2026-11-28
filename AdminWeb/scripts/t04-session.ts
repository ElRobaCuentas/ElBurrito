import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deleteApp, initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase, goOffline } from 'firebase/database';
import {
  T04_AUTH_URL, T04_DATABASE_PORT, T04_FIREBASE_CONFIG, T04_HOST, T04_PROJECT,
} from '../src/shared/config/t04Emulators.ts';

export async function openT04Admin(candidateMode: 't04' | 'r02' = 't04') {
  const request = { redirect: 'error', signal: AbortSignal.timeout(3000) } as const;
  const [authConfig, loadedRules] = await Promise.all([
    fetch(`${T04_AUTH_URL}/emulator/v1/projects/${T04_PROJECT}/config`, request),
    fetch(`http://${T04_HOST}:${T04_DATABASE_PORT}/.settings/rules.json?ns=${T04_PROJECT}`, {
      ...request, headers: { Authorization: 'Bearer owner' },
    }),
  ]);
  assert.ok(authConfig.ok && loadedRules.ok, 'Inicie FirebaseLab con el modo T04.');
  assert.equal(typeof (await authConfig.json()).signIn?.allowDuplicateEmails, 'boolean');
  const candidate = new URL(candidateMode === 'r02'
    ? '../../FirebaseLab/rules/i03-i04-t03-r01-piloto.rules.json'
    : '../../FirebaseLab/rules/i03-i04-t03-piloto.rules.json', import.meta.url);
  assert.deepEqual((await loadedRules.json()).rules, JSON.parse(await readFile(candidate, 'utf8')).rules,
    'RTDB Emulator no tiene cargada la candidata esperada.');

  const app = initializeApp(T04_FIREBASE_CONFIG, `t04-${crypto.randomUUID()}`);
  const auth = getAuth(app);
  connectAuthEmulator(auth, T04_AUTH_URL);
  const db = getDatabase(app);
  connectDatabaseEmulator(db, T04_HOST, T04_DATABASE_PORT);
  const close = async () => {
    goOffline(db);
    try {
      if (auth.currentUser) await signOut(auth);
    } finally {
      await deleteApp(app);
    }
  };
  try {
    await signInWithEmailAndPassword(auth, '90000004@admin.com', 'T04-Admin-Local!');
    return { db, auth, close };
  } catch (error) {
    await close();
    throw error;
  }
}
