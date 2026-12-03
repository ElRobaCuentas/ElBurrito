import auth from '@react-native-firebase/auth';
import analytics from '@react-native-firebase/analytics';
import { GoogleSignin } from '@react-native-google-signin/google-signin';

import { firebaseAuth } from '../../../shared/config/firebase';
import { useUserStore } from '../../../store/userStore';
import { StudentProfile, readStudentProfile, recordStudentAccess, requireStudentSession } from './studentProfile';

export type StudentSignInMethod = 'email' | 'google';

export const resolveStudentSignIn = async (uid: string) => {
  const result = await readStudentProfile(uid);
  if (result.status === 'existing') return result;

  const user = requireStudentSession(uid);
  return {
    status: 'confirm-name' as const,
    uid,
    displayName: user.displayName ?? '',
  };
};

export const signInStudentWithGoogle = async () => {
  await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
  // Limpiar la caché mantiene el selector de cuentas de Google.
  await GoogleSignin.signOut();

  const result = await GoogleSignin.signIn();
  if (result.type === 'cancelled') return { status: 'cancelled' as const };
  const idToken = result.data.idToken;
  if (!idToken) throw new Error('No se obtuvo el token de Google.');

  const credential = auth.GoogleAuthProvider.credential(idToken);
  const { user } = await firebaseAuth.signInWithCredential(credential);
  return resolveStudentSignIn(user.uid);
};

export const enterStudentSession = (profile: StudentProfile, method: StudentSignInMethod): void => {
  requireStudentSession(profile.uid);
  useUserStore.getState().login(profile.uid, profile.name, profile.preferences, profile.email);

  // La telemetría y el último acceso no bloquean una sesión válida.
  recordStudentAccess(profile.uid).catch(() => {});
  const logEvent = async () => analytics().logEvent(`sesion_${method}`);
  logEvent().catch(() => {});
};

export const cancelStudentProfileConfirmation = async (uid: string, method: StudentSignInMethod): Promise<void> => {
  if (firebaseAuth.currentUser?.uid !== uid) return;

  await firebaseAuth.signOut();
  if (method === 'google' && !firebaseAuth.currentUser) {
    const clearGoogleSession = async () => GoogleSignin.signOut();
    clearGoogleSession().catch(() => {});
  }
};
