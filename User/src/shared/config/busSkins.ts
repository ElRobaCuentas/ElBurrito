export type BusSkinId = 'azul' | 'burro' | 'rojo';

export interface BusSkinOption {
  id: BusSkinId;
  label: string;
  image: any;
}

export const BUS_SKINS: BusSkinOption[] = [
  { id: 'azul', label: 'Azul', image: require('../../assets/buses/azul (1).png') },
  { id: 'burro', label: 'Burro', image: require('../../assets/buses/burro.png') },
  { id: 'rojo', label: 'Rojo', image: require('../../assets/buses/rojo.png') },
];

export const DEFAULT_BUS_SKIN_ID: BusSkinId = 'azul';

const BUS_SKIN_IDS = new Set<string>(BUS_SKINS.map(item => item.id));

export const isBusSkinId = (value: unknown): value is BusSkinId =>
  typeof value === 'string' && BUS_SKIN_IDS.has(value);

export const normalizeBusSkin = (value: unknown): BusSkinId =>
  isBusSkinId(value) ? value : DEFAULT_BUS_SKIN_ID;

export const getBusSkin = (id: unknown): BusSkinOption =>
  BUS_SKINS.find(item => item.id === normalizeBusSkin(id)) ?? BUS_SKINS[0];

export const getBusSkinIconName = (id: BusSkinId): string => `busSkin_${id}`;
