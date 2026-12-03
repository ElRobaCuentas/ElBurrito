import {
  BUS_SKINS,
  DEFAULT_BUS_SKIN_ID,
  getBusSkin,
  getBusSkinIconName,
  isBusSkinId,
  normalizeBusSkin,
} from '../src/shared/config/busSkins';

describe('bus skins', () => {
  it('ofrece exactamente Original y Rojo, con Original por defecto', () => {
    expect(BUS_SKINS.map(({ id, label }) => [id, label])).toEqual([
      ['original', 'Original'], ['rojo', 'Rojo'],
    ]);
    expect(DEFAULT_BUS_SKIN_ID).toBe('original');
  });

  it('valida ids conocidos', () => {
    expect(isBusSkinId('original')).toBe(true);
    expect(isBusSkinId('azul')).toBe(false);
    expect(isBusSkinId('burro')).toBe(false);
    expect(isBusSkinId('rojo')).toBe(true);
    expect(isBusSkinId('inexistente')).toBe(false);
    expect(isBusSkinId(null)).toBe(false);
  });

  it.each([undefined, null, '', 'legacy', 'azul', 'burro', 'ROJO', 1, {}])('normaliza %p a Original', value => {
    expect(normalizeBusSkin(value)).toBe(DEFAULT_BUS_SKIN_ID);
    expect(normalizeBusSkin('rojo')).toBe('rojo');
  });

  it('vincula cada tarjeta a su vista detallada y a un icono distinto', () => {
    expect(getBusSkin('desconocida')).toMatchObject({
      id: 'original',
      previewImage: require('../src/assets/buses/azul.png'),
      mapImage: require('../src/assets/bus.png'),
    });
    expect(getBusSkin('rojo')).toMatchObject({
      previewImage: require('../src/assets/buses/rojo.png'),
      mapImage: require('../src/assets/buses/bus-red.png'),
    });
    expect(new Set(BUS_SKINS.flatMap(skin => [skin.previewImage, skin.mapImage])).size).toBe(4);
    expect(getBusSkinIconName('original')).toBe('busIcon');
    expect(getBusSkinIconName('rojo')).toBe('busIconRed');
  });
});
