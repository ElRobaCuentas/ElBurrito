import React, { useState } from 'react';
import {
  Modal, ScrollView, StyleSheet, Text, TouchableOpacity,
  TouchableWithoutFeedback, View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  AvatarGender, AvatarId, FacultyId,
  getAvatarGender, getAvatarsByGender, getFaculty,
} from '../../../shared/config/avatars';
import type { StudentPreferencePatch } from '../services/studentProfile';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import { AvatarPreview } from './AvatarPreview';
import { FacultyPickerSheet } from './FacultyPickerSheet';

interface AvatarOptionsSheetProps {
  visible: boolean;
  avatar: AvatarId | null;
  faculty: FacultyId | null;
  dark?: boolean;
  saving: boolean;
  onSave: (changes: StudentPreferencePatch) => void;
  onClose: () => void;
}

const GENDERS: AvatarGender[] = ['hombre', 'mujer'];

export const AvatarOptionsSheet = ({
  visible, avatar, faculty, dark = false, saving, onSave, onClose,
}: AvatarOptionsSheetProps) => {
  const [gender, setGender] = useState<AvatarGender>(getAvatarGender(avatar) ?? 'hombre');
  const [selectedAvatar, setSelectedAvatar] = useState<AvatarId | null>(avatar);
  const [selectedFaculty, setSelectedFaculty] = useState<FacultyId | null>(faculty);
  const [facultyVisible, setFacultyVisible] = useState(false);

  const [avatarTouched, setAvatarTouched] = useState(false);
  const [facultyTouched, setFacultyTouched] = useState(false);

  const palette = dark ? darkPalette : lightPalette;
  const iconColor = dark ? '#A0A0A0' : '#666666';
  const options = getAvatarsByGender(gender);

  const handleSave = () => {
    onSave({
      avatarPreferido: avatarTouched ? selectedAvatar ?? undefined : undefined,
      facultadPreferida: facultyTouched ? selectedFaculty ?? undefined : undefined,
    });
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>

        <View style={[styles.sheet, palette.sheet]}>
          <ScrollView showsVerticalScrollIndicator={false}>
            <View style={styles.handle} />
            <Text style={[styles.title, palette.text]}>Personaliza tu avatar</Text>

            <Text style={[styles.sectionLabel, palette.text]}>Género</Text>
            <View style={styles.segmentRow}>
              {GENDERS.map(item => (
                <TouchableOpacity
                  key={item}
                  style={[styles.segment, palette.segment, gender === item && styles.segmentSelected]}
                  onPress={() => setGender(item)}
                >
                  <Text style={[styles.segmentText, palette.text, gender === item && styles.segmentTextSelected]}>
                    {item === 'hombre' ? 'Hombre' : 'Mujer'}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Text style={[styles.sectionLabel, palette.text]}>Avatar</Text>
            <View style={styles.grid}>
              {options.map(item => (
                <TouchableOpacity
                  key={item.id}
                  accessibilityLabel={item.label}
                  style={styles.gridItem}
                  onPress={() => {
                    setSelectedAvatar(item.id);
                    setAvatarTouched(true);
                  }}
                >
                  <AvatarPreview avatar={item.id} style={styles.gridPreview} />
                  {selectedAvatar === item.id && (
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

            <TouchableOpacity style={[styles.facultyButton, palette.segment]} onPress={() => setFacultyVisible(true)}>
              <Icon name="school-outline" size={18} color={COLORS.primary} />
              <View style={styles.facultyButtonText}>
                <Text style={[styles.facultyButtonTitle, palette.text]} numberOfLines={2}>
                  {selectedFaculty
                    ? getFaculty(selectedFaculty)?.label ?? 'Facultad elegida'
                    : 'Elige tu facultad'}
                </Text>
              </View>
              <Icon name="chevron-right" size={18} color={iconColor} />
            </TouchableOpacity>

            <View style={styles.actions}>
              <TouchableOpacity style={[styles.action, palette.segment]} onPress={onClose}>
                <Text style={[styles.actionText, palette.text]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.action, styles.save]} onPress={handleSave} disabled={saving}>
                <Text style={styles.saveText}>{saving ? 'Guardando…' : 'Guardar'}</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>

          <FacultyPickerSheet
            visible={facultyVisible}
            selected={selectedFaculty}
            onSelect={id => {
              setSelectedFaculty(id);
              setFacultyTouched(true);
            }}
            onClose={() => setFacultyVisible(false)}
            dark={dark}
          />
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingBottom: 24 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#CCCCCC', alignSelf: 'center', marginTop: 10, marginBottom: 12 },
  title: { fontSize: 20, fontFamily: TYPOGRAPHY.primary.semiBold, textAlign: 'center', marginBottom: 18 },
  sectionLabel: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.semiBold, marginBottom: 10 },
  segmentRow: { flexDirection: 'row', marginBottom: 18 },
  segment: { flex: 1, paddingVertical: 11, borderRadius: 12, alignItems: 'center', marginRight: 8 },
  segmentSelected: { backgroundColor: COLORS.primary + '20', borderWidth: 1, borderColor: COLORS.primary },
  segmentText: { fontSize: 14 },
  segmentTextSelected: { color: COLORS.primary, fontFamily: TYPOGRAPHY.primary.semiBold },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 12, marginBottom: 16 },
  gridItem: { width: '30%', aspectRatio: 1, borderRadius: 999 },
  gridRing: {
    position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
    borderRadius: 999, borderWidth: 2.5, borderColor: COLORS.primary,
  },
  gridPreview: { width: '100%', height: '100%', borderRadius: 999 },
  gridCheck: {
    position: 'absolute', top: '10%', right: '10%', width: 24, height: 24, borderRadius: 12,
    backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center',
  },
  facultyButton: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 12, marginBottom: 16 },
  facultyButtonText: { flex: 1, marginLeft: 10 },
  facultyButtonTitle: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.semiBold },
  actions: { flexDirection: 'row' },
  action: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginRight: 8 },
  actionText: { fontSize: 13 },
  save: { backgroundColor: COLORS.primary },
  saveText: { fontSize: 13, color: '#FFFFFF', fontFamily: TYPOGRAPHY.primary.semiBold },
});

const lightPalette = StyleSheet.create({
  sheet: { backgroundColor: '#FFFFFF' },
  text: { color: '#1A1A1A' },
  segment: { backgroundColor: '#F4F4F4' },
});

const darkPalette = StyleSheet.create({
  sheet: { backgroundColor: '#1E1E1E' },
  text: { color: '#FFFFFF' },
  segment: { backgroundColor: '#2A2A2A' },
});
