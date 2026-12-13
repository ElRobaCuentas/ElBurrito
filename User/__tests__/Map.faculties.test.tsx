import React from 'react';
import { Animated } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import Mapbox from '@rnmapbox/maps';
import { Map as CampusMap } from '../src/features/map/components/Map';
import { StopCard } from '../src/features/map/components/StopCard';
import { useBurritoStore } from '../src/store/burritoLocationStore';
import { useUserStore } from '../src/store/userStore';

jest.mock('@rnmapbox/maps', () => {
  const childrenOnly = ({ children }: { children: React.ReactNode }) => children;
  return {
    setAccessToken: jest.fn(),
    StyleURL: { Street: 'street', Dark: 'dark' },
    MapView: childrenOnly,
    StyleImport: () => null,
    Camera: () => null,
    Images: () => null,
    ShapeSource: childrenOnly,
    LineLayer: () => null,
    CircleLayer: () => null,
    SymbolLayer: () => null,
  };
});

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  const chain: any = {
    duration: () => chain,
    easing: () => chain,
    springify: () => chain,
    stiffness: () => chain,
    damping: () => chain,
    mass: () => chain,
  };
  return {
    __esModule: true,
    default: { View },
    FadeInDown: chain,
    FadeOutDown: chain,
    Easing: { in: () => undefined, ease: undefined },
  };
});

jest.mock('../src/features/map/components/StopCard', () => ({
  StopCard: () => null,
}));
jest.mock('react-native-haptic-feedback', () => ({ trigger: jest.fn() }));
jest.mock('@react-native-firebase/analytics', () => () => ({ logEvent: jest.fn() }));
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@env', () => ({ MAPBOX_PUBLIC_TOKEN: 'test' }), { virtual: true });
jest.mock('../src/store/burritoLocationStore', () => ({
  useBurritoStore: require('zustand').create(() => ({ busMovementStates: {} })),
}));
jest.mock('../src/store/userStore', () => ({
  useUserStore: require('zustand').create(() => ({ faculty: null })),
}));

const locations = {
  bus: { latitude: -12.057, longitude: -77.084, heading: 135, isActive: true },
};

const mockAnimations = () => {
  jest.spyOn(Animated, 'timing').mockReturnValue({
    start: jest.fn(), stop: jest.fn(), reset: jest.fn(),
  } as any);
  jest.spyOn(Animated, 'loop').mockReturnValue({
    start: jest.fn(), stop: jest.fn(), reset: jest.fn(),
  } as any);
  jest.spyOn(Animated, 'parallel').mockReturnValue({
    start: jest.fn(), stop: jest.fn(), reset: jest.fn(),
  } as any);
};

const renderMap = async () => {
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    renderer = TestRenderer.create(<CampusMap locations={locations} isDarkMode={false} />);
  });
  return renderer;
};

const findSource = (renderer: TestRenderer.ReactTestRenderer, id: string) =>
  renderer.root.findAllByType(Mapbox.ShapeSource).find(source => source.props.id === id);

const findLayer = (renderer: TestRenderer.ReactTestRenderer, id: string) =>
  renderer.root.findAllByType(Mapbox.SymbolLayer).find(layer => layer.props.id === id);

const labelIds = (
  renderer: TestRenderer.ReactTestRenderer,
  sourceId: 'facultyPreferredLabelSource' | 'facultyInspectLabelSource',
) =>
  findSource(renderer, sourceId)!.props.shape.features.map(
    (feature: { id: string }) => feature.id,
  );

const expectLabels = (
  renderer: TestRenderer.ReactTestRenderer,
  options: { preferred?: string; inspected?: string; inspectedName?: string },
) => {
  expect(
    findLayer(renderer, 'facultyPreferredLabelLayer')!.props.style.textField,
  ).toBe('Mi facultad');
  expect(labelIds(renderer, 'facultyPreferredLabelSource')).toEqual(
    options.preferred ? [options.preferred] : [],
  );
  expect(
    findLayer(renderer, 'facultyInspectLabelLayer')!.props.style.textField,
  ).toBe(options.inspectedName ?? '');
  expect(labelIds(renderer, 'facultyInspectLabelSource')).toEqual(
    options.inspected ? [options.inspected] : [],
  );
};

const pressFaculty = async (
  renderer: TestRenderer.ReactTestRenderer,
  id: string,
) => {
  await act(async () => {
    findSource(renderer, 'facultiesSource')?.props.onPress({
      features: [{ properties: { id } }],
    });
  });
};

const pressStop = async (
  renderer: TestRenderer.ReactTestRenderer,
  id: string,
  name: string,
) => {
  await act(async () => {
    findSource(renderer, 'stopsSource')?.props.onPress({
      features: [{ properties: { id, name } }],
    });
  });
};

describe('facultades en el mapa', () => {
  beforeEach(() => {
    mockAnimations();
    useUserStore.setState({ faculty: null });
    useBurritoStore.setState({ busMovementStates: {} });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('carga las 17 facultades en una fuente independiente', async () => {
    const renderer = await renderMap();
    try {
      const features = findSource(renderer, 'facultiesSource')?.props.shape.features;
      expect(features).toHaveLength(17);
      expect(findSource(renderer, 'facultyPreferredLabelSource')?.props.onPress).toBeUndefined();
      expect(findSource(renderer, 'facultyInspectLabelSource')?.props.onPress).toBeUndefined();
      expect(features.find((f: any) => f.id === 'ciencias-contables').geometry).toEqual({
        type: 'Point',
        coordinates: [-77.080869, -12.05782],
      });
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('sin facultad no destaca ninguna y todas quedan en la capa general', async () => {
    const renderer = await renderMap();
    try {
      expect(findLayer(renderer, 'facultiesHighlightedLayer')?.props.filter)
        .toEqual(['==', ['get', 'id'], '']);
      expect(findLayer(renderer, 'facultiesLayer')?.props.filter)
        .toEqual(['all', ['!=', ['get', 'id'], ''], ['!=', ['get', 'id'], '']]);
      expectLabels(renderer, {});
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('destaca la facultad del perfil y actualiza el destacado al cambiarla', async () => {
    useUserStore.setState({ faculty: 'ciencias-contables' });
    const renderer = await renderMap();
    try {
      const highlighted = () =>
        findLayer(renderer, 'facultiesHighlightedLayer')!.props;

      expect(highlighted().filter).toEqual(['==', ['get', 'id'], 'ciencias-contables']);
      expect(highlighted().style).toMatchObject({
        iconImage: 'facultyMarkerSelected',
      });
      expectLabels(renderer, { preferred: 'ciencias-contables' });

      await act(async () => { useUserStore.setState({ faculty: 'psicologia' }); });

      expect(highlighted().filter).toEqual(['==', ['get', 'id'], 'psicologia']);
      expectLabels(renderer, { preferred: 'psicologia' });
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('elimina el destacado al quitar la facultad o con una facultad histórica', async () => {
    useUserStore.setState({ faculty: 'medicina-san-fernando' });
    const renderer = await renderMap();
    try {
      expect(findLayer(renderer, 'facultiesHighlightedLayer')?.props.filter)
        .toEqual(['==', ['get', 'id'], '']);

      await act(async () => { useUserStore.setState({ faculty: 'educacion' }); });
      expect(findLayer(renderer, 'facultiesHighlightedLayer')?.props.filter)
        .toEqual(['==', ['get', 'id'], 'educacion']);

      await act(async () => { useUserStore.setState({ faculty: null }); });
      expect(findLayer(renderer, 'facultiesHighlightedLayer')?.props.filter)
        .toEqual(['==', ['get', 'id'], '']);
      expectLabels(renderer, {});
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('reemplaza «Mi facultad» por el nombre al consultar la preferida y cambia de consulta sin tocar el perfil', async () => {
    useUserStore.setState({ faculty: 'ciencias-contables' });
    const renderer = await renderMap();
    try {
      const preferredStyle = () => findLayer(renderer, 'facultiesHighlightedLayer')!.props.style;
      const preferredSize = preferredStyle().iconSize;

      await pressFaculty(renderer, 'ciencias-contables');
      expectLabels(renderer, {
        inspected: 'ciencias-contables',
        inspectedName: 'Facultad de Ciencias Contables',
      });
      expect(preferredStyle().iconSize).not.toEqual(preferredSize);

      await pressFaculty(renderer, 'educacion');
      expectLabels(renderer, {
        preferred: 'ciencias-contables',
        inspected: 'educacion',
        inspectedName: 'Facultad de Educación',
      });
      expect(preferredStyle().iconSize).toEqual(preferredSize);
      expect(findLayer(renderer, 'facultiesInspectedLayer')?.props.filter).toEqual([
        'all', ['==', ['get', 'id'], 'educacion'], ['!=', ['get', 'id'], 'ciencias-contables'],
      ]);
      expect(useUserStore.getState().faculty).toBe('ciencias-contables');

      await pressFaculty(renderer, 'educacion');
      expectLabels(renderer, { preferred: 'ciencias-contables' });
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('mantiene la tarjeta de paradero al consultar una facultad y limpia la consulta al pulsar otro paradero', async () => {
    const renderer = await renderMap();
    try {
      await pressStop(renderer, '3', 'Gimnasio');
      expect(renderer.root.findAllByType(StopCard)).toHaveLength(1);
      expectLabels(renderer, {});

      await pressFaculty(renderer, 'educacion');
      expectLabels(renderer, {
        inspected: 'educacion',
        inspectedName: 'Facultad de Educación',
      });
      expect(renderer.root.findByType(StopCard).props.title).toBe('Gimnasio');

      await pressStop(renderer, '1', 'Odontología');
      expect(renderer.root.findAllByType(StopCard)).toHaveLength(1);
      expectLabels(renderer, {});
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('limpia la consulta y conserva el destacado al pulsar el fondo', async () => {
    useUserStore.setState({ faculty: 'psicologia' });
    const renderer = await renderMap();
    try {
      const shape = findSource(renderer, 'facultiesSource')?.props.shape;
      await pressFaculty(renderer, 'educacion');
      expectLabels(renderer, {
        preferred: 'psicologia',
        inspected: 'educacion',
        inspectedName: 'Facultad de Educación',
      });

      await act(async () => {
        renderer.root.findByType(Mapbox.MapView).props.onPress();
      });

      expectLabels(renderer, { preferred: 'psicologia' });
      expect(findSource(renderer, 'facultiesSource')?.props.shape).toBe(shape);
      expect(labelIds(renderer, 'facultyInspectLabelSource')).toEqual([]);
      expect(labelIds(renderer, 'facultyPreferredLabelSource')).toEqual(['psicologia']);
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });

  it('cierra la consulta a los 4 s y conserva la preferida con «Mi facultad»', async () => {
    jest.useFakeTimers();
    useUserStore.setState({ faculty: 'psicologia' });
    const renderer = await renderMap();
    try {
      await pressFaculty(renderer, 'educacion');
      expectLabels(renderer, {
        preferred: 'psicologia',
        inspected: 'educacion',
        inspectedName: 'Facultad de Educación',
      });

      await act(async () => { jest.advanceTimersByTime(3900); });
      expectLabels(renderer, {
        preferred: 'psicologia',
        inspected: 'educacion',
        inspectedName: 'Facultad de Educación',
      });

      await act(async () => { jest.advanceTimersByTime(100); });
      expectLabels(renderer, { preferred: 'psicologia' });
      expect(findLayer(renderer, 'facultiesInspectedLayer')?.props.filter).toEqual([
        'all', ['==', ['get', 'id'], ''], ['!=', ['get', 'id'], 'psicologia'],
      ]);
    } finally {
      await act(async () => { renderer.unmount(); });
      jest.useRealTimers();
    }
  });

  it('reinicia el temporizador al consultar otra facultad y lo limpia al repetir el pin', async () => {
    jest.useFakeTimers();
    const renderer = await renderMap();
    try {
      await pressFaculty(renderer, 'educacion');
      await act(async () => { jest.advanceTimersByTime(3000); });

      await pressFaculty(renderer, 'odontologia');
      await act(async () => { jest.advanceTimersByTime(3000); });
      expectLabels(renderer, {
        inspected: 'odontologia',
        inspectedName: 'Facultad de Odontología',
      });

      await act(async () => { jest.advanceTimersByTime(1000); });
      expectLabels(renderer, {});

      await pressFaculty(renderer, 'educacion');
      await act(async () => { jest.advanceTimersByTime(2000); });
      await pressFaculty(renderer, 'educacion');
      await act(async () => { jest.advanceTimersByTime(4000); });
      expectLabels(renderer, {});
    } finally {
      await act(async () => { renderer.unmount(); });
      jest.useRealTimers();
    }
  });

  it('conserva la fuente y el seguimiento del Burrito cuando cambia su posición', async () => {
    useBurritoStore.setState({ busMovementStates: { bus: 'moving' } });
    const renderer = await renderMap();
    try {
      const faculties = findSource(renderer, 'facultiesSource')?.props.shape;
      const stops = findSource(renderer, 'stopsSource')?.props.shape;
      const bus = findLayer(renderer, 'busLayer');
      expect(bus).toBeDefined();

      await act(async () => {
        renderer.update(
          <CampusMap
            locations={{
              bus: { ...locations.bus, longitude: -77.083, heading: 180 },
            }}
            isDarkMode={false}
          />,
        );
      });

      expect(findSource(renderer, 'facultiesSource')?.props.shape).toBe(faculties);
      expect(findSource(renderer, 'stopsSource')?.props.shape).toBe(stops);
      expect(findLayer(renderer, 'busLayer')).toBeDefined();
      expect(findLayer(renderer, 'busLayer')?.props.style.iconRotate).toBe(90);
    } finally {
      await act(async () => { renderer.unmount(); });
    }
  });
});
