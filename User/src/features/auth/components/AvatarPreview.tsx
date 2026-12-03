import React from 'react';
import { Image, ImageSourcePropType, StyleProp, StyleSheet, View, ViewStyle } from 'react-native';
import { ProfileAvatar, SILHOUETTES, getAvatar, isAvatarId } from '../../../shared/config/avatars';
import { COLORS } from '../../../shared/theme/colors';

interface AvatarPreviewProps {
  avatar: ProfileAvatar | null;
  style?: StyleProp<ViewStyle>;
  variant?: 'face' | 'portrait';
}

const resolveAspect = (source: ImageSourcePropType): number => {
  try {
    const meta = Image.resolveAssetSource?.(source as number);
    if (meta && meta.width > 0 && meta.height > 0) return meta.width / meta.height;
  } catch {}
  return 0.5;
};

export const AvatarPreview = ({ avatar, style, variant = 'face' }: AvatarPreviewProps) => {
  const source = isAvatarId(avatar)
    ? getAvatar(avatar).image
    : avatar === SILHOUETTES.feminine.id
      ? SILHOUETTES.feminine.image
      : SILHOUETTES.masculine.image;
  const tall = resolveAspect(source) < 0.85;
  const imageStyle =
    variant === 'portrait' ? styles.imageFill : tall ? styles.imageFace : styles.imageFill;

  return (
    <View style={[styles.container, style]}>
      <Image source={source} style={imageStyle} resizeMode="cover" />
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    width: 72,
    height: 72,
    borderRadius: 36,
    overflow: 'hidden',
    alignItems: 'center',
    backgroundColor: COLORS.primary + '20',
  },
  imageFace: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '200%',
  },
  imageFill: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    height: '100%',
  },
});
