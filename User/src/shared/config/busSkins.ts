import type { ImageRequireSource } from 'react-native';

export type BusSkinId = 'original' | 'rojo';

export interface BusSkinOption {
  id: BusSkinId;
  label: string;
  previewImage: ImageRequireSource;
  mapImage: ImageRequireSource;
}

export const BUS_SKINS: readonly BusSkinOption[] = [
  {
    id: 'original',
    label: 'Celeste',
    previewImage: require('../../assets/buses/azul.png'),
    mapImage: require('../../assets/bus.png'),
  },
  {
    id: 'rojo',
    label: 'Rojo',
    previewImage: require('../../assets/buses/rojo.png'),
    mapImage: require('../../assets/buses/bus-red.png'),
  },
];

export const DEFAULT_BUS_SKIN_ID: BusSkinId = 'original';

const BUS_SKIN_IDS = new Set<string>(BUS_SKINS.map(item => item.id));

export const isBusSkinId = (value: unknown): value is BusSkinId =>
  typeof value === 'string' && BUS_SKIN_IDS.has(value);

export const normalizeBusSkin = (value: unknown): BusSkinId =>
  isBusSkinId(value) ? value : DEFAULT_BUS_SKIN_ID;

export const getBusSkin = (id: unknown): BusSkinOption =>
  BUS_SKINS.find(item => item.id === normalizeBusSkin(id)) ?? BUS_SKINS[0];

export const getBusSkinIconName = (id: BusSkinId): string =>
  id === DEFAULT_BUS_SKIN_ID ? 'busIcon' : 'busIconRed';
