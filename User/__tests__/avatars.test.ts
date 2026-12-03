import {
  AVATARS, FACULTIES, DEFAULT_AVATAR_ID,
  getAvatar, getAvatarGender, getAvatarsByGender, getFaculty, getFacultyTagline,
  isAvatarId, isFacultyId, normalizeProfile,
  isLegacyAvatarId, NEW_ACCOUNT_LEGACY_AVATAR, readProfilePreferences,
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
    expect(getAvatarGender(null)).toBeUndefined();
  });
});

describe('normalizeProfile', () => {
  it.each(['ingeniero', 'economista', 'salud', 'humanidades'])('acepta %s solo como ID legado', legacy => {
    expect(isLegacyAvatarId(legacy)).toBe(true);
    expect(readProfilePreferences({ avatar: legacy, facultad: 'odontologia' })).toEqual({});
    expect(normalizeProfile(legacy, undefined)).toEqual({ avatar: null, faculty: null });
  });

  it('conserva avatar y facultad vigentes', () => {
    expect(normalizeProfile('mujer-05', 'odontologia')).toEqual({
      avatar: 'mujer-05',
      faculty: 'odontologia',
    });
  });

  it.each(['avatar-08', 'silueta', 'inexistente', undefined, null])('no asigna un retrato si recibe %s', avatar => {
    expect(normalizeProfile(avatar, 'odontologia')).toEqual({ avatar: null, faculty: 'odontologia' });
  });

  it('valida la compatibilidad de alta sin confundir los catálogos', () => {
    expect(NEW_ACCOUNT_LEGACY_AVATAR).toBe('ingeniero');
    expect(isLegacyAvatarId(NEW_ACCOUNT_LEGACY_AVATAR)).toBe(true);
    expect(isLegacyAvatarId('silueta')).toBe(false);
    expect(isLegacyAvatarId('hombre-01')).toBe(false);
  });

  it('distingue elecciones explícitas de ausencia y descarta valores inválidos', () => {
    expect(readProfilePreferences({})).toEqual({});
    expect(readProfilePreferences({ avatarPreferido: 'silueta', facultadPreferida: 'sin-facultad', personalizacionResuelta: true })).toEqual({
      avatarPreferido: 'silueta', facultadPreferida: 'sin-facultad', personalizacionResuelta: true,
    });
    expect(readProfilePreferences({ avatarPreferido: 'ingeniero', facultadPreferida: null, personalizacionResuelta: 'true' })).toEqual({});
    expect(normalizeProfile('mujer-04', 'inexistente')).toEqual({ avatar: 'mujer-04', faculty: null });
  });
});
