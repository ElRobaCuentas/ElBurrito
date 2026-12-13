import React, { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  AvatarCategory,
  ProfileAvatar,
  DEFAULT_AVATAR_CATEGORY,
  FacultyId,
  SelectableFacultyId,
  SILHOUETTES,
  getAvatarCategory,
  getAvatarsByCategory,
  getFaculty,
  getFacultyTagline,
  getFacultyTaglines,
  getPortraitCategory,
  isAvatarId,
} from '../../../shared/config/avatars';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import { getProfilePresentation } from '../services/profilePresentation';
import { AvatarPreview } from './AvatarPreview';
import { FacultyPickerSheet } from './FacultyPickerSheet';

interface ProfileEditorProps {
  avatar: ProfileAvatar | null;
  faculty: FacultyId | null;
  taglineId: string | null;
  name?: string | null;
  dark?: boolean;
  onAvatarChange: (avatar: ProfileAvatar) => void;
  onFacultyChange: (faculty: SelectableFacultyId | null) => void;
  onTaglineChange: (taglineId: string | null, avatar: ProfileAvatar | null, faculty: FacultyId | null) => void;
}

const AVATAR_CATEGORIES = [
  { id: 'masculine', label: 'Masculino' },
  { id: 'feminine', label: 'Femenino' },
] as const;

export const ProfileEditor = ({
  avatar,
  faculty,
  taglineId,
  name,
  dark = false,
  onAvatarChange,
  onFacultyChange,
  onTaglineChange,
}: ProfileEditorProps) => {
  const [categoryOverride, setCategoryOverride] = useState<AvatarCategory | null>(null);
  const [facultyVisible, setFacultyVisible] = useState(false);

  const palette = dark ? darkPalette : lightPalette;
  const category = categoryOverride ?? getAvatarCategory(avatar) ?? DEFAULT_AVATAR_CATEGORY;
  const hasPortrait = isAvatarId(avatar);
  const portraitCategory = getPortraitCategory(avatar);
  const presentation = getProfilePresentation(avatar, faculty, taglineId);
  const options = getAvatarsByCategory(category);
  const facultyOption = faculty ? getFaculty(faculty) : undefined;

  const selectCategory = (next: AvatarCategory) => {
    if (next === category) return;
    setCategoryOverride(next);
    if (!hasPortrait) onAvatarChange(SILHOUETTES[next].id);
  };

  const selectPortrait = (id: ProfileAvatar, nextCategory: AvatarCategory) => {
    const catalog = getFacultyTaglines(faculty, nextCategory);
    let nextTagline: string | null = catalog.length ? catalog[0].id : null;
    if (portraitCategory === nextCategory && catalog.length > 1) {
      const currentIndex = Math.max(0, catalog.findIndex(item => item.id === taglineId));
      nextTagline = catalog[(currentIndex + 1) % catalog.length].id;
    } else if (portraitCategory && catalog.length > 1) {
      const previousText = getFacultyTagline(faculty, portraitCategory, taglineId);
      if (catalog[0].text === previousText) {
        nextTagline = catalog.find(item => item.text !== previousText)?.id ?? null;
      }
    }
    onAvatarChange(id);
    onTaglineChange(nextTagline, id, faculty);
  };

  const selectFaculty = (next: SelectableFacultyId | null) => {
    if (next === faculty) return;
    onFacultyChange(next);
    onTaglineChange(portraitCategory ? getFacultyTaglines(next, portraitCategory)[0]?.id ?? null : null, avatar, next);
  };

  return (
    <View>
      <View style={[styles.preview, palette.preview]}>
        <AvatarPreview
          avatar={presentation.avatar}
          style={styles.previewAvatar}
          variant="portrait"
        />
        <Text style={[styles.previewName, palette.text]} numberOfLines={1}>
          {name || 'Sanmarquino'}
        </Text>
        <View
          style={[
            styles.previewBadge,
            { backgroundColor: COLORS.primary + '20' },
          ]}
        >
          <Icon name="school-outline" size={13} color={COLORS.primary} />
          <Text style={styles.previewBadgeText} numberOfLines={1}>
            {presentation.badge.toUpperCase()}
          </Text>
        </View>
        {presentation.subtitle && (
          <Text
            style={[styles.previewSubtitle, palette.subText]}
            numberOfLines={2}
          >
            {presentation.subtitle}
          </Text>
        )}
      </View>

      {hasPortrait && (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Quitar avatar"
          style={styles.clearAvatar}
          onPress={() => {
            onAvatarChange(SILHOUETTES[category].id);
            onTaglineChange(null, SILHOUETTES[category].id, faculty);
          }}
        >
          <Icon name="close" size={16} color={COLORS.primary} />
          <Text style={styles.clearOptionText}>Quitar avatar</Text>
        </TouchableOpacity>
      )}

      <Text style={[styles.sectionLabel, palette.text]}>Estilo de avatar</Text>
      <View style={styles.segmentRow}>
        {AVATAR_CATEGORIES.map(item => (
          <TouchableOpacity
            key={item.id}
            accessibilityRole="button"
            accessibilityState={{ selected: category === item.id }}
            style={[
              styles.segment,
              palette.segment,
              category === item.id && styles.segmentSelected,
            ]}
            onPress={() => selectCategory(item.id)}
          >
            <Text
              style={[
                styles.segmentText,
                palette.text,
                category === item.id && styles.segmentTextSelected,
              ]}
            >
              {item.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={[styles.sectionLabel, palette.text]}>Avatar</Text>
      <View style={styles.grid}>
        {options.map(item => (
          <TouchableOpacity
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: avatar === item.id }}
            style={styles.gridItem}
            onPress={() => selectPortrait(item.id, item.category)}
          >
            <AvatarPreview avatar={item.id} style={styles.gridPreview} />
            {avatar === item.id && (
              <>
                <View style={styles.gridRing} pointerEvents="none" />
                <View style={styles.gridCheck}>
                  <Icon name="check" size={14} color="#FFF" />
                </View>
              </>
            )}
          </TouchableOpacity>
        ))}
      </View>
      {portraitCategory && getFacultyTaglines(faculty, portraitCategory).length > 1 && (
        <Text style={[styles.previewSubtitle, styles.taglineHint, palette.subText]}>
          Toca un avatar para cambiar tu apodo
        </Text>
      )}

      <View style={[styles.facultyRow, palette.segment]}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Elegir facultad"
          style={styles.facultyMain}
          onPress={() => setFacultyVisible(true)}
        >
          <Icon name="school-outline" size={18} color={COLORS.primary} />
          <View style={styles.facultyTextWrapper}>
            <Text style={[styles.facultyTitle, palette.text]} numberOfLines={2}>
              {facultyOption?.label ?? 'Elige tu facultad'}
            </Text>
          </View>
          <Icon
            name="chevron-right"
            size={18}
            color={dark ? '#A0A0A0' : '#666666'}
          />
        </TouchableOpacity>
        {faculty && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Quitar facultad"
            style={styles.clearFaculty}
            onPress={() => selectFaculty(null)}
          >
            <Icon name="close-circle" size={16} color={COLORS.primary} />
            <Text style={styles.clearOptionText}>Quitar</Text>
          </TouchableOpacity>
        )}
      </View>

      <Text style={[styles.facultyHint, palette.subText]}>
        Si eliges tu facultad, se destacará en el mapa de Ciudad Universitaria. Es opcional.
      </Text>

      <FacultyPickerSheet
        visible={facultyVisible}
        selected={faculty}
        onSelect={selectFaculty}
        onClose={() => setFacultyVisible(false)}
        dark={dark}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  preview: {
    alignItems: 'center',
    borderRadius: 20,
    paddingVertical: 18,
    paddingHorizontal: 16,
    marginBottom: 18,
  },
  previewAvatar: { width: 96, height: 96, borderRadius: 48, marginBottom: 10 },
  previewName: {
    fontSize: 18,
    fontFamily: TYPOGRAPHY.primary.bold,
    textAlign: 'center',
  },
  previewBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 20,
    marginTop: 6,
    maxWidth: '100%',
  },
  previewBadgeText: {
    color: COLORS.primary,
    fontSize: 11,
    fontFamily: TYPOGRAPHY.primary.bold,
    letterSpacing: 0.5,
    marginLeft: 5,
  },
  previewSubtitle: {
    fontSize: 11,
    fontFamily: TYPOGRAPHY.primary.regular,
    textAlign: 'center',
    marginTop: 4,
  },
  taglineHint: { marginBottom: 12 },
  sectionLabel: {
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    marginBottom: 10,
  },
  segmentRow: { flexDirection: 'row', marginBottom: 18 },
  segment: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 12,
    alignItems: 'center',
    marginRight: 8,
  },
  segmentSelected: {
    backgroundColor: COLORS.primary + '20',
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  segmentText: { fontSize: 14 },
  segmentTextSelected: {
    color: COLORS.primary,
    fontFamily: TYPOGRAPHY.primary.semiBold,
  },
  clearAvatar: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    paddingVertical: 6,
    paddingHorizontal: 8,
    marginTop: -12,
    marginBottom: 10,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    rowGap: 12,
    marginBottom: 16,
  },
  gridItem: { width: '30%', aspectRatio: 1, borderRadius: 999 },
  gridRing: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 999,
    borderWidth: 2.5,
    borderColor: COLORS.primary,
  },
  gridPreview: { width: '100%', height: '100%', borderRadius: 999 },
  gridCheck: {
    position: 'absolute',
    top: '10%',
    right: '10%',
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  facultyRow: { borderRadius: 12, marginBottom: 8, padding: 6 },
  facultyHint: {
    fontSize: 11,
    lineHeight: 15,
    fontFamily: TYPOGRAPHY.primary.regular,
    marginBottom: 14,
  },
  facultyMain: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 8,
  },
  facultyTextWrapper: { flex: 1, marginLeft: 10 },
  facultyTitle: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.semiBold },
  clearFaculty: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  clearOptionText: {
    color: COLORS.primary,
    fontSize: 12,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    marginLeft: 4,
  },
});

const lightPalette = StyleSheet.create({
  text: { color: '#1A1A1A' },
  subText: { color: '#666666' },
  segment: { backgroundColor: '#F4F4F4' },
  preview: { backgroundColor: '#F7FAFC' },
});

const darkPalette = StyleSheet.create({
  text: { color: '#FFFFFF' },
  subText: { color: '#A0A0A0' },
  segment: { backgroundColor: '#2A2A2A' },
  preview: { backgroundColor: '#242424' },
});
