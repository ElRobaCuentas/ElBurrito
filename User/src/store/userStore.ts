import { create } from 'zustand';
import { firebaseAuth, firebaseDatabase } from '../shared/config/firebase';
import { getAvatarGender, getFacultyTagline, normalizeProfile } from '../shared/config/avatars';
import type { AvatarId, FacultyId, ProfilePreferences } from '../shared/config/avatars';
import { readStudentProfile, updateStudentPreferences } from '../features/auth/services/studentProfile';
import type { StudentProfile, StudentPreferencePatch } from '../features/auth/services/studentProfile';
import {
  clearPendingOmission,
  clearStudentProfileCache,
  readStudentProfileCache,
  writePendingOmission,
  writeStudentProfileCache,
} from '../features/auth/services/studentProfileCache';

export type { AvatarId, FacultyId } from '../shared/config/avatars';

interface UserState {
  uuid: string | null;
  username: string | null;
  email: string | null;
  avatar: AvatarId | null;
  faculty: FacultyId | null;
  nickname: string | null;
  preferences: ProfilePreferences;
  isLoggedIn: boolean;
  _hasHydrated: boolean;
  profileStatus: 'idle' | 'pending' | 'confirmed' | 'unavailable';
  isSavingPreferences: boolean;
  hasPendingOmission: boolean;
  login: (profile: StudentProfile) => void;
  logout: () => void;
  observeSession: () => () => void;
  refreshProfile: () => Promise<void>;
  savePreferences: (changes: StudentPreferencePatch) => Promise<void>;
  omitPersonalization: () => Promise<void>;
}

export const selectPersonalizationResolved = (state: UserState): boolean =>
  state.hasPendingOmission || state.preferences.personalizacionResuelta === true;

const emptyProfile = {
  uuid: null, username: null, email: null, avatar: null, faculty: null, nickname: null,
  preferences: {}, isLoggedIn: false, hasPendingOmission: false, isSavingPreferences: false,
} as const;

const viewProfile = (profile: StudentProfile) => {
  const { avatar, faculty } = normalizeProfile(profile.preferences.avatarPreferido, profile.preferences.facultadPreferida);
  const gender = getAvatarGender(avatar);
  return {
    uuid: profile.uid, username: profile.name, email: profile.email, preferences: profile.preferences,
    avatar, faculty, nickname: faculty && gender ? getFacultyTagline(faculty, gender) : null,
    isLoggedIn: true,
  };
};

export const useUserStore = create<UserState>()((set, get) => {
  let generation = 0;
  let restoreUid: string | null = null;
  let connected = false;
  let canWrite = false;
  let refreshAfterSave = false;
  let stopRead: (() => void) | undefined;
  let omissionSync: object | undefined;

  const isCurrent = (uid: string, captured: number) =>
    generation === captured && firebaseAuth.currentUser?.uid === uid;

  const invalidate = () => {
    generation += 1;
    restoreUid = null;
    canWrite = false;
    refreshAfterSave = false;
    stopRead?.();
    omissionSync = undefined;
  };

  const applyConfirmed = (profile: StudentProfile) => {
    canWrite = true;
    set({ ...viewProfile(profile), profileStatus: 'confirmed' });
    writeStudentProfileCache(profile).catch(() => {});
    if (profile.preferences.personalizacionResuelta && get().hasPendingOmission) {
      set({ hasPendingOmission: false });
      clearPendingOmission(profile.uid).catch(() => {});
    }
  };

  const syncOmission = () => {
    if (!connected || !canWrite || !get().hasPendingOmission || get().isSavingPreferences || omissionSync) return;
    const token = {};
    omissionSync = token;
    get().savePreferences({ personalizacionResuelta: true }).catch(() => {}).finally(() => {
      if (omissionSync === token) omissionSync = undefined;
    });
  };

  return {
    ...emptyProfile,
    _hasHydrated: false,
    profileStatus: 'idle',

    login: profile => {
      if (firebaseAuth.currentUser?.uid !== profile.uid) return;
      invalidate();
      const captured = generation;
      set({ ...emptyProfile, _hasHydrated: true });
      applyConfirmed(profile);
      readStudentProfileCache(profile.uid).then(({ omissionPending }) => {
        if (!isCurrent(profile.uid, captured) || !omissionPending) return;
        if (get().preferences.personalizacionResuelta) {
          clearPendingOmission(profile.uid).catch(() => {});
        } else {
          set({ hasPendingOmission: true });
          syncOmission();
        }
      }).catch(() => {});
    },

    logout: () => {
      invalidate();
      set({ ...emptyProfile, profileStatus: 'idle', _hasHydrated: true });
      clearStudentProfileCache().catch(() => {});
    },

    observeSession: () => {
      let initial = true;
      let previousUid: string | null = null;
      const stopAuth = firebaseAuth.onAuthStateChanged(user => {
        const uid = user?.uid ?? null;
        if (uid !== (firebaseAuth.currentUser?.uid ?? null)) return;
        if (!initial) {
          if (uid !== previousUid && (restoreUid || (get().uuid && get().uuid !== uid))) get().logout();
          previousUid = uid;
          return;
        }

        initial = false;
        previousUid = uid;
        if (!uid) { get().logout(); return; }
        if (get().uuid === uid && get().isLoggedIn) return;
        invalidate();
        const captured = generation;
        restoreUid = uid;
        set({ ...emptyProfile, profileStatus: 'pending', _hasHydrated: false });
        readStudentProfileCache(uid).then(({ profile, omissionPending }) => {
          if (!isCurrent(uid, captured)) return;
          set({ ...(profile ? viewProfile(profile) : {}), hasPendingOmission: omissionPending, _hasHydrated: true });
          return get().refreshProfile();
        }).catch(() => {});
      });

      const connection = firebaseDatabase.ref('.info/connected');
      const onConnection = connection.on('value', snapshot => {
        connected = snapshot.val() === true;
        if (connected) get().refreshProfile().catch(() => {});
        else if (stopRead) {
          stopRead();
          set({ profileStatus: 'unavailable' });
        }
      });
      return () => {
        stopAuth();
        connection.off('value', onConnection);
        connected = false;
        if (restoreUid && !get().isLoggedIn) invalidate();
        else stopRead?.();
      };
    },

    refreshProfile: async () => {
      const uid = get().uuid ?? restoreUid;
      if (!uid || !connected || !get()._hasHydrated || stopRead) return;
      if (get().isSavingPreferences) {
        refreshAfterSave = true;
        return;
      }
      const captured = generation;
      if (!isCurrent(uid, captured)) return;

      const reading = new AbortController();
      const cancel = () => {
        if (stopRead === cancel) stopRead = undefined;
        reading.abort();
      };
      stopRead = cancel;
      set({ profileStatus: 'pending' });
      try {
        const result = await readStudentProfile(uid, reading.signal);
        if (stopRead !== cancel || !isCurrent(uid, captured)) return;
        if (result.status === 'existing') {
          restoreUid = null;
          applyConfirmed(result.profile);
        } else {
          canWrite = false;
          set({ profileStatus: 'unavailable' });
        }
      } catch {
        if (stopRead === cancel && isCurrent(uid, captured)) set({ profileStatus: 'unavailable' });
      } finally {
        if (stopRead === cancel) {
          cancel();
          if (get().isLoggedIn && isCurrent(uid, captured)) syncOmission();
        }
      }
    },

    savePreferences: async changes => {
      const { uuid, username, email, preferences } = get();
      const captured = generation;
      if (!uuid || !username || !isCurrent(uuid, captured)) throw new Error('La sesión de estudiante cambió.');
      if (!connected) throw new Error('Sin conexión con Firebase.');
      if (!canWrite) throw new Error('El perfil remoto todavía no fue confirmado.');
      if (get().isSavingPreferences) throw new Error('Hay un guardado pendiente.');
      const patch: StudentPreferencePatch = {};
      if (changes.avatarPreferido !== undefined && changes.avatarPreferido !== preferences.avatarPreferido) {
        patch.avatarPreferido = changes.avatarPreferido;
      }
      if (changes.facultadPreferida !== undefined && changes.facultadPreferida !== preferences.facultadPreferida) {
        patch.facultadPreferida = changes.facultadPreferida;
      }
      if (changes.personalizacionResuelta === true && preferences.personalizacionResuelta !== true) {
        patch.personalizacionResuelta = true;
      }
      if (!Object.keys(patch).length) return;

      const interruptedRead = Boolean(stopRead);
      stopRead?.();
      set({ isSavingPreferences: true });
      try {
        await updateStudentPreferences(uuid, patch);
        if (!isCurrent(uuid, captured)) throw new Error('La sesión de estudiante cambió.');
        applyConfirmed({ uid: uuid, name: username, email, preferences: { ...preferences, ...patch } });
      } finally {
        if (isCurrent(uuid, captured)) {
          set({ isSavingPreferences: false });
          const shouldRefresh = interruptedRead || refreshAfterSave;
          refreshAfterSave = false;
          if (shouldRefresh) get().refreshProfile().catch(() => {});
          else syncOmission();
        }
      }
    },

    omitPersonalization: async () => {
      const { uuid } = get();
      const captured = generation;
      if (!uuid || !isCurrent(uuid, captured)) throw new Error('La sesión de estudiante cambió.');
      if (selectPersonalizationResolved(get())) return;
      set({ hasPendingOmission: true });
      try {
        await writePendingOmission(uuid);
      } finally {
        if (isCurrent(uuid, captured)) syncOmission();
      }
    },
  };
});
