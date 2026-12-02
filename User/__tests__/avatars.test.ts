import {
  AVATARS, FACULTIES, DEFAULT_AVATAR_ID,
  getAvatar, getAvatarGender, getAvatarsByGender, getFaculty, getFacultyTagline,
  isAvatarId, isFacultyId, normalizeProfile,
} from '../src/shared/config/avatars';

describe('catálogo de avatares y facultades', () => {
  it('no repite ids de avatar ni de facultad', () => {
    expect(AVATARS).toHaveLength(12);
    expect(getAvatarsByGender('hombre')).toHaveLength(6);
    expect(getAvatarsByGender('mujer')).toHaveLength(6);
    expect(new Set(AVATARS.map(item => item.id)).size).toBe(AVATARS.length);
    expect(new Set(FACULTIES.map(item => item.id)).size).toBe(FACULTIES.length);
  });

  it('expone las 20 facultades de UNMSM', () => {
    expect(FACULTIES).toHaveLength(20);
    expect(FACULTIES.map(item => item.id)).toContain('ingenieria-sistemas-informatica');
    expect(FACULTIES.map(item => item.id)).toContain('quimica-ingenieria-quimica');
  });

  it('valida ids conocidos y rechaza los desconocidos', () => {
    expect(isAvatarId(DEFAULT_AVATAR_ID)).toBe(true);
    expect(isAvatarId('ingeniero')).toBe(false);
    expect(isFacultyId('medicina-san-fernando')).toBe(true);
    expect(isFacultyId('desconocida')).toBe(false);
  });

  it('usa un avatar por defecto cuando el id no existe', () => {
    expect(getAvatar(null).id).toBe(DEFAULT_AVATAR_ID);
    expect(getAvatar('inexistente' as typeof DEFAULT_AVATAR_ID).id).toBe(DEFAULT_AVATAR_ID);
    expect(getFaculty(null)).toBeUndefined();
  });
});

describe('taglines por facultad', () => {
  it('cada facultad define un tagline para hombre y mujer', () => {
    FACULTIES.forEach(faculty => {
      expect(faculty.tagline.hombre.trim().length).toBeGreaterThan(0);
      expect(faculty.tagline.mujer.trim().length).toBeGreaterThan(0);
    });
  });

  it('resuelve el tagline según la facultad y el género', () => {
    expect(getFacultyTagline('ciencias-biologicas', 'hombre')).toBe('Bichólogo');
    expect(getFacultyTagline('ciencias-biologicas', 'mujer')).toBe('Bichóloga');
    expect(getFacultyTagline('medicina-veterinaria', 'mujer')).toBe('Doctora perrita');
    expect(getFacultyTagline('ingenieria-geologica-minera-metalurgica-geografica', 'hombre')).toBe('Cerro-explorador');
  });

  it('devuelve null cuando no hay facultad', () => {
    expect(getFacultyTagline(null, 'hombre')).toBeNull();
    expect(getFacultyTagline(undefined, 'mujer')).toBeNull();
  });

  it('deriva el género desde el avatar', () => {
    expect(getAvatarGender('hombre-01')).toBe('hombre');
    expect(getAvatarGender('mujer-06')).toBe('mujer');
    expect(getAvatarGender(null)).toBe('hombre');
  });
});

describe('normalizeProfile', () => {
  it.each([
    ['ingeniero', 'ingenieria-industrial', 'hombre-01'],
    ['economista', 'ciencias-economicas', 'mujer-01'],
    ['salud', 'medicina-san-fernando', 'hombre-02'],
    ['humanidades', 'letras-ciencias-humanas', 'mujer-02'],
  ])('migra el avatar legacy %s', (legacy, faculty, avatar) => {
    expect(normalizeProfile(legacy, undefined)).toEqual({ avatar, faculty });
  });

  it('conserva avatar y facultad vigentes', () => {
    expect(normalizeProfile('mujer-05', 'odontologia')).toEqual({
      avatar: 'mujer-05',
      faculty: 'odontologia',
    });
  });

  it('migra los ids del catálogo anterior', () => {
    expect(normalizeProfile('avatar-08', null)).toEqual({
      avatar: 'mujer-04',
      faculty: null,
    });
  });

  it('descarta una facultad inválida y usa el avatar por defecto', () => {
    expect(normalizeProfile('inexistente', 'inexistente')).toEqual({
      avatar: DEFAULT_AVATAR_ID,
      faculty: null,
    });
  });
});
