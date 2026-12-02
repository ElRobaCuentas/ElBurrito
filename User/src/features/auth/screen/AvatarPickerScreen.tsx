import React, { useState } from 'react';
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
import { useRoute, RouteProp } from '@react-navigation/native';
import Animated, { FadeInDown, FadeInUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import database from '@react-native-firebase/database';

import { RootStackParams }        from '../../../app/navigations/StackNavigator';
import { firebaseDatabase }       from '../../../shared/config/firebase';
import { useUserStore }           from '../../../store/userStore';
import { COLORS }                 from '../../../shared/theme/colors';
import { TYPOGRAPHY }             from '../../../shared/theme/typography';
import { SILHOUETTE_AVATAR }      from '../../../shared/config/avatars';

type RoutePropType = RouteProp<RootStackParams, 'AvatarPickerScreen'>;

export const AvatarPickerScreen = () => {
  const route      = useRoute<RoutePropType>();
  const insets     = useSafeAreaInsets();
  const { login }  = useUserStore();

  const { uid, displayName, email } = route.params;

  // ── Estado ────────────────────────────────────────────────────────────────
  // Pre-rellenado con el nombre de Google, el usuario puede cambiarlo
  const [username,   setUsername]   = useState(displayName ?? '');
  const [loading,    setLoading]    = useState(false);

  // ── Confirmar ─────────────────────────────────────────────────────────────
  const handleConfirm = async () => {
    if (username.trim().length < 3) {
      Alert.alert('Nombre muy corto', 'Mínimo 3 caracteres.');
      return;
    }
    setLoading(true);
    try {
      await firebaseDatabase.ref(`/usuarios/${uid}`).set({
        nombre:         username.trim(),
        avatar:         SILHOUETTE_AVATAR,
        email:          email,
        rol:            'estudiante',
        ultimaConexion: database.ServerValue.TIMESTAMP,
      });

      login(uid, username.trim(), SILHOUETTE_AVATAR, email, 'estudiante', null);
    } catch {
      Alert.alert('Error', 'No se pudo guardar tu perfil. Inténtalo de nuevo.');
    } finally {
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
            <Text style={styles.title}>Personaliza{'\n'}tu perfil</Text>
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
              style={[styles.btnConfirm, loading && styles.btnDisabled]}
              activeOpacity={0.85}
              onPress={handleConfirm}
              disabled={loading}
            >
              {loading
                ? <ActivityIndicator color="#FFF" />
                : <Text style={styles.btnConfirmText}>¡Listo, vamos!</Text>
              }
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
});
