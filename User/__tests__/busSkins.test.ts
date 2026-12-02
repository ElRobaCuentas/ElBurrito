import {
  BUS_SKINS,
  DEFAULT_BUS_SKIN_ID,
  getBusSkin,
  getBusSkinIconName,
  isBusSkinId,
  normalizeBusSkin,
} from '../src/shared/config/busSkins';

describe('bus skins', () => {
  it('expone tres skins con ids únicos y default azul', () => {
    expect(BUS_SKINS).toHaveLength(3);
    expect(new Set(BUS_SKINS.map(item => item.id)).size).toBe(3);
    expect(DEFAULT_BUS_SKIN_ID).toBe('azul');
  });

  it('valida ids conocidos', () => {
    expect(isBusSkinId('azul')).toBe(true);
    expect(isBusSkinId('burro')).toBe(true);
    expect(isBusSkinId('rojo')).toBe(true);
    expect(isBusSkinId('inexistente')).toBe(false);
    expect(isBusSkinId(null)).toBe(false);
  });

  it('normaliza valores inválidos al default', () => {
    expect(normalizeBusSkin('azul')).toBe('azul');
    expect(normalizeBusSkin('rojo')).toBe('rojo');
    expect(normalizeBusSkin('legacy')).toBe(DEFAULT_BUS_SKIN_ID);
    expect(normalizeBusSkin(undefined)).toBe(DEFAULT_BUS_SKIN_ID);
  });

  it('resuelve skin e icono de mapa', () => {
    expect(getBusSkin('burro').id).toBe('burro');
    expect(getBusSkin('desconocida').id).toBe(DEFAULT_BUS_SKIN_ID);
    expect(getBusSkinIconName('azul')).toBe('busSkin_azul');
  });
});
