import React, { useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useNavigation, usePreventRemove, useRoute, RouteProp } from '@react-navigation/native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { RootStackParams }        from '../../../app/navigations/StackNavigator';
import { completeStudentProfile } from '../services/studentProfile';
import { cancelStudentProfileConfirmation, enterStudentSession } from '../services/studentSession';
import { COLORS }                 from '../../../shared/theme/colors';
import { TYPOGRAPHY }             from '../../../shared/theme/typography';

type RoutePropType = RouteProp<RootStackParams, 'AvatarPickerScreen'>;

export const AvatarPickerScreen = () => {
  const route      = useRoute<RoutePropType>();
  const navigation = useNavigation();
  const insets     = useSafeAreaInsets();

  const { uid, displayName, method } = route.params;

  // ── Estado ────────────────────────────────────────────────────────────────
  // Pre-rellenado con el nombre de Auth si está disponible.
  const [username,   setUsername]   = useState(displayName ?? '');
  const [loading,    setLoading]    = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const operationInFlight = useRef(false);

  usePreventRemove(true, async ({ data }) => {
    if (operationInFlight.current) return;
    operationInFlight.current = true;
    setCancelling(true);
    try {
      await cancelStudentProfileConfirmation(uid, method);
    } catch {
      Alert.alert('No se pudo cancelar', 'No se pudo cerrar la sesión. Inténtalo de nuevo.');
      return;
    } finally {
      operationInFlight.current = false;
      setCancelling(false);
    }
    navigation.dispatch(data.action);
  });

  // ── Confirmar ─────────────────────────────────────────────────────────────
  const handleConfirm = async () => {
    if (operationInFlight.current) return;
    if (username.trim().length < 3) {
      Alert.alert('Nombre muy corto', 'Mínimo 3 caracteres.');
      return;
    }
    operationInFlight.current = true;
    setLoading(true);
    try {
      const profile = await completeStudentProfile(uid, username);
      enterStudentSession(profile, method);
    } catch {
      Alert.alert('Error', 'No se pudo guardar tu perfil. Inténtalo de nuevo.');
    } finally {
      operationInFlight.current = false;
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scroll,
            { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 40 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* TÍTULO */}
          <Animated.View
            entering={FadeInUp.delay(100).springify().damping(25)}
            style={styles.titleWrapper}
          >
            <Text style={styles.step}>ÚLTIMO PASO</Text>
          <Text style={styles.title}>Confirma{'\n'}tu nombre</Text>
          </Animated.View>

          {/* CAMPO DE NOMBRE */}
          <Animated.View
            entering={FadeInDown.delay(150).springify().damping(25)}
            style={styles.form}
          >
            <Text style={styles.fieldLabel}>¿CÓMO QUIERES QUE TE LLAMEMOS?</Text>
            <View style={styles.inputWrapper}>
              <TextInput
                style={styles.input}
                placeholder="Nombre de usuario"
                placeholderTextColor="#AAAAAA"
                autoCapitalize="words"
                value={username}
                onChangeText={setUsername}
                maxLength={20}
              />
            </View>
            <Text style={styles.fieldHint}>
              Puedes cambiarlo o dejarlo como está. Máx. 20 caracteres.
            </Text>
          </Animated.View>

          {/* BOTÓN */}
          <Animated.View
            entering={FadeInDown.delay(350).springify().damping(25)}
            style={styles.actionsWrapper}
          >
            <TouchableOpacity
              style={[styles.btnConfirm, (loading || cancelling) && styles.btnDisabled]}
              activeOpacity={0.85}
              onPress={handleConfirm}
              disabled={loading || cancelling}
            >
              {loading
                ? <ActivityIndicator color="#FFF" />
                : <Text style={styles.btnConfirmText}>¡Listo, vamos!</Text>
              }
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.btnCancel}
              onPress={() => navigation.goBack()}
              disabled={loading || cancelling}
            >
              <Text style={styles.btnCancelText}>Cancelar</Text>
            </TouchableOpacity>
          </Animated.View>

        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: '#FFF' },
  scroll: { flexGrow: 1, paddingHorizontal: 24 },

  titleWrapper: { marginTop: 16, marginBottom: 28 },
  step: {
    fontSize: 11,
    fontFamily: TYPOGRAPHY.primary.bold,
    color: COLORS.primary,
    letterSpacing: 2,
    marginBottom: 8,
  },
  title: {
    fontSize: 32,
    fontFamily: TYPOGRAPHY.primary.bold,
    color: '#1A1A1A',
    lineHeight: 40,
  },

  form:         { marginBottom: 28 },
  fieldLabel: {
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.bold,
    color: '#1A1A1A',
    letterSpacing: 1.2,
    marginBottom: 10,
  },
  inputWrapper: { backgroundColor: '#F4F4F4', borderRadius: 14, marginBottom: 8 },
  input: {
    paddingVertical: 16,
    paddingHorizontal: 18,
    fontSize: 15,
    fontFamily: TYPOGRAPHY.primary.regular,
    color: '#1A1A1A',
  },
  fieldHint: {
    fontSize: 12,
    fontFamily: TYPOGRAPHY.primary.regular,
    color: '#AAAAAA',
  },

  actionsWrapper: { marginTop: 16 },
  btnConfirm: {
    backgroundColor: COLORS.primary,
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    elevation: 3,
  },
  btnDisabled:    { opacity: 0.6 },
  btnConfirmText: { color: '#FFF', fontSize: 16, fontFamily: TYPOGRAPHY.primary.semiBold },
  btnCancel: { alignItems: 'center', paddingVertical: 16 },
  btnCancelText: { color: COLORS.primary, fontSize: 16, fontFamily: TYPOGRAPHY.primary.semiBold },
});
