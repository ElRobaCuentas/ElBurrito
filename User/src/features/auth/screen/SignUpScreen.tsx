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
  Image,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import Animated from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { statusCodes } from '@react-native-google-signin/google-signin';

import { RootStackParams }                from '../../../app/navigations/StackNavigator';
import { firebaseAuth }                   from '../../../shared/config/firebase';
import { completeStudentProfile } from '../services/studentProfile';
import { enterStudentSession, signInStudentWithGoogle } from '../services/studentSession';
import { COLORS }                         from '../../../shared/theme/colors';
import { TYPOGRAPHY }                     from '../../../shared/theme/typography';

type NavProp = StackNavigationProp<RootStackParams, 'SignUpScreen'>;

export const SignUpScreen = () => {
  const navigation = useNavigation<NavProp>();
  const insets     = useSafeAreaInsets();
  const authInFlight = useRef(false);
  const pendingRegistration = useRef<{ uid: string; email: string } | null>(null);

  const [username,   setUsername]   = useState('');
  const [email,      setEmail]      = useState('');
  const [password,        setPassword]        = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass,        setShowPass]        = useState(false);
  const [showConfirmPass, setShowConfirmPass] = useState(false);
  const [loading,    setLoading]    = useState(false);
  const [googleLoad, setGoogleLoad] = useState(false);

  // ─── REGISTRO EMAIL / PASSWORD ────────────────────────────────────────────
  const handleRegister = async () => {
    if (authInFlight.current) return;
    if (username.trim().length < 3)  { Alert.alert('Nombre muy corto', 'Mínimo 3 caracteres.'); return; }
    if (!email.trim())               { Alert.alert('Campo vacío', 'Ingresa tu correo.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { Alert.alert('Correo inválido', 'Ingresa un correo con formato válido.'); return; }
    if (password.length < 6)         { Alert.alert('Contraseña débil', 'Mínimo 6 caracteres.'); return; }
    if (password !== confirmPassword){ Alert.alert('Contraseñas no coinciden', 'Repite tu contraseña.'); return; }

    authInFlight.current = true;
    setLoading(true);
    try {
      const address = email.trim();
      const pending = pendingRegistration.current;
      const { user } = pending?.email === address
        ? await firebaseAuth.signInWithEmailAndPassword(address, password)
        : await firebaseAuth.createUserWithEmailAndPassword(address, password);
      if (pending?.email === address && pending.uid !== user.uid) {
        throw new Error('La cuenta del registro cambió.');
      }
      pendingRegistration.current = { uid: user.uid, email: address };
      const profile = await completeStudentProfile(user.uid, username);
      enterStudentSession(profile, 'email');
      pendingRegistration.current = null;

    } catch (error: any) {
      // FIX red: sin internet da mensaje claro
      if (error.code === 'auth/network-request-failed') {
        Alert.alert('Sin conexión', 'Verifica tu conexión a internet e inténtalo de nuevo.');
      } else {
        Alert.alert('Error al registrarse', mapFirebaseError(error.code));
      }
    } finally {
      authInFlight.current = false;
      setLoading(false);
    }
  };

  // ─── REGISTRO CON GOOGLE ──────────────────────────────────────────────────
  const handleGoogleRegister = async () => {
    if (authInFlight.current) return; // FIX D: evita doble tap
    authInFlight.current = true;
    setGoogleLoad(true);
    try {
      const result = await signInStudentWithGoogle();
      if (result.status === 'existing') {
        enterStudentSession(result.profile, 'google');
      } else if (result.status === 'confirm-name') {
        navigation.navigate('AvatarPickerScreen', {
          uid: result.uid,
          displayName: result.displayName || 'Sanmarquino',
          method: 'google',
        });
      }

    } catch (error: any) {
      // FIX D: todos los códigos de error de Google
      if (error.code === statusCodes.SIGN_IN_CANCELLED) {
        // Usuario canceló — silencioso
      } else if (error.code === statusCodes.IN_PROGRESS) {
        // Doble tap — ignorado
      } else if (error.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        Alert.alert('Google Play no disponible', 'Actualiza o instala Google Play Services.');
      } else if (error.code === 'auth/network-request-failed') {
        Alert.alert('Sin conexión', 'Verifica tu conexión a internet e inténtalo de nuevo.');
      } else {
        Alert.alert('Error con Google', 'No se pudo completar el registro.');
      }
    } finally {
      authInFlight.current = false;
      setGoogleLoad(false);
    }
  };

  // ─── RENDER ──────────────────────────────────────────────────────────────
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
          <Animated.View>
            <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
              <Icon name="chevron-left" size={28} color="#1A1A1A" />
            </TouchableOpacity>
          </Animated.View>

          <Animated.View style={styles.titleWrapper}>
            <Text style={styles.title}>¡Hola!{'\n'}Regístrate para{'\n'}empezar</Text>
          </Animated.View>

          <Animated.View style={styles.form}>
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
            <View style={styles.inputWrapper}>
              <TextInput
                style={styles.input}
                placeholder="Correo electrónico"
                placeholderTextColor="#AAAAAA"
                keyboardType="email-address"
                autoCapitalize="none"
                value={email}
                onChangeText={setEmail}
              />
            </View>
            <View style={styles.inputWrapper}>
              <TextInput
                style={[styles.input, { paddingRight: 50 }]}
                placeholder="Contraseña"
                placeholderTextColor="#AAAAAA"
                secureTextEntry={!showPass}
                autoCapitalize="none"
                value={password}
                onChangeText={setPassword}
              />
              <TouchableOpacity style={styles.eyeBtn} onPress={() => setShowPass(p => !p)}>
                <Icon name={showPass ? 'eye-off-outline' : 'eye-outline'} size={22} color="#999" />
              </TouchableOpacity>
            </View>
            <View style={styles.inputWrapper}>
              <TextInput
                style={[styles.input, { paddingRight: 50 }]}
                placeholder="Confirmar contraseña"
                placeholderTextColor="#AAAAAA"
                secureTextEntry={!showConfirmPass}
                autoCapitalize="none"
                value={confirmPassword}
                onChangeText={setConfirmPassword}
              />
              <TouchableOpacity style={styles.eyeBtn} onPress={() => setShowConfirmPass(p => !p)}>
                <Icon name={showConfirmPass ? 'eye-off-outline' : 'eye-outline'} size={22} color="#999" />
              </TouchableOpacity>
            </View>
          </Animated.View>

          <Animated.View style={styles.actionsWrapper}>
            <TouchableOpacity
              style={[styles.btnRegister, loading && styles.btnDisabled]}
              activeOpacity={0.85}
              onPress={handleRegister}
              disabled={loading || googleLoad}
            >
              {loading
                ? <ActivityIndicator color="#FFF" />
                : <Text style={styles.btnRegisterText}>Registrarse</Text>
              }
            </TouchableOpacity>

            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>O regístrate con</Text>
              <View style={styles.dividerLine} />
            </View>

            <TouchableOpacity
              style={[styles.googleBtn, googleLoad && styles.btnDisabled]}
              activeOpacity={0.8}
              onPress={handleGoogleRegister}
              disabled={loading || googleLoad}
            >
              <Image
                source={require('../../../assets/google_logo.png')}
                style={{ width: 24, height: 24 }}
                resizeMode="contain"
              />
            </TouchableOpacity>
          </Animated.View>

          <View style={styles.footerRow}>
            <Text style={styles.footerText}>¿Ya tienes cuenta? </Text>
            <TouchableOpacity onPress={() => navigation.replace('SignInScreen')}>
              <Text style={styles.footerLink}>Inicia sesión</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
};

// ─── Mapeo de errores ─────────────────────────────────────────────────────────
const mapFirebaseError = (code: string): string => {
  switch (code) {
    case 'auth/email-already-in-use': return 'Ya existe una cuenta con ese correo. Inicia sesión para continuar.';
    case 'auth/invalid-email':        return 'El formato del correo no es válido.';
    case 'auth/weak-password':        return 'La contraseña es muy débil. Mínimo 6 caracteres.';
    default:                          return 'Ocurrió un error. Inténtalo de nuevo.';
  }
};

// ─── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: '#FFF' },
  scroll: { flexGrow: 1, paddingHorizontal: 24 },

  backBtn: { width: 40, height: 40, justifyContent: 'center' },

  titleWrapper: { marginTop: 16, marginBottom: 28 },
  title: {
    fontSize: 32,
    fontFamily: TYPOGRAPHY.primary.bold,
    color: '#1A1A1A',
    lineHeight: 40,
  },

  form:         { gap: 14 },
  inputWrapper: { backgroundColor: '#F4F4F4', borderRadius: 14 },
  input: {
    paddingVertical: 16,
    paddingHorizontal: 18,
    fontSize: 15,
    fontFamily: TYPOGRAPHY.primary.regular,
    color: '#1A1A1A',
  },
  eyeBtn: {
    position: 'absolute',
    right: 14,
    top: 0,
    bottom: 0,
    justifyContent: 'center',
    padding: 6,
  },

  actionsWrapper: { marginTop: 24, gap: 14 },
  btnRegister: {
    backgroundColor: '#00AEEF',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    elevation: 3,
  },
  btnDisabled:     { opacity: 0.6 },
  btnRegisterText: { color: '#FFF', fontSize: 16, fontFamily: TYPOGRAPHY.primary.semiBold },

  dividerRow:  { flexDirection: 'row', alignItems: 'center' },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#E5E5E5' },
  dividerText: {
    marginHorizontal: 12,
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.regular,
    color: '#999',
  },

  googleBtn: {
    alignSelf: 'center',
    width: 58,
    height: 58,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: '#E5E5E5',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#FFF',
    elevation: 2,
  },

  footerRow:  { flexDirection: 'row', justifyContent: 'center', marginTop: 28 },
  footerText: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.regular, color: '#888' },
  footerLink: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.semiBold, color: COLORS.primary },
});
