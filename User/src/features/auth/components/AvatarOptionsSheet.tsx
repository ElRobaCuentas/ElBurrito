import React, { useRef, useState } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View,
} from 'react-native';
import {
  ProfileAvatar,
  FacultyId,
  NO_FACULTY,
} from '../../../shared/config/avatars';
import type { StudentPreferencePatch } from '../services/studentProfile';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import { ProfileEditor } from './ProfileEditor';

interface AvatarOptionsSheetProps {
  visible: boolean;
  avatar: ProfileAvatar | null;
  faculty: FacultyId | null;
  taglineId: string | null;
  name?: string | null;
  dark?: boolean;
  saving: boolean;
  onSave: (changes: StudentPreferencePatch) => void | Promise<void>;
  onClose: () => void;
}

export const AvatarOptionsSheet = ({
  visible,
  avatar,
  faculty,
  taglineId,
  name,
  dark = false,
  saving,
  onSave,
  onClose,
}: AvatarOptionsSheetProps) => {
  const [draftAvatar, setDraftAvatar] = useState<ProfileAvatar | null>(avatar);
  const [draftFaculty, setDraftFaculty] = useState<FacultyId | null>(faculty);
  const [draftTaglineId, setDraftTaglineId] = useState(taglineId);
  const [facultyTouched, setFacultyTouched] = useState(false);
  const submitInFlight = useRef(false);

  const palette = dark ? darkPalette : lightPalette;

  const handleSave = async () => {
    if (saving || submitInFlight.current) return;
    submitInFlight.current = true;
    const changes: StudentPreferencePatch = {};
    if (draftAvatar && draftAvatar !== avatar) changes.avatarPreferido = draftAvatar;
    if (facultyTouched) changes.facultadPreferida = draftFaculty ?? NO_FACULTY;
    if (draftTaglineId !== taglineId) changes.apodoPreferido = draftTaglineId;
    try {
      await onSave(changes);
    } catch {
      // El contenedor conserva el borrador y muestra el error.
    } finally {
      submitInFlight.current = false;
    }
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.overlay}>
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>

        <View style={[styles.sheet, palette.sheet]}>
          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            <View style={styles.handle} />
            <Text style={[styles.title, palette.text]}>
              Personaliza tu perfil
            </Text>

            <ProfileEditor
              avatar={draftAvatar}
              faculty={draftFaculty}
              taglineId={draftTaglineId}
              onTaglineChange={setDraftTaglineId}
              name={name}
              dark={dark}
              onAvatarChange={setDraftAvatar}
              onFacultyChange={next => {
                setDraftFaculty(next);
                setFacultyTouched(true);
              }}
            />

            <View style={styles.actions}>
              <TouchableOpacity
                accessibilityRole="button"
                style={[styles.action, palette.segment]}
                onPress={onClose}
                disabled={saving}
              >
                <Text style={[styles.actionText, palette.text]}>Cancelar</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                style={[
                  styles.action,
                  styles.save,
                  saving && styles.saveDisabled,
                ]}
                onPress={handleSave}
                disabled={saving}
              >
                <Text style={styles.saveText}>
                  {saving ? 'Guardando…' : 'Guardar'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    maxHeight: '90%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingBottom: 24,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CCCCCC',
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 12,
  },
  title: {
    fontSize: 20,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    textAlign: 'center',
    marginBottom: 18,
  },
  actions: { flexDirection: 'row' },
  action: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
    marginRight: 8,
  },
  actionText: { fontSize: 13 },
  save: { backgroundColor: COLORS.primary },
  saveDisabled: { opacity: 0.7 },
  saveText: {
    fontSize: 13,
    color: '#FFFFFF',
    fontFamily: TYPOGRAPHY.primary.semiBold,
  },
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
