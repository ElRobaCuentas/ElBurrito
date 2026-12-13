import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import LinearGradient from 'react-native-linear-gradient';
import { FAB } from '../src/features/map/components/FAB';
import { MapBranding } from '../src/features/map/components/MapBranding';

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('react-native-reanimated', () => ({
  __esModule: true,
  default: { View: ({ children }: { children: React.ReactNode }) => children },
  FadeInUp: { delay: () => ({ springify: () => ({}) }) },
}));
jest.mock('react-native-linear-gradient', () => 'LinearGradient');
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');
jest.mock('../src/store/burritoLocationStore', () => ({
  useBurritoStore: (selector: (state: unknown) => unknown) => selector({
    locations: { bus: { isActive: true, timestamp: 1 } },
    busMovementStates: { bus: 'moving' },
  }),
}));

it('actualiza superficies y conserva controles y estado al cambiar el tema', async () => {
  const onCenterMap = jest.fn();
  let renderer!: TestRenderer.ReactTestRenderer;
  const controls = (isDarkMode: boolean) => (
    <>
      <FAB onCenterMap={onCenterMap} isDarkMode={isDarkMode} />
      <MapBranding isDarkMode={isDarkMode} />
    </>
  );
  await act(async () => { renderer = TestRenderer.create(controls(false)); });
  const button = renderer.root.findByType(TouchableOpacity);
  const branding = renderer.root.findByType(MapBranding);
  expect(StyleSheet.flatten(button.props.style).backgroundColor).toBe('#FFFFFF');
  expect(renderer.root.findByType(Icon).props.color).toBe('#1A1A1A');
  expect(renderer.root.findByType(LinearGradient).props.colors).toEqual(['#FFFFFF', '#F1F9FC']);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'EN MOVIMIENTO')).toBe(true);

  await act(async () => { renderer.update(controls(true)); });
  expect(renderer.root.findByType(TouchableOpacity)).toBe(button);
  expect(renderer.root.findByType(MapBranding)).toBe(branding);
  expect(StyleSheet.flatten(button.props.style).backgroundColor).toBe('#182C3A');
  expect(renderer.root.findByType(Icon).props.color).toBe('#FFFFFF');
  expect(renderer.root.findByType(LinearGradient).props.colors).toEqual(['#203846', '#182C3A']);
  expect(renderer.root.findAllByType(Text).some(text => text.props.children === 'EN MOVIMIENTO')).toBe(true);
  act(() => { button.props.onPress(); });
  expect(onCenterMap).toHaveBeenCalledTimes(1);
  await act(async () => { renderer.unmount(); });
});
