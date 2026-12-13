import React from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { TYPOGRAPHY } from '../../../shared/theme/typography';

interface FacultyCardProps {
  title: string;
  isDarkMode: boolean;
  onClose: () => void;
}

export const FacultyCard = ({ title, isDarkMode, onClose }: FacultyCardProps) => {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const cardWidth = Math.min(240, Math.max(0, width - 32));
  // Si no hay 80 pt a la derecha (margen, FAB y separación), sube la tarjeta.
  const marginBottom = (width - cardWidth) / 2 < 80
    ? 2 * insets.bottom + (Platform.OS === 'android' ? 72 : 62)
    : 0;

  return (
    <TouchableOpacity
      activeOpacity={0.85}
      onPress={onClose}
      accessibilityRole="button"
      accessibilityLabel={`Facultad: ${title}. Cerrar consulta`}
      style={[
        styles.card,
        { width: cardWidth, marginBottom, backgroundColor: isDarkMode ? '#182C3A' : '#FFFFFF' },
      ]}
    >
      <View style={[styles.academicIcon, { backgroundColor: isDarkMode ? '#39265C' : '#EDE9FE' }]}>
        <Icon name="school-outline" size={20} color={isDarkMode ? '#D8CAFF' : '#7950C9'} />
      </View>
      <View style={styles.content}>
        <Text style={[styles.label, { color: isDarkMode ? '#9EB3C4' : '#64748B' }]}>FACULTAD</Text>
        <Text style={[styles.title, { color: isDarkMode ? '#FFFFFF' : '#182C3A' }]}>{title}</Text>
      </View>
      <View style={[styles.close, { backgroundColor: isDarkMode ? '#294353' : '#EEF2F6' }]}>
        <Icon name="close" size={18} color={isDarkMode ? '#FFFFFF' : '#64748B'} />
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'rgba(121, 80, 201, 0.45)',
    paddingHorizontal: 15,
    paddingVertical: 12,
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
  },
  academicIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  content: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    justifyContent: 'center',
  },
  label: {
    fontSize: 10,
    fontFamily: TYPOGRAPHY.primary.bold,
    letterSpacing: 1,
    marginBottom: 2,
  },
  title: {
    fontSize: 15,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    letterSpacing: -0.3,
  },
  close: {
    marginLeft: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
