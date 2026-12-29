import React from 'react';
import { View, TouchableOpacity, StyleSheet, Platform } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

interface FABProps {
  onCenterMap: () => void;
  isDarkMode: boolean;
}

export const FAB = ({ onCenterMap, isDarkMode }: FABProps) => {
  const insets = useSafeAreaInsets();

  return (
    <View
      style={[
        styles.container,
        {
          bottom: Platform.OS === 'android' ? insets.bottom + 52 : insets.bottom + 42
        }
      ]}
    >
      <TouchableOpacity
        style={[styles.button, { backgroundColor: isDarkMode ? '#182C3A' : '#FFFFFF' }]}
        onPress={onCenterMap}
        activeOpacity={0.8}
      >
        <Icon name="map-outline" size={24} color={isDarkMode ? '#FFFFFF' : '#1A1A1A'} />
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    right: 20,
    flexDirection: 'column',
    alignItems: 'center',
  },
  button: {
    width: 52,
    height: 52,
    borderRadius: 26,
    borderWidth: 1,
    borderColor: 'rgba(0, 174, 239, 0.35)',
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    elevation: 8,
  },
});
