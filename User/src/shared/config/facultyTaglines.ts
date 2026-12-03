import type { AvatarCategory, SelectableFacultyId } from './avatars';

export interface FacultyTaglineOption {
  id: string;
  text: string;
}

type Alternate = readonly [id: string, text: string]
  | readonly [id: string, text: string, feminineId: string, feminineText: string];

// Los IDs son parte del perfil persistido: no derivarlos del texto ni del orden.
const catalogs: Record<SelectableFacultyId, readonly [
  original: readonly [masculineId: string, feminineId?: string],
  Alternate, Alternate, Alternate,
]> = {
  odontologia: [['caza-muelas'], ['rey-del-taladro', 'Rey del taladro', 'reina-del-taladro', 'Reina del taladro'], ['modo-brackets', 'Modo brackets'], ['don-colmillo', 'Don Colmillo', 'dona-colmillo', 'Doña Colmillo']],
  psicologia: [['te-psicoanalizo'], ['freud-de-bolsillo', 'Freud de bolsillo'], ['mente-maestra', 'Mente maestra'], ['modo-terapia', 'Modo terapia']],
  'ciencias-biologicas': [['bichologo', 'bichologa'], ['adn-con-patas', 'ADN con patas'], ['caza-microbios', 'Caza-microbios'], ['modo-evolucion', 'Modo evolución']],
  'ciencias-fisicas': [['cuantico', 'cuantica'], ['newton-del-barrio', 'Newton del barrio'], ['modo-gravedad', 'Modo gravedad'], ['foton-perdido', 'Fotón perdido']],
  'ciencias-matematicas': [['calculo-en-vivo'], ['integral-sin-resolver', 'Integral sin resolver'], ['modo-infinito', 'Modo infinito'], ['caza-incognitas', 'Caza-incógnitas']],
  'ingenieria-geologica-minera-metalurgica-geografica': [
    ['cerro-explorador', 'cerro-exploradora'], ['rey-del-cerro', 'Rey del cerro', 'reina-del-cerro', 'Reina del cerro'],
    ['caza-minerales', 'Caza-minerales'], ['gps-humano', 'GPS humano'],
  ],
  'ingenieria-industrial': [['optimizador', 'optimizadora'], ['kaizen-con-patas', 'Kaizen con patas'], ['modo-eficiencia', 'Modo eficiencia'], ['caza-cuellos-de-botella', 'Caza-cuellos de botella']],
  'ingenieria-electronica-electrica': [['chispitas'], ['alto-voltaje', 'Alto voltaje'], ['cortocircuito', 'Cortocircuito'], ['modo-resistencia', 'Modo resistencia']],
  'ingenieria-sistemas-informatica': [['ingeniero-404', 'ingeniera-404'], ['dev-sin-sueno', 'Dev sin sueño'], ['modo-compilando', 'Modo compilando'], ['caza-bugs', 'Caza-bugs']],
  'quimica-ingenieria-quimica': [['matraz'], ['modo-reaccion', 'Modo reacción'], ['caza-moleculas', 'Caza-moléculas'], ['pura-quimica', 'Pura química']],
  'ciencias-administrativas': [['gerente-al-toque', 'gerenta-al-toque'], ['ceo-del-salon', 'CEO del salón'], ['modo-liderazgo', 'Modo liderazgo'], ['jefe-sin-sueldo', 'Jefe sin sueldo', 'jefa-sin-sueldo', 'Jefa sin sueldo']],
  'ciencias-contables': [['caza-soles'], ['modo-balance', 'Modo balance'], ['cuadra-cuentas', 'Cuadra-cuentas'], ['auditor-de-memes', 'Auditor de memes', 'auditora-de-memes', 'Auditora de memes']],
  'ciencias-economicas': [['oferta-y-demanda'], ['modo-inflacion', 'Modo inflación'], ['pbi-con-patas', 'PBI con patas'], ['caza-ofertas', 'Caza-ofertas']],
  'letras-ciencias-humanas': [['poeta-de-la-casona'], ['modo-metafora', 'Modo metáfora'], ['caza-tildes', 'Caza-tildes'], ['escritor-sin-editorial', 'Escritor sin editorial', 'escritora-sin-editorial', 'Escritora sin editorial']],
  educacion: [['profe-con-cancha'], ['recreo-eterno', 'Recreo eterno'], ['modo-pizarra', 'Modo pizarra'], ['caza-tareas', 'Caza-tareas']],
  'derecho-ciencia-politica': [['modo-fiscal'], ['objecion-profe', 'Objeción, profe'], ['abogado-del-diablo', 'Abogado del diablo', 'abogada-del-diablo', 'Abogada del diablo'], ['modo-sentencia', 'Modo sentencia']],
  'ciencias-sociales': [['debate-a-full'], ['modo-asamblea', 'Modo asamblea'], ['caza-discusiones', 'Caza-discusiones'], ['revolucion-pendiente', 'Revolución pendiente']],
};

export const getSelectableTaglines = (
  faculty: SelectableFacultyId,
  category: AvatarCategory,
  originalText: string,
): readonly FacultyTaglineOption[] => {
  const [original, ...alternates] = catalogs[faculty];
  const feminine = category === 'feminine';
  return [
    { id: (feminine ? original[1] : undefined) ?? original[0], text: originalText },
    ...alternates.map(([id, text, feminineId, feminineText]) => ({
      id: (feminine ? feminineId : undefined) ?? id,
      text: (feminine ? feminineText : undefined) ?? text,
    })),
  ];
};
