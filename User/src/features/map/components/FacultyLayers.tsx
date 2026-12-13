import React, { useCallback, useMemo } from 'react';
import Mapbox, { type SymbolLayerStyle } from '@rnmapbox/maps';

import {
  isSelectableFacultyId,
  type SelectableFacultyId,
} from '../../../shared/config/avatars';
import {
  FACULTIES_GEOJSON,
  type FacultyFeature,
  type FacultyFeatureCollection,
} from '../constants/faculty_locations';

export const FACULTY_MAP_IMAGES = {
  facultyMarker: require('../../../assets/faculties/faculty-tile-light.png'),
  facultyMarkerDark: require('../../../assets/faculties/faculty-tile-dark.png'),
  facultyMarkerSelected: require('../../../assets/faculties/faculty-tile-preferred.png'),
};

const FACULTY_HITBOX = { width: 20, height: 20 };
const FACULTY_ID = ['get', 'id'] as const;

const FACULTY_FEATURES_BY_ID = new Map<SelectableFacultyId, FacultyFeature>(
  FACULTIES_GEOJSON.features.map(feature => [feature.id, feature]),
);

// Etiquetas con un único punto: el texto nunca depende de filtros sobre los 17.
const singleFeatureShape = (
  id: SelectableFacultyId | null,
): FacultyFeatureCollection => {
  const feature = id ? FACULTY_FEATURES_BY_ID.get(id) : undefined;
  return { type: 'FeatureCollection', features: feature ? [feature] : [] };
};

const sizeByZoom = (
  far: number,
  initial: number,
  near: number,
): NonNullable<SymbolLayerStyle['iconSize']> =>
  ['interpolate', ['linear'], ['zoom'], 13, far, 15.1, initial, 18, near];

const FACULTY_MARKER_STYLE: SymbolLayerStyle = {
  iconImage: 'facultyMarker',
  iconAnchor: 'bottom',
  iconSize: sizeByZoom(0.2, 0.34, 0.39),
  iconAllowOverlap: false,
};

const INSPECTED_MARKER_STYLE: SymbolLayerStyle = {
  ...FACULTY_MARKER_STYLE,
  iconSize: sizeByZoom(0.24, 0.4, 0.46),
};

const PREFERRED_MARKER_STYLE: SymbolLayerStyle = {
  ...FACULTY_MARKER_STYLE,
  iconImage: 'facultyMarkerSelected',
  iconSize: sizeByZoom(0.3, 0.46, 0.52),
};

const DARK_MARKER_STYLE: SymbolLayerStyle = {
  ...FACULTY_MARKER_STYLE,
  iconImage: 'facultyMarkerDark',
};

const DARK_INSPECTED_MARKER_STYLE: SymbolLayerStyle = {
  ...INSPECTED_MARKER_STYLE,
  iconImage: 'facultyMarkerDark',
};

const LABEL_LAYOUT: SymbolLayerStyle = {
  textAnchor: 'bottom',
  textLineHeight: 1.1,
  textAllowOverlap: true,
  textIgnorePlacement: true,
};

interface FacultyLayersProps {
  highlightedFacultyId: SelectableFacultyId | null;
  selectedFacultyId: SelectableFacultyId | null;
  isDarkMode: boolean;
  onPress: (id: SelectableFacultyId) => void;
}

export const FacultyLayers = ({
  highlightedFacultyId,
  selectedFacultyId,
  isDarkMode,
  onPress,
}: FacultyLayersProps) => {
  const highlightedId = highlightedFacultyId ?? '';
  const selectedId = selectedFacultyId ?? '';

  const handlePress = useCallback(
    (event: { features: GeoJSON.Feature[] }) => {
      const id = event.features[0]?.properties?.id;
      if (isSelectableFacultyId(id)) onPress(id);
    },
    [onPress],
  );

  const preferredLabelStyle = useMemo<SymbolLayerStyle>(
    () => ({
      ...LABEL_LAYOUT,
      textField: 'Mi facultad',
      textSize: 11,
      textMaxWidth: 10,
      textOffset: [0, -2.2],
      textColor: isDarkMode ? '#FFFFFF' : '#3B2A6B',
      textHaloColor: isDarkMode ? '#1A1A1A' : '#FFFFFF',
      textHaloWidth: 1.5,
    }),
    [isDarkMode],
  );

  const preferredLabelShape = useMemo(
    () => singleFeatureShape(highlightedFacultyId),
    [highlightedFacultyId],
  );

  return (
    <>
      <Mapbox.ShapeSource
        id="facultiesSource"
        shape={FACULTIES_GEOJSON}
        hitbox={FACULTY_HITBOX}
        onPress={handlePress}
      >
        <Mapbox.SymbolLayer
          id="facultiesLayer"
          filter={[
            'all',
            ['!=', FACULTY_ID, highlightedId],
            ['!=', FACULTY_ID, selectedId],
          ] as const}
          style={isDarkMode ? DARK_MARKER_STYLE : FACULTY_MARKER_STYLE}
        />
        <Mapbox.SymbolLayer
          id="facultiesInspectedLayer"
          filter={[
            'all',
            ['==', FACULTY_ID, selectedId],
            ['!=', FACULTY_ID, highlightedId],
          ] as const}
          style={isDarkMode ? DARK_INSPECTED_MARKER_STYLE : INSPECTED_MARKER_STYLE}
        />
        <Mapbox.SymbolLayer
          id="facultiesHighlightedLayer"
          filter={['==', FACULTY_ID, highlightedId] as const}
          style={PREFERRED_MARKER_STYLE}
        />
      </Mapbox.ShapeSource>
      {/* La etiqueta permanente vive en una fuente sin onPress. */}
      <Mapbox.ShapeSource
        id="facultyPreferredLabelSource"
        shape={preferredLabelShape}
      >
        <Mapbox.SymbolLayer
          id="facultyPreferredLabelLayer"
          style={preferredLabelStyle}
        />
      </Mapbox.ShapeSource>
    </>
  );
};
