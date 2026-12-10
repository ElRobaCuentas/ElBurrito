export interface FirebaseEnv {
  apiKey: string;
  authDomain: string;
  databaseURL: string;
  projectId: string;
  appId: string;
}

// Validar al consultar PULSO, sin bloquear el resto del panel por una URL pendiente.
export function readPulsoApiUrl(origin = import.meta.env?.VITE_PULSO_API_ORIGIN,
  production = import.meta.env?.PROD ?? false): string {
  if (import.meta.env?.DEV && import.meta.env.MODE === 'pulso-local') return '/api/pulso';
  if (!origin) {
    if (production) throw new Error('Falta configurar VITE_PULSO_API_ORIGIN.');
    return '/api/pulso';
  }
  const url = new URL(origin);
  if (url.protocol !== 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('VITE_PULSO_API_ORIGIN debe ser un origen HTTPS sin ruta ni credenciales.');
  }
  return `${url.origin}/api/pulso`;
}

// CRONO solo se habilita con el servidor local dedicado. En cualquier otro
// modo no se expone la API ni se realizan solicitudes de loopback.
export function readCronoApiUrl(dev = import.meta.env?.DEV,
  mode = import.meta.env?.MODE): string | null {
  return dev && mode === 'crono-local' ? '/api/crono/v1' : null;
}

// Valida las variables obligatorias de configuración de Firebase antes de
// inicializar la app. Si falta alguna, falla al iniciar con un mensaje claro
// en lugar de producir errores difíciles de diagnosticar más adelante.
// Las variables VITE_* son configuración cliente: no son secretos.
export const readFirebaseEnv = (): FirebaseEnv => {
  const apiKey = import.meta.env.VITE_FIREBASE_API_KEY;
  const authDomain = import.meta.env.VITE_FIREBASE_AUTH_DOMAIN;
  const databaseURL = import.meta.env.VITE_FIREBASE_DATABASE_URL;
  const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID;
  const appId = import.meta.env.VITE_FIREBASE_APP_ID;

  const missing: string[] = [];
  if (!apiKey || !apiKey.trim()) missing.push('VITE_FIREBASE_API_KEY');
  if (!authDomain || !authDomain.trim()) missing.push('VITE_FIREBASE_AUTH_DOMAIN');
  if (!databaseURL || !databaseURL.trim()) missing.push('VITE_FIREBASE_DATABASE_URL');
  if (!projectId || !projectId.trim()) missing.push('VITE_FIREBASE_PROJECT_ID');
  if (!appId || !appId.trim()) missing.push('VITE_FIREBASE_APP_ID');

  if (missing.length > 0) {
    throw new Error(
      `Configuración de Firebase incompleta. Faltan las variables: ${missing.join(', ')}. ` +
        'Revisá el archivo .env (ver .env.example).',
    );
  }

  return { apiKey, authDomain, databaseURL, projectId, appId };
};
