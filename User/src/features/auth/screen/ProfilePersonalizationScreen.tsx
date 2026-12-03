import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, BackHandler, ScrollView, StyleSheet,
  Text, TouchableOpacity, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {
  ProfileAvatar, FacultyId, NO_FACULTY,
} from '../../../shared/config/avatars';
import type { StudentPreferencePatch } from '../services/studentProfile';
import { useUserStore } from '../../../store/userStore';
import { useThemeStore } from '../../../store/themeStore';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import { ProfileEditor } from '../components/ProfileEditor';

export const ProfilePersonalizationScreen = () => {
  const insets = useSafeAreaInsets();
  const username = useUserStore(state => state.username);
  const avatar = useUserStore(state => state.avatar);
  const faculty = useUserStore(state => state.faculty);
  const taglineId = useUserStore(state => state.taglineId) ?? null;
  const savePreferences = useUserStore(state => state.savePreferences);
  const omitPersonalization = useUserStore(state => state.omitPersonalization);
  const isSavingPreferences = useUserStore(state => state.isSavingPreferences);
  const isDarkMode = useThemeStore((state: any) => state.isDarkMode);

  const [draftAvatar, setDraftAvatar] = useState<ProfileAvatar | null>(avatar);
  const [draftFaculty, setDraftFaculty] = useState<FacultyId | null>(faculty);
  const [avatarTouched, setAvatarTouched] = useState(false);
  const [facultyTouched, setFacultyTouched] = useState(false);
  const [taglineEdit, setTaglineEdit] = useState<{ id: string | null } | null>(null);
  const draftTaglineId = taglineEdit ? taglineEdit.id : taglineId;
  const operationInFlight = useRef(false);

  useEffect(() => {
    if (!avatarTouched) setDraftAvatar(avatar);
  }, [avatar, avatarTouched]);

  useEffect(() => {
    if (!facultyTouched) setDraftFaculty(faculty);
  }, [faculty, facultyTouched]);

  const handleSave = async () => {
    if (operationInFlight.current || isSavingPreferences) return;
    operationInFlight.current = true;
    const changes: StudentPreferencePatch = { personalizacionResuelta: true };
    if (avatarTouched && draftAvatar && draftAvatar !== avatar) changes.avatarPreferido = draftAvatar;
    if (facultyTouched) changes.facultadPreferida = draftFaculty ?? NO_FACULTY;
    if (taglineEdit && draftTaglineId !== taglineId) changes.apodoPreferido = draftTaglineId;
    try {
      await savePreferences(changes);
    } catch {
      Alert.alert('No se pudieron guardar los cambios', 'Comprueba tu conexión e inténtalo de nuevo.');
    } finally {
      operationInFlight.current = false;
    }
  };

  const handleOmit = useCallback(() => {
    if (operationInFlight.current || isSavingPreferences) return;
    operationInFlight.current = true;
    omitPersonalization()
      .catch(() => {
        Alert.alert('No se pudo omitir', 'Podrás personalizar tu perfil más tarde.');
      })
      .finally(() => {
        operationInFlight.current = false;
      });
  }, [isSavingPreferences, omitPersonalization]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      handleOmit();
      return true;
    });
    return () => subscription.remove();
  }, [handleOmit]);

  const palette = isDarkMode ? darkPalette : lightPalette;

  return (
    <View style={[styles.root, palette.root]}>
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 28 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.step}>TU PERFIL</Text>
        <Text style={[styles.title, palette.text]}>Personaliza{'\n'}tu experiencia</Text>
        <Text style={[styles.subtitle, palette.subText]}>
          Elige un avatar y tu facultad. Ambos son opcionales y puedes cambiarlos cuando quieras.
        </Text>

        <ProfileEditor
          avatar={draftAvatar}
          faculty={draftFaculty}
          taglineId={draftTaglineId}
          onTaglineChange={id => setTaglineEdit({ id })}
          name={username}
          dark={isDarkMode}
          onAvatarChange={next => {
            setDraftAvatar(next);
            setAvatarTouched(true);
          }}
          onFacultyChange={next => {
            setDraftFaculty(next);
            setFacultyTouched(true);
          }}
        />

        <TouchableOpacity
          accessibilityRole="button"
          style={[styles.primary, isSavingPreferences && styles.disabled]}
          onPress={handleSave}
          disabled={isSavingPreferences}
        >
          {isSavingPreferences ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.primaryText}>Guardar y continuar</Text>
          )}
        </TouchableOpacity>

        <TouchableOpacity
          accessibilityRole="button"
          style={styles.secondary}
          onPress={handleOmit}
          disabled={isSavingPreferences}
        >
          <Icon name="skip-next-outline" size={18} color={COLORS.primary} />
          <Text style={styles.secondaryText}>Omitir por ahora</Text>
        </TouchableOpacity>
      </ScrollView>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 24 },
  step: {
    fontSize: 11,
    fontFamily: TYPOGRAPHY.primary.bold,
    color: COLORS.primary,
    letterSpacing: 2,
    marginBottom: 8,
  },
  title: { fontSize: 30, fontFamily: TYPOGRAPHY.primary.bold, lineHeight: 38 },
  subtitle: {
    fontSize: 14,
    fontFamily: TYPOGRAPHY.primary.regular,
    lineHeight: 20,
    marginTop: 8,
    marginBottom: 20,
  },
  primary: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    elevation: 3,
  },
  disabled: { opacity: 0.6 },
  primaryText: { color: '#FFFFFF', fontSize: 16, fontFamily: TYPOGRAPHY.primary.semiBold },
  secondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    marginTop: 4,
  },
  secondaryText: {
    color: COLORS.primary,
    fontSize: 15,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    marginLeft: 6,
  },
});

const lightPalette = StyleSheet.create({
  root: { backgroundColor: '#FFFFFF' },
  text: { color: '#1A1A1A' },
  subText: { color: '#666666' },
});

const darkPalette = StyleSheet.create({
  root: { backgroundColor: '#121212' },
  text: { color: '#FFFFFF' },
  subText: { color: '#A0A0A0' },
});
