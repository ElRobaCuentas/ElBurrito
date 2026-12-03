import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AvatarId,
  FacultyId,
  ProfilePreferences,
  getAvatarGender,
  getFacultyTagline,
  normalizeProfile,
} from '../shared/config/avatars';

export type { AvatarId, FacultyId } from '../shared/config/avatars';

const resolveNickname = (faculty: FacultyId | null, avatar: AvatarId | null): string | null => {
  const gender = getAvatarGender(avatar);
  return faculty && gender ? getFacultyTagline(faculty, gender) : null;
};

export interface UserState {
  uuid: string | null;
  username: string | null;
  avatar: AvatarId | null;
  faculty: FacultyId | null;
  nickname: string | null;
  email: string | null;
  rol: 'estudiante' | null;
  isLoggedIn: boolean;
  _hasHydrated: boolean;
  login: (uuid: string, username: string, preferences: ProfilePreferences, email: string | null) => void;
  logout: () => void;
  setAvatar: (avatar: AvatarId) => void;
  setFaculty: (faculty: FacultyId | null) => void;
  setAvatarStyle: (avatar: AvatarId, faculty: FacultyId | null) => void;
  setHasHydrated: (state: boolean) => void;
}

type PersistedUser = Partial<Pick<UserState, 'uuid' | 'username' | 'email' | 'rol' | 'isLoggedIn'>> & ProfilePreferences;

export const useUserStore = create<UserState>()(
  persist(
    (set, get) => ({
      uuid: null,
      username: null,
      avatar: null,
      faculty: null,
      nickname: null,
      email: null,
      rol: null,
      isLoggedIn: false,
      _hasHydrated: false,

      login: (uuid, username, preferences, email) => {
        const { avatar, faculty } = normalizeProfile(preferences.avatarPreferido, preferences.facultadPreferida);

        set({
          uuid,
          username,
          avatar,
          faculty,
          email,
          nickname: resolveNickname(faculty, avatar),
          rol: 'estudiante',
          isLoggedIn: true,
        });
      },

      logout: () => {
        set({ uuid: null, username: null, avatar: null, faculty: null, nickname: null, email: null, rol: null, isLoggedIn: false });
      },

      setAvatar: (avatar) => {
        const current = get();
        set({ avatar, nickname: resolveNickname(current.faculty, avatar) });
      },

      setFaculty: (faculty) => {
        const current = get();
        set({ faculty, nickname: resolveNickname(faculty, current.avatar) });
      },

      setAvatarStyle: (avatar, faculty) => {
        set({ avatar, faculty, nickname: resolveNickname(faculty, avatar) });
      },

      setHasHydrated: (state) => set({ _hasHydrated: state }),
    }),
    {
      name: 'burrito-user-storage',
      storage: createJSONStorage(() => AsyncStorage),
      partialize: (state) => ({
        uuid: state.uuid,
        username: state.username,
        avatarPreferido: state.avatar ?? undefined,
        facultadPreferida: state.faculty ?? undefined,
        email: state.email,
        rol: state.rol,
        isLoggedIn: state.isLoggedIn,
      }),
      merge: (persisted, current) => {
        const saved = persisted as PersistedUser | undefined;
        // No interpretar avatar, facultad ni apodo del almacenamiento anterior como elecciones.
        const { avatar, faculty } = normalizeProfile(saved?.avatarPreferido, saved?.facultadPreferida);
        return {
          ...current,
          uuid: saved?.uuid ?? null,
          username: saved?.username ?? null,
          email: saved?.email ?? null,
          rol: saved?.rol ?? null,
          isLoggedIn: saved?.isLoggedIn === true,
          avatar,
          faculty,
          nickname: resolveNickname(faculty, avatar),
        };
      },
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error("Error al leer el disco duro:", error);
        }
        const current = state ?? useUserStore.getState();
        // Pase lo que pase, le decimos a App.tsx que ya terminamos de cargar
        current.setHasHydrated(true);
      },
    }
  )
);
