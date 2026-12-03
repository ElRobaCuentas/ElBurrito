import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import {
  DEFAULT_BUS_SKIN_ID,
  normalizeBusSkin,
  type BusSkinId,
} from '../shared/config/busSkins';

const STORAGE_KEY = '@burrito_bus_skin';

interface BusSkinState {
  skin: BusSkinId;
  restore: () => Promise<void>;
  save: (skin: BusSkinId) => Promise<boolean>;
}

export const useBusSkinStore = create<BusSkinState>((set, get) => {
  let restoration: Promise<void> | undefined;
  let confirmed = false;
  let writes = Promise.resolve();

  return {
    skin: DEFAULT_BUS_SKIN_ID,
    restore: () => {
      if (confirmed) return Promise.resolve();
      restoration ??= (async () => {
        try {
          const skin = normalizeBusSkin(await AsyncStorage.getItem(STORAGE_KEY));
          if (!confirmed) {
            confirmed = true;
            set({ skin });
          }
        } catch {
          // El mapa puede seguir usando el icono original.
        }
      })();
      return restoration;
    },
    save: skin => {
      const next = normalizeBusSkin(skin);
      const save = writes.then(async () => {
        if (confirmed && get().skin === next) return false;

        // Sin una lectura confirmada, incluso Original es una elección explícita.
        await AsyncStorage.setItem(STORAGE_KEY, next);
        const changed = get().skin !== next;
        confirmed = true;
        set({ skin: next });
        return changed;
      });
      writes = save.then(() => {}, () => {});
      return save;
    },
  };
});
