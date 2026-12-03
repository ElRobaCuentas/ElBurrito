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

export type AvatarGender = 'hombre' | 'mujer';

export type FacultyId =
  | 'ciencias-biologicas'
  | 'ciencias-fisicas'
  | 'ciencias-matematicas'
  | 'farmacia-bioquimica'
  | 'medicina-san-fernando'
  | 'medicina-veterinaria'
  | 'odontologia'
  | 'psicologia'
  | 'ciencias-administrativas'
  | 'ciencias-contables'
  | 'ciencias-economicas'
  | 'educacion'
  | 'ciencias-sociales'
  | 'derecho-ciencia-politica'
  | 'letras-ciencias-humanas'
  | 'ingenieria-sistemas-informatica'
  | 'ingenieria-electronica-electrica'
  | 'ingenieria-geologica-minera-metalurgica-geografica'
  | 'ingenieria-industrial'
  | 'quimica-ingenieria-quimica';

export interface AvatarOption {
  id: AvatarId;
  label: string;
  image: any;
  color: string;
  gender: AvatarGender;
}

export interface FacultyTagline {
  hombre: string;
  mujer: string;
}

export interface FacultyOption {
  id: FacultyId;
  label: string;
  shortLabel: string;
  tagline: FacultyTagline;
}

export const AVATARS: AvatarOption[] = [
  { id: 'hombre-01', label: 'Avatar 1', color: '#FF5757', gender: 'hombre', image: require('../../assets/avatars/HOMBRE/1.jpeg') },
  { id: 'hombre-02', label: 'Avatar 2', color: '#FFBD59', gender: 'hombre', image: require('../../assets/avatars/HOMBRE/2.jpeg') },
  { id: 'hombre-03', label: 'Avatar 3', color: '#8C52FF', gender: 'hombre', image: require('../../assets/avatars/HOMBRE/3.jpeg') },
  { id: 'hombre-04', label: 'Avatar 4', color: '#5CE1E6', gender: 'hombre', image: require('../../assets/avatars/HOMBRE/4.jpeg') },
  { id: 'hombre-05', label: 'Avatar 5', color: '#4CAF50', gender: 'hombre', image: require('../../assets/avatars/HOMBRE/5.jpeg') },
  { id: 'hombre-06', label: 'Avatar 6', color: '#FF9800', gender: 'hombre', image: require('../../assets/avatars/HOMBRE/6.jpeg') },
  { id: 'mujer-01', label: 'Avatar 1', color: '#3F51B5', gender: 'mujer', image: require('../../assets/avatars/MUJER/1.jpeg') },
  { id: 'mujer-02', label: 'Avatar 2', color: '#E91E63', gender: 'mujer', image: require('../../assets/avatars/MUJER/2.jpeg') },
  { id: 'mujer-03', label: 'Avatar 3', color: '#00BCD4', gender: 'mujer', image: require('../../assets/avatars/MUJER/3.jpeg') },
  { id: 'mujer-04', label: 'Avatar 4', color: '#9C27B0', gender: 'mujer', image: require('../../assets/avatars/MUJER/4.jpeg') },
  { id: 'mujer-05', label: 'Avatar 5', color: '#FFC107', gender: 'mujer', image: require('../../assets/avatars/MUJER/5.jpeg') },
  { id: 'mujer-06', label: 'Avatar 6', color: '#607D8B', gender: 'mujer', image: require('../../assets/avatars/MUJER/6.jpeg') },
];

export const FACULTIES: FacultyOption[] = [
  {
    id: 'ciencias-biologicas',
    label: 'Facultad de Ciencias Biológicas',
    shortLabel: 'Ciencias Biológicas',
    tagline: { hombre: 'Bichólogo', mujer: 'Bichóloga' },
  },
  {
    id: 'ciencias-fisicas',
    label: 'Facultad de Ciencias Físicas',
    shortLabel: 'Ciencias Físicas',
    tagline: { hombre: 'Cuántico', mujer: 'Cuántica' },
  },
  {
    id: 'ciencias-matematicas',
    label: 'Facultad de Ciencias Matemáticas',
    shortLabel: 'Ciencias Matemáticas',
    tagline: { hombre: 'Cálculo en vivo', mujer: 'Cálculo en vivo' },
  },
  {
    id: 'farmacia-bioquimica',
    label: 'Facultad de Farmacia y Bioquímica',
    shortLabel: 'Farmacia y Bioquímica',
    tagline: { hombre: 'Boticario', mujer: 'Boticaria' },
  },
  {
    id: 'medicina-san-fernando',
    label: 'Facultad de Medicina San Fernando',
    shortLabel: 'Medicina San Fernando',
    tagline: { hombre: 'Modo guardia', mujer: 'Modo guardia' },
  },
  {
    id: 'medicina-veterinaria',
    label: 'Facultad de Medicina Veterinaria',
    shortLabel: 'Medicina Veterinaria',
    tagline: { hombre: 'Doctor perrito', mujer: 'Doctora perrita' },
  },
  {
    id: 'odontologia',
    label: 'Facultad de Odontología',
    shortLabel: 'Odontología',
    tagline: { hombre: 'Caza-muelas', mujer: 'Caza-muelas' },
  },
  {
    id: 'psicologia',
    label: 'Facultad de Psicología',
    shortLabel: 'Psicología',
    tagline: { hombre: 'Te psicoanalizo', mujer: 'Te psicoanalizo' },
  },
  {
    id: 'ciencias-administrativas',
    label: 'Facultad de Ciencias Administrativas',
    shortLabel: 'Ciencias Administrativas',
    tagline: { hombre: 'Gerente al toque', mujer: 'Gerenta al toque' },
  },
  {
    id: 'ciencias-contables',
    label: 'Facultad de Ciencias Contables',
    shortLabel: 'Ciencias Contables',
    tagline: { hombre: 'Caza-soles', mujer: 'Caza-soles' },
  },
  {
    id: 'ciencias-economicas',
    label: 'Facultad de Ciencias Económicas',
    shortLabel: 'Ciencias Económicas',
    tagline: { hombre: 'Oferta y demanda', mujer: 'Oferta y demanda' },
  },
  {
    id: 'educacion',
    label: 'Facultad de Educación',
    shortLabel: 'Educación',
    tagline: { hombre: 'Profe con cancha', mujer: 'Profe con cancha' },
  },
  {
    id: 'ciencias-sociales',
    label: 'Facultad de Ciencias Sociales',
    shortLabel: 'Ciencias Sociales',
    tagline: { hombre: 'Debate a full', mujer: 'Debate a full' },
  },
  {
    id: 'derecho-ciencia-politica',
    label: 'Facultad de Derecho y Ciencia Política',
    shortLabel: 'Derecho y Ciencia Política',
    tagline: { hombre: 'Modo fiscal', mujer: 'Modo fiscal' },
  },
  {
    id: 'letras-ciencias-humanas',
    label: 'Facultad de Letras y Ciencias Humanas',
    shortLabel: 'Letras y Ciencias Humanas',
    tagline: { hombre: 'Poeta de la Casona', mujer: 'Poeta de la Casona' },
  },
  {
    id: 'ingenieria-sistemas-informatica',
    label: 'Facultad de Ingeniería de Sistemas e Informática',
    shortLabel: 'Ing. de Sistemas',
    tagline: { hombre: 'Ingeniero 404', mujer: 'Ingeniera 404' },
  },
  {
    id: 'ingenieria-electronica-electrica',
    label: 'Facultad de Ingeniería Electrónica y Eléctrica',
    shortLabel: 'Ing. Electrónica',
    tagline: { hombre: 'Chispitas', mujer: 'Chispitas' },
  },
  {
    id: 'ingenieria-geologica-minera-metalurgica-geografica',
    label: 'Facultad de Ingeniería Geológica, Minera, Metalúrgica y Geográfica',
    shortLabel: 'Ing. Geológica',
    tagline: { hombre: 'Cerro-explorador', mujer: 'Cerro-exploradora' },
  },
  {
    id: 'ingenieria-industrial',
    label: 'Facultad de Ingeniería Industrial',
    shortLabel: 'Ingeniería Industrial',
    tagline: { hombre: 'Optimizador', mujer: 'Optimizadora' },
  },
  {
    id: 'quimica-ingenieria-quimica',
    label: 'Facultad de Química e Ingeniería Química',
    shortLabel: 'Química e Ing. Química',
    tagline: { hombre: 'Matraz', mujer: 'Matraz' },
  },
];

export const DEFAULT_AVATAR_ID: AvatarId = 'hombre-01';

export const SILHOUETTE_AVATAR = 'silueta';
export const SILHOUETTE_IMAGE = require('../../assets/avatars/silueta.jpeg');
export const NO_FACULTY = 'sin-facultad';

export type AvatarPreference = AvatarId | typeof SILHOUETTE_AVATAR;
export type FacultyPreference = FacultyId | typeof NO_FACULTY;

export interface ProfilePreferences {
  avatarPreferido?: AvatarPreference;
  facultadPreferida?: FacultyPreference;
  personalizacionResuelta?: boolean;
}

export const LEGACY_AVATAR_IDS = ['ingeniero', 'salud', 'economista', 'humanidades'] as const;
export type LegacyAvatarId = typeof LEGACY_AVATAR_IDS[number];

// Solo para que 1.2.1 pueda leer el perfil; no es una preferencia.
export const NEW_ACCOUNT_LEGACY_AVATAR: LegacyAvatarId = 'ingeniero';

export const isLegacyAvatarId = (value: unknown): value is LegacyAvatarId =>
  LEGACY_AVATAR_IDS.some(id => id === value);

const AVATAR_IDS = new Set<string>(AVATARS.map(item => item.id));
const FACULTY_IDS = new Set<string>(FACULTIES.map(item => item.id));

export const isAvatarId = (value: unknown): value is AvatarId =>
  typeof value === 'string' && AVATAR_IDS.has(value);

export const isFacultyId = (value: unknown): value is FacultyId =>
  typeof value === 'string' && FACULTY_IDS.has(value);

export const isAvatarPreference = (value: unknown): value is AvatarPreference =>
  value === SILHOUETTE_AVATAR || isAvatarId(value);

export const isFacultyPreference = (value: unknown): value is FacultyPreference =>
  value === NO_FACULTY || isFacultyId(value);

export const readProfilePreferences = (data: Record<string, unknown>): ProfilePreferences => {
  const preferences: ProfilePreferences = {};
  if (isAvatarPreference(data.avatarPreferido)) preferences.avatarPreferido = data.avatarPreferido;
  if (isFacultyPreference(data.facultadPreferida)) preferences.facultadPreferida = data.facultadPreferida;
  if (typeof data.personalizacionResuelta === 'boolean') {
    preferences.personalizacionResuelta = data.personalizacionResuelta;
  }
  return preferences;
};

export const getAvatar = (id: AvatarId | null | undefined): AvatarOption =>
  AVATARS.find(item => item.id === id) ?? AVATARS[0];

export const getAvatarsByGender = (gender: AvatarGender): AvatarOption[] =>
  AVATARS.filter(item => item.gender === gender);

export const getFaculty = (id: FacultyId | null | undefined): FacultyOption | undefined =>
  FACULTIES.find(item => item.id === id);

export const getAvatarGender = (id: AvatarId | null | undefined): AvatarGender | undefined =>
  AVATARS.find(item => item.id === id)?.gender;

export const getFacultyTagline = (
  faculty: FacultyId | null | undefined,
  gender: AvatarGender,
): string | null => {
  const option = getFaculty(faculty);
  return option ? option.tagline[gender] : null;
};

export interface NormalizedProfile {
  avatar: AvatarId | null;
  faculty: FacultyId | null;
}

export const normalizeProfile = (avatar: unknown, faculty: unknown): NormalizedProfile => ({
  avatar: isAvatarId(avatar) ? avatar : null,
  faculty: isFacultyId(faculty) ? faculty : null,
});
