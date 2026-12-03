import {
  AVATARS, FACULTIES, FACULTY_GROUPS, HISTORICAL_FACULTIES, DEFAULT_AVATAR_ID,
  getAvatar, getAvatarCategory, getAvatarsByCategory, getFaculty, getFacultyTagline, getFacultyTaglines,
  isAvatarId, isFacultyId, isSelectableFacultyId, isHistoricalFacultyId, normalizeProfile,
  isLegacyAvatarId, NEW_ACCOUNT_LEGACY_AVATAR, readProfilePreferences,
} from '../src/shared/config/avatars';

describe('catálogo de avatares y facultades', () => {
  it('no repite ids de avatar ni de facultad', () => {
    expect(AVATARS).toHaveLength(12);
    expect(getAvatarsByCategory('masculine')).toHaveLength(6);
    expect(getAvatarsByCategory('feminine')).toHaveLength(6);
    expect(new Set(AVATARS.map(item => item.id)).size).toBe(AVATARS.length);
    expect(new Set(FACULTIES.map(item => item.id)).size).toBe(FACULTIES.length);
    expect(new Set(HISTORICAL_FACULTIES.map(item => item.id)).size).toBe(HISTORICAL_FACULTIES.length);
  });

  it('expone exactamente 17 facultades seleccionables en el orden aprobado', () => {
    expect(FACULTIES).toHaveLength(17);
    expect(FACULTY_GROUPS.map(group => group.label)).toEqual([
      'Ciencias de la Salud',
      'Ciencias Básicas',
      'Ingenierías',
      'Ciencias Económicas y de la Gestión',
      'Humanidades y Ciencias Jurídicas y Sociales',
    ]);
    expect(FACULTY_GROUPS.map(group => group.faculties.length)).toEqual([2, 3, 5, 3, 4]);
    expect(FACULTY_GROUPS.reduce<string[]>(
      (all, group) => all.concat(group.faculties.map(item => item.id)),
      [],
    )).toEqual(FACULTIES.map(item => item.id));
    expect(FACULTIES.map(item => item.id)).toContain('ingenieria-sistemas-informatica');
    expect(FACULTIES.map(item => item.id)).toContain('quimica-ingenieria-quimica');
  });

  it('separa las facultades históricas excluidas de las seleccionables', () => {
    const excluded = ['farmacia-bioquimica', 'medicina-san-fernando', 'medicina-veterinaria'] as const;
    expect(HISTORICAL_FACULTIES).toHaveLength(3);
    excluded.forEach(id => {
      expect(FACULTIES.some(item => item.id === id)).toBe(false);
      expect(HISTORICAL_FACULTIES.some(item => item.id === id)).toBe(true);
      expect(isFacultyId(id)).toBe(true);
      expect(isSelectableFacultyId(id)).toBe(false);
      expect(isHistoricalFacultyId(id)).toBe(true);
      expect(getFaculty(id)?.label.length).toBeGreaterThan(0);
    });
  });

  it('valida ids conocidos y rechaza los desconocidos', () => {
    expect(isAvatarId(DEFAULT_AVATAR_ID)).toBe(true);
    expect(isAvatarId('ingeniero')).toBe(false);
    expect(isFacultyId('medicina-san-fernando')).toBe(true);
    expect(isFacultyId('desconocida')).toBe(false);
    expect(isSelectableFacultyId('odontologia')).toBe(true);
    expect(isSelectableFacultyId('medicina-san-fernando')).toBe(false);
    expect(isHistoricalFacultyId('medicina-san-fernando')).toBe(true);
  });

  it('usa un avatar por defecto cuando el id no existe', () => {
    expect(getAvatar(null).id).toBe(DEFAULT_AVATAR_ID);
    expect(getAvatar('inexistente' as typeof DEFAULT_AVATAR_ID).id).toBe(DEFAULT_AVATAR_ID);
    expect(getFaculty(null)).toBeUndefined();
  });
});

describe('taglines por facultad', () => {
  it('expone 136 entradas con cuatro textos e IDs distintos por categoría y conserva los originales', () => {
    let count = 0;
    for (const faculty of FACULTIES) {
      for (const category of ['masculine', 'feminine'] as const) {
        const catalog = getFacultyTaglines(faculty.id, category);
        expect(catalog).toHaveLength(4);
        expect(catalog[0].text).toBe(faculty.tagline[category]);
        expect(new Set(catalog.map(item => item.id)).size).toBe(4);
        expect(new Set(catalog.map(item => item.text.toUpperCase())).size).toBe(4);
        catalog.forEach(item => expect(item.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/));
        count += catalog.length;
      }
    }
    expect(count).toBe(136);
    expect(getFacultyTaglines('odontologia', 'feminine').map(item => item.id)).toEqual([
      'caza-muelas', 'reina-del-taladro', 'modo-brackets', 'dona-colmillo',
    ]);
    HISTORICAL_FACULTIES.forEach(({ id }) => expect(getFacultyTaglines(id, 'masculine')).toEqual([]));
  });

  it('cada facultad define un tagline por categoría de avatar', () => {
    FACULTIES.forEach(faculty => {
      expect(faculty.tagline.masculine.trim().length).toBeGreaterThan(0);
      expect(faculty.tagline.feminine.trim().length).toBeGreaterThan(0);
    });
  });

  it('resuelve el tagline según la facultad y la categoría del retrato', () => {
    expect(getFacultyTagline('ciencias-biologicas', 'masculine')).toBe('Bichólogo');
    expect(getFacultyTagline('ciencias-biologicas', 'feminine')).toBe('Bichóloga');
    expect(getFacultyTagline('medicina-veterinaria', 'feminine')).toBe('Doctora perrita');
    expect(getFacultyTagline('ingenieria-geologica-minera-metalurgica-geografica', 'masculine')).toBe('Cerro-explorador');
  });

  it('devuelve null cuando no hay facultad', () => {
    expect(getFacultyTagline(null, 'masculine')).toBeNull();
    expect(getFacultyTagline(undefined, 'feminine')).toBeNull();
  });

  it('deriva la categoría del retrato o de la silueta', () => {
    expect(getAvatarCategory('hombre-01')).toBe('masculine');
    expect(getAvatarCategory('mujer-06')).toBe('feminine');
    expect(getAvatarCategory('silueta-masculina')).toBe('masculine');
    expect(getAvatarCategory('silueta-femenina')).toBe('feminine');
    expect(getAvatarCategory(null)).toBeUndefined();
  });
});

describe('normalizeProfile', () => {
  it.each(['ingeniero', 'economista', 'salud', 'humanidades'])('acepta %s solo como ID legado', legacy => {
    expect(isLegacyAvatarId(legacy)).toBe(true);
    expect(readProfilePreferences({ avatar: legacy, facultad: 'odontologia' })).toEqual({});
    expect(normalizeProfile(legacy, undefined)).toEqual({ avatar: null, faculty: null, taglineId: null });
  });

  it('conserva avatar y facultad vigentes', () => {
    expect(normalizeProfile('mujer-05', 'odontologia')).toEqual({
      avatar: 'mujer-05',
      faculty: 'odontologia',
      taglineId: null,
    });
  });

  it('interpreta una facultad histórica sin habilitarla para nuevas selecciones', () => {
    expect(normalizeProfile('mujer-05', 'farmacia-bioquimica')).toEqual({
      avatar: 'mujer-05',
      faculty: 'farmacia-bioquimica',
      taglineId: null,
    });
    expect(readProfilePreferences({ facultadPreferida: 'farmacia-bioquimica' })).toEqual({
      facultadPreferida: 'farmacia-bioquimica',
    });
  });

  it.each(['avatar-08', 'silueta', 'inexistente', undefined, null])('no asigna un retrato si recibe %s', avatar => {
    expect(normalizeProfile(avatar, 'odontologia')).toEqual({ avatar: null, faculty: 'odontologia', taglineId: null });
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
    expect(normalizeProfile('mujer-04', 'inexistente')).toEqual({ avatar: 'mujer-04', faculty: null, taglineId: null });
  });

  it.each(['rey-del-taladro', 'modo-terapia', 'desconocido', 2, null])('descarta %s si no pertenece al contexto del retrato', apodoPreferido => {
    expect(readProfilePreferences({ avatarPreferido: 'mujer-01', facultadPreferida: 'odontologia', apodoPreferido }))
      .not.toHaveProperty('apodoPreferido');
  });
});
