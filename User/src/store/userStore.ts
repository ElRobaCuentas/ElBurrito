import { create } from 'zustand';
import { firebaseAuth, firebaseDatabase } from '../shared/config/firebase';
import { getFacultyTagline, getPortraitCategory, normalizeProfile, readProfilePreferences } from '../shared/config/avatars';
import type { ProfileAvatar, FacultyId, ProfilePreferences } from '../shared/config/avatars';
import { readStudentProfile, updateStudentPreferences } from '../features/auth/services/studentProfile';
import type { StudentProfile, StudentPreferencePatch } from '../features/auth/services/studentProfile';
import { describeError, profileDebug } from '../features/auth/services/profileDebug';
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
  avatar: ProfileAvatar | null;
  faculty: FacultyId | null;
  taglineId: string | null;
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

export const selectNeedsPersonalization = (state: UserState): boolean =>
  state.isLoggedIn && !selectPersonalizationResolved(state);

const emptyProfile = {
  uuid: null, username: null, email: null, avatar: null, faculty: null, taglineId: null, nickname: null,
  preferences: {}, isLoggedIn: false, hasPendingOmission: false, isSavingPreferences: false,
} as const;

const viewProfile = (profile: StudentProfile) => {
  const { avatar, faculty, taglineId } = normalizeProfile(
    profile.preferences.avatarPreferido, profile.preferences.facultadPreferida, profile.preferences.apodoPreferido,
  );
  const portraitCategory = getPortraitCategory(avatar);
  return {
    uuid: profile.uid, username: profile.name, email: profile.email, preferences: profile.preferences,
    avatar, faculty, taglineId,
    nickname: faculty && portraitCategory ? getFacultyTagline(faculty, portraitCategory, taglineId) : null,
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
    const resolved = profile.preferences.personalizacionResuelta === true
      || get().preferences.personalizacionResuelta === true;
    const confirmed = resolved && profile.preferences.personalizacionResuelta !== true
      ? { ...profile, preferences: { ...profile.preferences, personalizacionResuelta: true as const } }
      : profile;
    profileDebug('profile:apply-confirmed', {
      resolved: confirmed.preferences.personalizacionResuelta === true,
      pendingOmission: get().hasPendingOmission,
    });
    set({ ...viewProfile(confirmed), profileStatus: 'confirmed' });
    writeStudentProfileCache(confirmed).catch(() => {});
    if (confirmed.preferences.personalizacionResuelta && get().hasPendingOmission) {
      set({ hasPendingOmission: false });
      clearPendingOmission(confirmed.uid).catch(() => {});
    }
  };

  const syncOmission = () => {
    const pendingOmission = get().hasPendingOmission;
    const storeSaving = get().isSavingPreferences;
    if (!connected || !canWrite || !pendingOmission || storeSaving || omissionSync) {
      if (pendingOmission) {
        profileDebug('omission:sync:blocked', {
          reason: !connected
            ? 'not-connected'
            : !canWrite
              ? 'profile-not-confirmed'
              : storeSaving
                ? 'save-in-flight'
                : 'already-syncing',
        });
      }
      return;
    }
    profileDebug('omission:sync:start', { fields: ['personalizacionResuelta'] });
    const token = {};
    omissionSync = token;
    get()
      .savePreferences({ personalizacionResuelta: true })
      .then(() => {
        profileDebug('omission:sync:resolved');
      })
      .catch(error => {
        profileDebug('omission:sync:rejected', describeError(error));
      })
      .finally(() => {
        if (omissionSync === token) omissionSync = undefined;
      });
  };

  return {
    ...emptyProfile,
    _hasHydrated: false,
    profileStatus: 'idle',

    login: profile => {
      profileDebug('profile:login', {
        authPresent: Boolean(firebaseAuth.currentUser),
        uidMatchesAuth: firebaseAuth.currentUser?.uid === profile.uid,
        resolved: profile.preferences.personalizacionResuelta === true,
      });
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
        profileDebug('auth:session', {
          authenticated: Boolean(uid),
          initial,
        });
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
        profileDebug('rtdb:connection', { connected });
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
      if (!uid || !connected || !get()._hasHydrated || stopRead) {
        profileDebug('profile:refresh:skip', {
          reason: !uid
            ? 'missing-uid'
            : !connected
              ? 'not-connected'
              : !get()._hasHydrated
                ? 'not-hydrated'
                : 'read-in-flight',
        });
        return;
      }
      if (get().isSavingPreferences) {
        profileDebug('profile:refresh:deferred', { reason: 'save-in-flight' });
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
      profileDebug('profile:refresh:start');
      try {
        const result = await readStudentProfile(uid, reading.signal);
        if (stopRead !== cancel || !isCurrent(uid, captured)) return;
        if (result.status === 'existing') {
          restoreUid = null;
          profileDebug('profile:refresh:confirmed', {
            resolved: result.profile.preferences.personalizacionResuelta === true,
          });
          applyConfirmed(result.profile);
        } else {
          canWrite = false;
          profileDebug('profile:refresh:unavailable');
          set({ profileStatus: 'unavailable' });
        }
      } catch (error) {
        profileDebug('profile:refresh:error', describeError(error));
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
      const authUid = firebaseAuth.currentUser?.uid;
      const uidMatchesAuth = Boolean(uuid && authUid === uuid);
      const sessionCurrent = uuid ? isCurrent(uuid, captured) : false;
      const storeSaving = get().isSavingPreferences;
      profileDebug('store:save:entry', {
        hasUuid: Boolean(uuid),
        hasUsername: Boolean(username),
        hasEmail: Boolean(email),
        connected,
        canWrite,
        authPresent: Boolean(authUid),
        uidMatchesAuth,
        sessionCurrent: uuid ? sessionCurrent : false,
        profileStatus: get().profileStatus,
        hydrated: get()._hasHydrated,
        storeSaving,
        pendingOmission: get().hasPendingOmission,
        inputFields: Object.keys(changes),
      });
      if (!uuid || !username || !sessionCurrent) {
        profileDebug('store:save:blocked', {
          reason: !uuid
            ? 'missing-session-uid'
            : !username
              ? 'missing-session-name'
              : 'session-changed',
          uidMatchesAuth,
          connected,
          canWrite,
        });
        throw new Error('La sesión de estudiante cambió.');
      }
      if (!connected) {
        profileDebug('store:save:blocked', {
          reason: 'not-connected',
          uidMatchesAuth,
          connected,
          canWrite,
        });
        throw new Error('Sin conexión con Firebase.');
      }
      if (!canWrite) {
        profileDebug('store:save:blocked', {
          reason: 'profile-not-confirmed',
          uidMatchesAuth,
          connected,
          canWrite,
        });
        throw new Error('El perfil remoto todavía no fue confirmado.');
      }
      if (storeSaving) {
        profileDebug('store:save:blocked', {
          reason: 'save-in-flight',
          uidMatchesAuth,
          connected,
          canWrite,
        });
        throw new Error('Hay un guardado pendiente.');
      }
      const patch: StudentPreferencePatch = {};
      if (changes.avatarPreferido !== undefined && changes.avatarPreferido !== preferences.avatarPreferido) {
        patch.avatarPreferido = changes.avatarPreferido;
      }
      if (changes.facultadPreferida !== undefined && changes.facultadPreferida !== preferences.facultadPreferida) {
        patch.facultadPreferida = changes.facultadPreferida;
      }
      const contextChanged = patch.facultadPreferida !== undefined || (
        patch.avatarPreferido !== undefined &&
        getPortraitCategory(patch.avatarPreferido) !== getPortraitCategory(preferences.avatarPreferido)
      );
      if (changes.apodoPreferido !== undefined && (contextChanged || changes.apodoPreferido !== preferences.apodoPreferido)) {
        patch.apodoPreferido = changes.apodoPreferido;
      } else if (contextChanged) {
        patch.apodoPreferido = null;
      }
      if (changes.personalizacionResuelta === true && preferences.personalizacionResuelta !== true) {
        patch.personalizacionResuelta = true;
      }
      const patchFields = Object.keys(patch);
      if (!patchFields.length) {
        profileDebug('store:save:noop', {
          reason: 'no-effective-change',
          inputFields: Object.keys(changes),
        });
        return;
      }
      const omissionOnly =
        patchFields.length === 1 && patch.personalizacionResuelta === true;
      const origin = omissionOnly && get().hasPendingOmission ? 'omission-sync' : 'user-save';

      const interruptedRead = Boolean(stopRead);
      stopRead?.();
      set({ isSavingPreferences: true });
      const startedAt = Date.now();
      profileDebug('store:save:patch', { origin, fields: patchFields });
      profileDebug('store:update:start', {
        origin,
        fields: patchFields,
        profileStatus: get().profileStatus,
      });
      try {
        await updateStudentPreferences(uuid, patch, preferences);
        const sessionStillCurrent = isCurrent(uuid, captured);
        profileDebug('store:update:success', {
          origin,
          fields: patchFields,
          durationMs: Date.now() - startedAt,
          sessionStillCurrent,
        });
        if (!sessionStillCurrent) throw new Error('La sesión de estudiante cambió.');
        applyConfirmed({ uid: uuid, name: username, email, preferences: readProfilePreferences({ ...preferences, ...patch }) });
      } catch (error) {
        profileDebug('store:update:error', {
          origin,
          fields: patchFields,
          durationMs: Date.now() - startedAt,
          ...describeError(error),
        });
        throw error;
      } finally {
        const sessionStillCurrent = isCurrent(uuid, captured);
        profileDebug('store:save:end', {
          origin,
          fields: patchFields,
          durationMs: Date.now() - startedAt,
          sessionStillCurrent,
          refreshPending: refreshAfterSave,
        });
        if (sessionStillCurrent) {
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
      const authUid = firebaseAuth.currentUser?.uid;
      profileDebug('store:omit:entry', {
        hasUuid: Boolean(uuid),
        authPresent: Boolean(authUid),
        uidMatchesAuth: Boolean(uuid && authUid === uuid),
        resolved: selectPersonalizationResolved(get()),
      });
      if (!uuid || !isCurrent(uuid, captured)) {
        profileDebug('store:omit:blocked', {
          reason: !uuid ? 'missing-session-uid' : 'session-changed',
        });
        throw new Error('La sesión de estudiante cambió.');
      }
      if (selectPersonalizationResolved(get())) {
        profileDebug('store:omit:noop', { reason: 'already-resolved' });
        return;
      }
      set({ hasPendingOmission: true });
      profileDebug('omission:marker:start');
      try {
        await writePendingOmission(uuid);
        profileDebug('omission:marker:written');
      } catch (error) {
        profileDebug('omission:marker:error', describeError(error));
        throw error;
      } finally {
        if (isCurrent(uuid, captured)) syncOmission();
      }
    },
  };
});
