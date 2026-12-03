import { getSelectableTaglines } from './facultyTaglines';

export type AvatarId =
  | 'hombre-01'
  | 'hombre-02'
  | 'hombre-03'
  | 'hombre-04'
  | 'hombre-05'
  | 'hombre-06'
  | 'mujer-01'
  | 'mujer-02'
  | 'mujer-03'
  | 'mujer-04'
  | 'mujer-05'
  | 'mujer-06';

// La categoría describe el estilo del personaje, no la identidad del estudiante.
export type AvatarCategory = 'masculine' | 'feminine';
export const DEFAULT_AVATAR_CATEGORY: AvatarCategory = 'masculine';

export type SelectableFacultyId =
  | 'odontologia'
  | 'psicologia'
  | 'ciencias-biologicas'
  | 'ciencias-fisicas'
  | 'ciencias-matematicas'
  | 'ingenieria-geologica-minera-metalurgica-geografica'
  | 'ingenieria-industrial'
  | 'ingenieria-electronica-electrica'
  | 'ingenieria-sistemas-informatica'
  | 'quimica-ingenieria-quimica'
  | 'ciencias-administrativas'
  | 'ciencias-contables'
  | 'ciencias-economicas'
  | 'letras-ciencias-humanas'
  | 'educacion'
  | 'derecho-ciencia-politica'
  | 'ciencias-sociales';

// Solo se reconocen para leer perfiles históricos; no se ofrecen en el selector.
export type HistoricalFacultyId =
  | 'farmacia-bioquimica'
  | 'medicina-san-fernando'
  | 'medicina-veterinaria';

export type FacultyId = SelectableFacultyId | HistoricalFacultyId;

export interface AvatarOption {
  id: AvatarId;
  label: string;
  image: any;
  color: string;
  category: AvatarCategory;
}

export type FacultyTagline = Record<AvatarCategory, string>;

export interface FacultyOption {
  id: FacultyId;
  label: string;
  shortLabel: string;
  tagline: FacultyTagline;
}

export type FacultyAreaId =
  | 'salud'
  | 'basicas'
  | 'ingenierias'
  | 'economicas'
  | 'humanidades';

export interface FacultyGroup {
  id: FacultyAreaId;
  label: string;
  faculties: FacultyOption[];
}

export const AVATARS: AvatarOption[] = [
  { id: 'hombre-01', label: 'Avatar 1', color: '#FF5757', category: 'masculine', image: require('../../assets/avatars/HOMBRE/1.jpeg') },
  { id: 'hombre-02', label: 'Avatar 2', color: '#FFBD59', category: 'masculine', image: require('../../assets/avatars/HOMBRE/2.jpeg') },
  { id: 'hombre-03', label: 'Avatar 3', color: '#8C52FF', category: 'masculine', image: require('../../assets/avatars/HOMBRE/3.jpeg') },
  { id: 'hombre-04', label: 'Avatar 4', color: '#5CE1E6', category: 'masculine', image: require('../../assets/avatars/HOMBRE/4.jpeg') },
  { id: 'hombre-05', label: 'Avatar 5', color: '#4CAF50', category: 'masculine', image: require('../../assets/avatars/HOMBRE/5.jpeg') },
  { id: 'hombre-06', label: 'Avatar 6', color: '#FF9800', category: 'masculine', image: require('../../assets/avatars/HOMBRE/6.jpeg') },
  { id: 'mujer-01', label: 'Avatar 1', color: '#3F51B5', category: 'feminine', image: require('../../assets/avatars/MUJER/1.jpeg') },
  { id: 'mujer-02', label: 'Avatar 2', color: '#E91E63', category: 'feminine', image: require('../../assets/avatars/MUJER/2.jpeg') },
  { id: 'mujer-03', label: 'Avatar 3', color: '#00BCD4', category: 'feminine', image: require('../../assets/avatars/MUJER/3.jpeg') },
  { id: 'mujer-04', label: 'Avatar 4', color: '#9C27B0', category: 'feminine', image: require('../../assets/avatars/MUJER/4.jpeg') },
  { id: 'mujer-05', label: 'Avatar 5', color: '#FFC107', category: 'feminine', image: require('../../assets/avatars/MUJER/5.jpeg') },
  { id: 'mujer-06', label: 'Avatar 6', color: '#607D8B', category: 'feminine', image: require('../../assets/avatars/MUJER/6.jpeg') },
];

export const FACULTY_GROUPS: FacultyGroup[] = [
  {
    id: 'salud',
    label: 'Ciencias de la Salud',
    faculties: [
      {
        id: 'odontologia',
        label: 'Facultad de Odontología',
        shortLabel: 'Odontología',
        tagline: { masculine: 'Caza-muelas', feminine: 'Caza-muelas' },
      },
      {
        id: 'psicologia',
        label: 'Facultad de Psicología',
        shortLabel: 'Psicología',
        tagline: { masculine: 'Te psicoanalizo', feminine: 'Te psicoanalizo' },
      },
    ],
  },
  {
    id: 'basicas',
    label: 'Ciencias Básicas',
    faculties: [
      {
        id: 'ciencias-biologicas',
        label: 'Facultad de Ciencias Biológicas',
        shortLabel: 'Ciencias Biológicas',
        tagline: { masculine: 'Bichólogo', feminine: 'Bichóloga' },
      },
      {
        id: 'ciencias-fisicas',
        label: 'Facultad de Ciencias Físicas',
        shortLabel: 'Ciencias Físicas',
        tagline: { masculine: 'Cuántico', feminine: 'Cuántica' },
      },
      {
        id: 'ciencias-matematicas',
        label: 'Facultad de Ciencias Matemáticas',
        shortLabel: 'Ciencias Matemáticas',
        tagline: { masculine: 'Cálculo en vivo', feminine: 'Cálculo en vivo' },
      },
    ],
  },
  {
    id: 'ingenierias',
    label: 'Ingenierías',
    faculties: [
      {
        id: 'ingenieria-geologica-minera-metalurgica-geografica',
        label: 'Facultad de Ingeniería Geológica, Minera, Metalúrgica y Geográfica',
        shortLabel: 'Ing. Geológica',
        tagline: { masculine: 'Cerro-explorador', feminine: 'Cerro-exploradora' },
      },
      {
        id: 'ingenieria-industrial',
        label: 'Facultad de Ingeniería Industrial',
        shortLabel: 'Ingeniería Industrial',
        tagline: { masculine: 'Optimizador', feminine: 'Optimizadora' },
      },
      {
        id: 'ingenieria-electronica-electrica',
        label: 'Facultad de Ingeniería Electrónica y Eléctrica',
        shortLabel: 'Ing. Electrónica',
        tagline: { masculine: 'Chispitas', feminine: 'Chispitas' },
      },
      {
        id: 'ingenieria-sistemas-informatica',
        label: 'Facultad de Ingeniería de Sistemas e Informática',
        shortLabel: 'Ing. de Sistemas',
        tagline: { masculine: 'Ingeniero 404', feminine: 'Ingeniera 404' },
      },
      {
        id: 'quimica-ingenieria-quimica',
        label: 'Facultad de Química e Ingeniería Química',
        shortLabel: 'Química e Ing. Química',
        tagline: { masculine: 'Matraz', feminine: 'Matraz' },
      },
    ],
  },
  {
    id: 'economicas',
    label: 'Ciencias Económicas y de la Gestión',
    faculties: [
      {
        id: 'ciencias-administrativas',
        label: 'Facultad de Ciencias Administrativas',
        shortLabel: 'Ciencias Administrativas',
        tagline: { masculine: 'Gerente al toque', feminine: 'Gerenta al toque' },
      },
      {
        id: 'ciencias-contables',
        label: 'Facultad de Ciencias Contables',
        shortLabel: 'Ciencias Contables',
        tagline: { masculine: 'Caza-soles', feminine: 'Caza-soles' },
      },
      {
        id: 'ciencias-economicas',
        label: 'Facultad de Ciencias Económicas',
        shortLabel: 'Ciencias Económicas',
        tagline: { masculine: 'Oferta y demanda', feminine: 'Oferta y demanda' },
      },
    ],
  },
  {
    id: 'humanidades',
    label: 'Humanidades y Ciencias Jurídicas y Sociales',
    faculties: [
      {
        id: 'letras-ciencias-humanas',
        label: 'Facultad de Letras y Ciencias Humanas',
        shortLabel: 'Letras y Ciencias Humanas',
        tagline: { masculine: 'Poeta de la Casona', feminine: 'Poeta de la Casona' },
      },
      {
        id: 'educacion',
        label: 'Facultad de Educación',
        shortLabel: 'Educación',
        tagline: { masculine: 'Profe con cancha', feminine: 'Profe con cancha' },
      },
      {
        id: 'derecho-ciencia-politica',
        label: 'Facultad de Derecho y Ciencia Política',
        shortLabel: 'Derecho y Ciencia Política',
        tagline: { masculine: 'Modo fiscal', feminine: 'Modo fiscal' },
      },
      {
        id: 'ciencias-sociales',
        label: 'Facultad de Ciencias Sociales',
        shortLabel: 'Ciencias Sociales',
        tagline: { masculine: 'Debate a full', feminine: 'Debate a full' },
      },
    ],
  },
];

export const FACULTIES: FacultyOption[] = FACULTY_GROUPS.reduce<FacultyOption[]>(
  (all, group) => all.concat(group.faculties),
  [],
);

export const HISTORICAL_FACULTIES: FacultyOption[] = [
  {
    id: 'farmacia-bioquimica',
    label: 'Facultad de Farmacia y Bioquímica',
    shortLabel: 'Farmacia y Bioquímica',
    tagline: { masculine: 'Boticario', feminine: 'Boticaria' },
  },
  {
    id: 'medicina-san-fernando',
    label: 'Facultad de Medicina San Fernando',
    shortLabel: 'Medicina San Fernando',
    tagline: { masculine: 'Modo guardia', feminine: 'Modo guardia' },
  },
  {
    id: 'medicina-veterinaria',
    label: 'Facultad de Medicina Veterinaria',
    shortLabel: 'Medicina Veterinaria',
    tagline: { masculine: 'Doctor perrito', feminine: 'Doctora perrita' },
  },
];

export const DEFAULT_AVATAR_ID: AvatarId = 'hombre-01';

const LEGACY_SILHOUETTE = 'silueta';
export const SILHOUETTES = {
  masculine: { id: 'silueta-masculina', image: require('../../assets/avatars/silueta.jpeg') },
  feminine: { id: 'silueta-femenina', image: require('../../assets/avatars/silueta-femenina.png') },
} as const;
export const NO_FACULTY = 'sin-facultad';

export type SilhouetteId = (typeof SILHOUETTES)[AvatarCategory]['id'];
export type ProfileAvatar = AvatarId | SilhouetteId;
export type AvatarPreference = ProfileAvatar | typeof LEGACY_SILHOUETTE;
export type FacultyPreference = FacultyId | typeof NO_FACULTY;

export interface ProfilePreferences {
  avatarPreferido?: AvatarPreference;
  facultadPreferida?: FacultyPreference;
  apodoPreferido?: string;
  personalizacionResuelta?: boolean;
}

export const LEGACY_AVATAR_IDS = ['ingeniero', 'salud', 'economista', 'humanidades'] as const;
export type LegacyAvatarId = typeof LEGACY_AVATAR_IDS[number];

// Solo para que 1.2.1 pueda leer el perfil; no es una preferencia.
export const NEW_ACCOUNT_LEGACY_AVATAR: LegacyAvatarId = 'ingeniero';

export const isLegacyAvatarId = (value: unknown): value is LegacyAvatarId =>
  LEGACY_AVATAR_IDS.some(id => id === value);

const AVATAR_IDS = new Set<string>(AVATARS.map(item => item.id));
const ALL_FACULTIES = FACULTIES.concat(HISTORICAL_FACULTIES);
const FACULTY_IDS = new Set<string>(ALL_FACULTIES.map(item => item.id));
const SELECTABLE_FACULTY_IDS = new Set<string>(FACULTIES.map(item => item.id));
const HISTORICAL_FACULTY_IDS = new Set<string>(HISTORICAL_FACULTIES.map(item => item.id));

export const isAvatarId = (value: unknown): value is AvatarId =>
  typeof value === 'string' && AVATAR_IDS.has(value);

// Reconoce también valores históricos; para nuevas selecciones usa isSelectableFacultyId.
export const isFacultyId = (value: unknown): value is FacultyId =>
  typeof value === 'string' && FACULTY_IDS.has(value);

export const isSelectableFacultyId = (value: unknown): value is SelectableFacultyId =>
  typeof value === 'string' && SELECTABLE_FACULTY_IDS.has(value);

export const isHistoricalFacultyId = (value: unknown): value is HistoricalFacultyId =>
  typeof value === 'string' && HISTORICAL_FACULTY_IDS.has(value);

const isProfileAvatar = (value: unknown): value is ProfileAvatar =>
  isAvatarId(value) || value === SILHOUETTES.masculine.id || value === SILHOUETTES.feminine.id;

export const isAvatarPreference = (value: unknown): value is AvatarPreference =>
  value === LEGACY_SILHOUETTE || isProfileAvatar(value);

export const isFacultyPreference = (value: unknown): value is FacultyPreference =>
  value === NO_FACULTY || isFacultyId(value);

export const isSelectableFacultyPreference = (
  value: unknown,
): value is SelectableFacultyId | typeof NO_FACULTY =>
  value === NO_FACULTY || isSelectableFacultyId(value);

export const readProfilePreferences = (data: Record<string, unknown>): ProfilePreferences => {
  const preferences: ProfilePreferences = {};
  if (isAvatarPreference(data.avatarPreferido)) preferences.avatarPreferido = data.avatarPreferido;
  if (isFacultyPreference(data.facultadPreferida)) preferences.facultadPreferida = data.facultadPreferida;
  const { taglineId } = normalizeProfile(preferences.avatarPreferido, preferences.facultadPreferida, data.apodoPreferido);
  if (taglineId !== null) preferences.apodoPreferido = taglineId;
  if (typeof data.personalizacionResuelta === 'boolean') {
    preferences.personalizacionResuelta = data.personalizacionResuelta;
  }
  return preferences;
};

export const getAvatar = (id: AvatarId | null | undefined): AvatarOption =>
  AVATARS.find(item => item.id === id) ?? AVATARS[0];

export const getAvatarsByCategory = (category: AvatarCategory): AvatarOption[] =>
  AVATARS.filter(item => item.category === category);

export const getFaculty = (id: FacultyId | null | undefined): FacultyOption | undefined =>
  ALL_FACULTIES.find(item => item.id === id);

export const getAvatarCategory = (avatar: ProfileAvatar | null): AvatarCategory | undefined => {
  if (avatar === SILHOUETTES.masculine.id) return 'masculine';
  if (avatar === SILHOUETTES.feminine.id) return 'feminine';
  return AVATARS.find(item => item.id === avatar)?.category;
};

export const getProfileAvatar = (avatar: unknown): ProfileAvatar | null =>
  isProfileAvatar(avatar) ? avatar : null;

export const getFacultyTagline = (
  faculty: FacultyId | null | undefined,
  category: AvatarCategory,
  taglineId?: string | null,
): string | null => {
  const option = getFaculty(faculty);
  const catalog = getFacultyTaglines(faculty, category);
  return catalog.find(item => item.id === taglineId)?.text ?? option?.tagline[category] ?? null;
};

export const getFacultyTaglines = (faculty: FacultyId | null | undefined, category: AvatarCategory) => {
  const option = getFaculty(faculty);
  return option && isSelectableFacultyId(option.id)
    ? getSelectableTaglines(option.id, category, option.tagline[category])
    : [];
};

export const getPortraitCategory = (avatar: unknown): AvatarCategory | undefined =>
  isAvatarId(avatar) ? getAvatar(avatar).category : undefined;

export const isProfileTagline = (value: unknown, avatar: unknown, faculty: unknown): value is string => {
  const category = getPortraitCategory(avatar);
  return typeof value === 'string' && category !== undefined && isSelectableFacultyId(faculty)
    && getFacultyTaglines(faculty, category).some(item => item.id === value);
};

export interface NormalizedProfile {
  avatar: ProfileAvatar | null;
  faculty: FacultyId | null;
  taglineId: string | null;
}

export const normalizeProfile = (avatar: unknown, faculty: unknown, taglineId?: unknown): NormalizedProfile => ({
  avatar: getProfileAvatar(avatar),
  faculty: isFacultyId(faculty) ? faculty : null,
  taglineId: isProfileTagline(taglineId, avatar, faculty) ? taglineId : null,
});
