export const T04_HOST = '127.0.0.1';
export const T04_AUTH_PORT = 9099;
export const T04_DATABASE_PORT = 9000;
export const T04_PROJECT = 'demo-el-burrito-i03i04';
export const T04_AUTH_URL = `http://${T04_HOST}:${T04_AUTH_PORT}`;
export const T04_FIREBASE_CONFIG = {
  apiKey: 'local-emulator',
  authDomain: `${T04_PROJECT}.firebaseapp.com`,
  databaseURL: `http://${T04_HOST}:${T04_DATABASE_PORT}/?ns=${T04_PROJECT}`,
  projectId: T04_PROJECT,
  appId: 'local-t04-central',
};
