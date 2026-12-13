import React, { useCallback, useMemo } from 'react';
import Mapbox, { type SymbolLayerStyle } from '@rnmapbox/maps';

import {
  getFaculty,
  isSelectableFacultyId,
  type SelectableFacultyId,
} from '../../../shared/config/avatars';
import {
  FACULTIES_GEOJSON,
  type FacultyFeature,
  type FacultyFeatureCollection,
} from '../constants/faculty_locations';

export const FACULTY_MAP_IMAGES = {
  facultyMarker: require('../../../assets/faculties/faculty-marker.png'),
  facultyMarkerSelected: require('../../../assets/faculties/faculty-marker-selected.png'),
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

const INSPECTED_PREFERRED_MARKER_STYLE: SymbolLayerStyle = {
  ...PREFERRED_MARKER_STYLE,
  iconSize: sizeByZoom(0.34, 0.51, 0.57),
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
  const isInspectingPreferred =
    selectedFacultyId !== null && selectedId === highlightedId;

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
      textOffset: [0, -2.8],
      textColor: isDarkMode ? '#FFFFFF' : '#3B2A6B',
      textHaloColor: isDarkMode ? '#1A1A1A' : '#FFFFFF',
      textHaloWidth: 1.5,
    }),
    [isDarkMode],
  );

  const inspectedLabelStyle = useMemo<SymbolLayerStyle>(
    () => ({
      ...LABEL_LAYOUT,
      textField: selectedFacultyId
        ? getFaculty(selectedFacultyId)?.label ?? ''
        : '',
      textSize: 13,
      textMaxWidth: 13,
      textOffset: [0, -3],
      textColor: isDarkMode ? '#FFFFFF' : '#3B2A6B',
      textHaloColor: isDarkMode ? '#1A1A1A' : '#FFFFFF',
      textHaloWidth: 1.75,
    }),
    [isDarkMode, selectedFacultyId],
  );

  const preferredLabelShape = useMemo(
    () =>
      singleFeatureShape(isInspectingPreferred ? null : highlightedFacultyId),
    [highlightedFacultyId, isInspectingPreferred],
  );

  const inspectedLabelShape = useMemo(
    () => singleFeatureShape(selectedFacultyId),
    [selectedFacultyId],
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
          style={FACULTY_MARKER_STYLE}
        />
        <Mapbox.SymbolLayer
          id="facultiesInspectedLayer"
          filter={[
            'all',
            ['==', FACULTY_ID, selectedId],
            ['!=', FACULTY_ID, highlightedId],
          ] as const}
          style={INSPECTED_MARKER_STYLE}
        />
        <Mapbox.SymbolLayer
          id="facultiesHighlightedLayer"
          filter={['==', FACULTY_ID, highlightedId] as const}
          style={
            isInspectingPreferred
              ? INSPECTED_PREFERRED_MARKER_STYLE
              : PREFERRED_MARKER_STYLE
          }
        />
      </Mapbox.ShapeSource>
      {/* Las etiquetas viven en fuentes propias sin onPress. */}
      <Mapbox.ShapeSource
        id="facultyPreferredLabelSource"
        shape={preferredLabelShape}
      >
        <Mapbox.SymbolLayer
          id="facultyPreferredLabelLayer"
          style={preferredLabelStyle}
        />
      </Mapbox.ShapeSource>
      <Mapbox.ShapeSource
        id="facultyInspectLabelSource"
        shape={inspectedLabelShape}
      >
        <Mapbox.SymbolLayer
          id="facultyInspectLabelLayer"
          style={inspectedLabelStyle}
        />
      </Mapbox.ShapeSource>
    </>
  );
};
