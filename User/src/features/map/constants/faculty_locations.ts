import {
  FACULTIES,
  isSelectableFacultyId,
  type FacultyOption,
  type SelectableFacultyId,
} from '../../../shared/config/avatars';

// Puntos de referencia de las facultades, recopilados con Google Earth.
// Orden GeoJSON: longitud, latitud. No son entradas principales certificadas:
// conservar estos valores exactos y no desplazarlos para resolver problemas visuales.
export type FacultyCoordinates = [longitude: number, latitude: number];

export const FACULTY_REFERENCE_POINTS: Record<SelectableFacultyId, FacultyCoordinates> = {
  odontologia: [-77.086086, -12.054093],
  psicologia: [-77.087156, -12.053515],
  'ciencias-biologicas': [-77.081923, -12.059293],
  'ciencias-fisicas': [-77.081668, -12.059920],
  'ciencias-matematicas': [-77.082073, -12.060324],
  'ingenieria-geologica-minera-metalurgica-geografica': [-77.084766, -12.060549],
  'ingenieria-industrial': [-77.081011, -12.059831],
  'ingenieria-electronica-electrica': [-77.087087, -12.055174],
  'ingenieria-sistemas-informatica': [-77.085740, -12.053157],
  'quimica-ingenieria-quimica': [-77.083695, -12.060324],
  'ciencias-administrativas': [-77.081477, -12.057643],
  'ciencias-contables': [-77.080869, -12.057820],
  'ciencias-economicas': [-77.080764, -12.057892],
  'letras-ciencias-humanas': [-77.080992, -12.057536],
  educacion: [-77.084791, -12.054657],
  'derecho-ciencia-politica': [-77.080531, -12.058439],
  'ciencias-sociales': [-77.081693, -12.058039],
};

export interface FacultyFeatureProperties {
  id: SelectableFacultyId;
}

export interface FacultyFeature {
  type: 'Feature';
  id: SelectableFacultyId;
  properties: FacultyFeatureProperties;
  geometry: {
    type: 'Point';
    coordinates: FacultyCoordinates;
  };
}

export interface FacultyFeatureCollection {
  type: 'FeatureCollection';
  features: FacultyFeature[];
}

const isSelectableFaculty = (
  faculty: FacultyOption,
): faculty is FacultyOption & { id: SelectableFacultyId } =>
  isSelectableFacultyId(faculty.id);

// La identidad y el nombre viven en avatars.ts; este catálogo solo aporta la
// ubicación. La colección se crea una sola vez para que el mapa no reconstruya
// la fuente mientras el Burrito actualiza su posición.
export const FACULTIES_GEOJSON: FacultyFeatureCollection = {
  type: 'FeatureCollection',
  features: FACULTIES.filter(isSelectableFaculty).map(faculty => ({
    type: 'Feature' as const,
    id: faculty.id,
    properties: { id: faculty.id },
    geometry: {
      type: 'Point' as const,
      coordinates: FACULTY_REFERENCE_POINTS[faculty.id],
    },
  })),
};
