import React from 'react';
import { StyleSheet, Text, TouchableOpacity } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';
import { StopCard } from '../src/features/map/components/StopCard';
import { useThemeStore } from '../src/store/themeStore';

jest.mock('../src/store/themeStore', () => ({
  useThemeStore: require('zustand').create(() => ({ isDarkMode: false })),
}));
jest.mock('react-native-reanimated', () => {
  const ReactNative = require('react-native');
  return {
    __esModule: true,
    default: { View: ReactNative.View },
    FadeIn: { duration: () => undefined },
    FadeOut: { duration: () => undefined },
    useSharedValue: (value: number) => ({ value }),
    useAnimatedStyle: () => ({}),
    withRepeat: (value: number) => value,
    withTiming: (value: number) => value,
    interpolate: () => 0,
  };
});
jest.mock('react-native-linear-gradient', () => 'LinearGradient');
jest.mock('react-native-vector-icons/MaterialCommunityIcons', () => 'Icon');

it('mantiene el plazo del skeleton y el cierre al cambiar de tema', async () => {
  jest.useFakeTimers();
  const onClose = jest.fn();
  const title = 'Paradero con un nombre particularmente largo para dos líneas';
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    useThemeStore.setState({ isDarkMode: false });
    await act(async () => { renderer = TestRenderer.create(<StopCard title={title} onClose={onClose} />); });
    const card = renderer.root.findByType(TouchableOpacity);
    expect(StyleSheet.flatten(card.props.style).backgroundColor).toBe('#FFFFFF');
    expect(renderer.root.findAllByType(Text).some(text => text.props.children === title)).toBe(false);
    act(() => { jest.advanceTimersByTime(300); });
    act(() => { useThemeStore.setState({ isDarkMode: true }); });
    expect(renderer.root.findByType(TouchableOpacity)).toBe(card);
    expect(StyleSheet.flatten(card.props.style).backgroundColor).toBe('#182C3A');
    act(() => { jest.advanceTimersByTime(299); });
    expect(renderer.root.findAllByType(Text).some(text => text.props.children === title)).toBe(false);
    act(() => { jest.advanceTimersByTime(1); });
    const titleText = renderer.root.findAllByType(Text).find(text => text.props.children === title);
    expect(titleText?.props.numberOfLines).toBe(2);
    expect(StyleSheet.flatten(titleText?.props.style).color).toBe('#FFFFFF');
    act(() => { card.props.onPress(); });
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => { renderer?.unmount(); });
    jest.useRealTimers();
  }
});
