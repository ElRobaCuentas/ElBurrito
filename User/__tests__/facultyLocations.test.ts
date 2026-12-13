import { FACULTIES } from '../src/shared/config/avatars';
import {
  FACULTIES_GEOJSON,
  FACULTY_REFERENCE_POINTS,
} from '../src/features/map/constants/faculty_locations';

const EXPECTED_POINTS: Record<string, [number, number]> = {
  odontologia: [-77.086086, -12.054093],
  psicologia: [-77.087156, -12.053515],
  'ciencias-biologicas': [-77.081923, -12.059293],
  'ciencias-fisicas': [-77.081668, -12.05992],
  'ciencias-matematicas': [-77.082073, -12.060324],
  'ingenieria-geologica-minera-metalurgica-geografica': [-77.084766, -12.060549],
  'ingenieria-industrial': [-77.081011, -12.059831],
  'ingenieria-electronica-electrica': [-77.087087, -12.055174],
  'ingenieria-sistemas-informatica': [-77.08574, -12.053157],
  'quimica-ingenieria-quimica': [-77.083695, -12.060324],
  'ciencias-administrativas': [-77.081477, -12.057643],
  'ciencias-contables': [-77.080869, -12.05782],
  'ciencias-economicas': [-77.080764, -12.057892],
  'letras-ciencias-humanas': [-77.080992, -12.057536],
  educacion: [-77.084791, -12.054657],
  'derecho-ciencia-politica': [-77.080531, -12.058439],
  'ciencias-sociales': [-77.081693, -12.058039],
};

describe('catálogo geográfico de facultades', () => {
  it('corresponde exactamente a las 17 facultades seleccionables', () => {
    const catalogIds = Object.keys(FACULTY_REFERENCE_POINTS).sort();
    const expectedIds = Object.keys(EXPECTED_POINTS).sort();

    expect(catalogIds).toHaveLength(17);
    expect(catalogIds).toEqual(expectedIds);
    expect(FACULTIES.map(faculty => faculty.id).sort()).toEqual(catalogIds);
  });

  it('conserva las coordenadas entregadas en orden GeoJSON', () => {
    for (const [id, coordinates] of Object.entries(EXPECTED_POINTS)) {
      expect(FACULTY_REFERENCE_POINTS[id as keyof typeof FACULTY_REFERENCE_POINTS])
        .toEqual(coordinates);
    }
  });

  it('no incluye facultades históricas', () => {
    const catalogIds = Object.keys(FACULTY_REFERENCE_POINTS);

    expect(catalogIds).not.toContain('farmacia-bioquimica');
    expect(catalogIds).not.toContain('medicina-san-fernando');
    expect(catalogIds).not.toContain('medicina-veterinaria');
  });

  it('deriva una colección estable con un punto y un identificador por facultad', () => {
    const features = FACULTIES_GEOJSON.features;

    expect(features).toHaveLength(17);
    expect(new Set(features.map(feature => feature.id)).size).toBe(17);

    for (const feature of features) {
      expect(feature.type).toBe('Feature');
      expect(feature.id).toBe(feature.properties.id);
      expect(Object.keys(feature.properties)).toEqual(['id']);
      expect(feature.geometry.type).toBe('Point');
      expect(feature.geometry.coordinates).toEqual(
        EXPECTED_POINTS[feature.id],
      );
    }
  });
});
