import React from 'react';
import { Animated } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import Mapbox from '@rnmapbox/maps';
import { Map as CampusMap } from '../src/features/map/components/Map';
import { useBusSkinStore } from '../src/store/busSkinStore';
import { useBurritoStore } from '../src/store/burritoLocationStore';

const mockMapMounted = jest.fn();
jest.mock('@rnmapbox/maps', () => {
  const { useEffect } = require('react');
  const empty = () => null;
  const childrenOnly = ({ children }: { children: React.ReactNode }) => children;
  return {
    setAccessToken: jest.fn(),
    StyleURL: { Street: 'street', Dark: 'dark' },
    MapView: ({ children }: { children: React.ReactNode }) => {
      useEffect(() => { mockMapMounted(); }, []);
      return children;
    },
    Camera: () => null,
    Images: () => null,
    ShapeSource: childrenOnly,
    LineLayer: empty,
    CircleLayer: () => null,
    SymbolLayer: () => null,
  };
});
jest.mock('../src/store/burritoLocationStore', () => ({
  useBurritoStore: require('zustand').create(() => ({ busMovementStates: {} })),
}));
jest.mock('../src/store/userStore', () => ({
  useUserStore: require('zustand').create(() => ({ faculty: null })),
}));
jest.mock('../src/features/map/components/StopCard', () => ({ StopCard: () => null }));
jest.mock('react-native-reanimated', () => ({}));
jest.mock('react-native-haptic-feedback', () => ({}));
jest.mock('@react-native-firebase/analytics', () => jest.fn());
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@env', () => ({ MAPBOX_PUBLIC_TOKEN: 'test' }), { virtual: true });

it('cambia solo el icono y conserva el mapa y el seguimiento activos', async () => {
  const timing = jest.spyOn(Animated, 'timing');
  const loop = jest.spyOn(Animated, 'loop').mockReturnValue({
    start: jest.fn(), stop: jest.fn(), reset: jest.fn(),
  });
  const parallel = jest.spyOn(Animated, 'parallel').mockReturnValue({
    start: jest.fn(), stop: jest.fn(), reset: jest.fn(),
  });
  const locations = {
    bus: { latitude: -12.057, longitude: -77.084, heading: 135, isActive: true },
  };
  useBurritoStore.setState({ busMovementStates: { bus: 'moving' } });
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = TestRenderer.create(<CampusMap locations={locations} isDarkMode={false} />);
    });
    const marker = () => renderer.root.findAllByType(Mapbox.SymbolLayer)
      .find(layer => layer.props.id === 'busLayer');
    const source = (id: string) => renderer.root.findAllByType(Mapbox.ShapeSource)
      .find(layer => layer.props.id === id);
    const originalStyle = marker()?.props.style;
    expect(originalStyle).toMatchObject({ iconImage: 'busIcon', iconSize: 0.08, iconRotate: 45 });
    const shape = source('busSource')?.props.shape;
    expect(shape.geometry.coordinates).toEqual([-77.084, -12.057]);
    const route = source('routeSource')?.props.shape;
    const stops = source('stopsSource')?.props.shape;
    const camera = renderer.root.findByType(Mapbox.Camera);
    const images = renderer.root.findByType(Mapbox.Images).props.images;
    expect(images).toEqual({
      busIcon: require('../src/assets/bus.png'),
      busIconRed: require('../src/assets/buses/bus-red.png'),
      facultyMarker: require('../src/assets/faculties/faculty-marker.png'),
      facultyMarkerSelected: require('../src/assets/faculties/faculty-marker-selected.png'),
    });
    expect(loop).toHaveBeenCalledTimes(1);
    timing.mockClear();

    await act(async () => { await useBusSkinStore.getState().save('rojo'); });
    expect(marker()?.props.style).toEqual({ ...originalStyle, iconImage: 'busIconRed' });
    expect(source('busSource')?.props.shape).toBe(shape);
    expect(source('radarSource')?.props.shape).toBe(shape);
    expect(source('routeSource')?.props.shape).toBe(route);
    expect(source('stopsSource')?.props.shape).toBe(stops);
    expect(renderer.root.findByType(Mapbox.Camera)).toBe(camera);
    expect(renderer.root.findByType(Mapbox.Images).props.images).toBe(images);
    expect(mockMapMounted).toHaveBeenCalledTimes(1);
    expect(loop).toHaveBeenCalledTimes(1);
    expect(timing).not.toHaveBeenCalled();

    await act(async () => {
      renderer.update(<CampusMap locations={{
        bus: { ...locations.bus, longitude: -77.083, heading: 180 },
      }} isDarkMode={false} />);
    });
    expect(parallel).toHaveBeenCalledTimes(1);
    expect(timing).toHaveBeenCalledTimes(2);
    expect(marker()?.props.style).toMatchObject({ iconImage: 'busIconRed', iconRotate: 90 });

    await act(async () => { useBurritoStore.setState({ busMovementStates: { bus: 'offline' } }); });
    expect(marker()).toBeUndefined();
    expect(source('radarSource')).toBeUndefined();
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.restoreAllMocks();
  }
});
