import React, { useState, useEffect } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, useWindowDimensions } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
// 🔥 IMPORTAMOS REANIMATED Y LINEAR GRADIENT PARA EL SKELETON
import Animated, { FadeIn, FadeOut, useSharedValue, useAnimatedStyle, withRepeat, withTiming, interpolate } from 'react-native-reanimated';
import LinearGradient from 'react-native-linear-gradient';
import { useThemeStore } from '../../../store/themeStore'; 

interface Props {
  title: string;
  onClose: () => void;
}

const Skeleton = ({ isDarkMode }: { isDarkMode: boolean }) => {
  const shimmerValue = useSharedValue(-1);

  useEffect(() => {
    shimmerValue.value = withRepeat(
      withTiming(1, { duration: 1200 }),
      -1, 
      false
    );
  }, []);

  const animatedStyle = useAnimatedStyle(() => {
    const translateX = interpolate(shimmerValue.value, [-1, 1], [-200, 200]);
    return { transform: [{ translateX }] };
  });

  const theme = {
    bgBase: isDarkMode ? '#294353' : '#EEF2F6', 
    shimmer: isDarkMode 
      ? ['transparent', 'rgba(255,255,255,0.08)', 'transparent'] 
      : ['transparent', 'rgba(255,255,255,0.8)', 'transparent']
  };

  return (
    <View style={styles.skeletonContent}>
      <View style={[styles.skeletonBar, { width: '48%', height: 10, backgroundColor: theme.bgBase, marginBottom: 6 }]}>
        <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]}>
          <LinearGradient
            colors={theme.shimmer}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>
      <View style={[styles.skeletonBar, { width: '90%', height: 16, backgroundColor: theme.bgBase }]}>
        <Animated.View style={[StyleSheet.absoluteFill, animatedStyle]}>
          <LinearGradient
            colors={theme.shimmer}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      </View>
    </View>
  );
};

export const StopCard = ({ title, onClose }: Props) => {
  const [isLoading, setIsLoading] = useState(true);
  const isDarkMode = useThemeStore(state => state.isDarkMode);
  const { width } = useWindowDimensions();

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsLoading(false);
    }, 600);
    return () => clearTimeout(timer);
  }, [title]); 

  const cardBg = isDarkMode ? '#182C3A' : '#FFFFFF';
  const textColor = isDarkMode ? '#FFFFFF' : '#182C3A';
  const labelColor = isDarkMode ? '#9EB3C4' : '#64748B';
  const markerBg = isDarkMode ? '#FFB74D' : '#E65100';
  const markerColor = isDarkMode ? '#1A1A1A' : '#FFFFFF';
  const closeBg = isDarkMode ? '#294353' : '#EEF2F6';
  const iconColor = isDarkMode ? '#FFFFFF' : '#64748B';

  return (
    <TouchableOpacity 
      activeOpacity={0.85} 
      onPress={onClose} 
      style={[styles.cardContainer, { backgroundColor: cardBg, width: Math.min(240, Math.max(0, width - 32)) }]}
    >
      <View style={[styles.marker, { backgroundColor: markerBg }]}>
        <Text style={[styles.markerText, { color: markerColor }]}>P</Text>
      </View>
      {isLoading ? (
        <Animated.View 
          key="skeleton"
          exiting={FadeOut.duration(200)} // El skeleton desaparece rápido
          style={styles.contentWrapper}
        >
          <Skeleton isDarkMode={isDarkMode} />
        </Animated.View>
      ) : (
        <Animated.View 
          key="content"
          entering={FadeIn.duration(300)} 
          style={styles.contentWrapper}
        >
          <View style={styles.content}>
            <Text style={[styles.label, { color: labelColor }]}>Paradero</Text>
            <Text style={[styles.title, { color: textColor }]} numberOfLines={2}>{title}</Text>
          </View>
        </Animated.View>
      )}
      
      <View style={[styles.closeBtn, { backgroundColor: closeBg }]}>
        <Icon name="close" size={18} color={iconColor} />
      </View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  cardContainer: {
    borderRadius: 16,
    paddingHorizontal: 15,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(0, 174, 239, 0.35)',
    elevation: 6,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
  },
  contentWrapper: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
  },
  content: { flex: 1, justifyContent: 'center' },
  marker: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  markerText: {
    fontSize: 15,
    fontFamily: TYPOGRAPHY.primary.bold,
  },
  label: {
    fontSize: 10,
    fontFamily: TYPOGRAPHY.primary.bold,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 2,
  },
  title: {
    fontSize: 15, 
    fontFamily: TYPOGRAPHY.primary.semiBold,
    letterSpacing: -0.3,
  },
  closeBtn: { 
    marginLeft: 10,
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  skeletonContent: {
    flex: 1,
    justifyContent: 'center',
    overflow: 'hidden', 
  },
  skeletonBar: {
    borderRadius: 4,
    overflow: 'hidden',
  }
});
