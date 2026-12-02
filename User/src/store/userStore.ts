import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AvatarId,
  FacultyId,
  SILHOUETTE_AVATAR,
  getAvatarGender,
  getFacultyTagline,
  normalizeProfile,
} from '../shared/config/avatars';

export type { AvatarId, FacultyId } from '../shared/config/avatars';

const resolveNickname = (faculty: FacultyId | null, avatar: AvatarId | null): string | null => {
  if (!faculty) return null;
  return getFacultyTagline(faculty, getAvatarGender(avatar));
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
  login: (uuid: string, username: string, avatar: string | null, email?: string, rol?: string, faculty?: unknown) => void;
  logout: () => void;
  setAvatar: (avatar: AvatarId) => void;
  setFaculty: (faculty: FacultyId | null) => void;
  setAvatarStyle: (avatar: AvatarId, faculty: FacultyId | null) => void;
  setHasHydrated: (state: boolean) => void;
}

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

      login: (uuid, username, avatar, email, _rol?, faculty?) => {
        if (!avatar || avatar === SILHOUETTE_AVATAR) {
          set({
            uuid,
            username,
            avatar: null,
            faculty: null,
            email: email ?? null,
            nickname: null,
            rol: 'estudiante',
            isLoggedIn: true,
          });
          return;
        }

        const profile = normalizeProfile(avatar, faculty);

        set({
          uuid,
          username,
          avatar: profile.avatar,
          faculty: profile.faculty,
          email: email ?? null,
          nickname: resolveNickname(profile.faculty, profile.avatar),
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
        avatar: state.avatar,
        faculty: state.faculty,
        nickname: state.nickname,
        email: state.email,
        rol: state.rol,
        isLoggedIn: state.isLoggedIn,
      }),
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error("Error al leer el disco duro:", error);
        }
        const current = state ?? useUserStore.getState();
        if (current.avatar) {
          const profile = normalizeProfile(current.avatar, current.faculty);
          useUserStore.setState({
            avatar: profile.avatar,
            faculty: profile.faculty,
            nickname: resolveNickname(profile.faculty, profile.avatar),
          });
        }
        // Pase lo que pase, le decimos a App.tsx que ya terminamos de cargar
        current.setHasHydrated(true);
      },
    }
  )
);
