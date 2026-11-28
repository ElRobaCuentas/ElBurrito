import { initializeApp } from 'firebase/app';
import { connectAuthEmulator, getAuth, type Auth } from 'firebase/auth';
import { connectDatabaseEmulator, getDatabase } from 'firebase/database';
import { readFirebaseEnv } from './env';
import { T04_AUTH_URL, T04_DATABASE_PORT, T04_FIREBASE_CONFIG, T04_HOST } from './t04Emulators';

// Modo explícito de desarrollo: proyecto sin recursos reales, sin leer .env.
const local = import.meta.env.DEV && import.meta.env.MODE === 'pulso-local';
const t04 = import.meta.env.DEV && import.meta.env.MODE === 't04-local';
const firebaseConfig = t04 ? T04_FIREBASE_CONFIG : local ? {
  apiKey: 'local-emulator', authDomain: 'demo-pulso-api.firebaseapp.com',
  databaseURL: 'https://demo-pulso-api.firebaseio.com', projectId: 'demo-pulso-api',
  appId: 'local-pulso-central',
} : readFirebaseEnv();

export { firebaseConfig };

const app = initializeApp(firebaseConfig);

export const firebaseAuth = getAuth(app);
export const firebaseDatabase = getDatabase(app);

if (local) {
  connectAuthEmulator(firebaseAuth, 'http://127.0.0.1:19099');
  connectDatabaseEmulator(firebaseDatabase, '127.0.0.1', 19000);
}

export function connectT04TemporaryAuth(auth: Auth) {
  if (t04) connectAuthEmulator(auth, T04_AUTH_URL);
}

if (t04) {
  connectT04TemporaryAuth(firebaseAuth);
  connectDatabaseEmulator(firebaseDatabase, T04_HOST, T04_DATABASE_PORT);
}
