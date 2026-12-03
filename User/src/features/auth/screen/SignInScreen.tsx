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
  Image,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { StackNavigationProp } from '@react-navigation/stack';
import Animated from 'react-native-reanimated';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { statusCodes } from '@react-native-google-signin/google-signin';

import { RootStackParams }                from '../../../app/navigations/StackNavigator';
import { firebaseAuth }                   from '../../../shared/config/firebase';
import { enterStudentSession, resolveStudentSignIn, signInStudentWithGoogle } from '../services/studentSession';
import { COLORS }                         from '../../../shared/theme/colors';
import { TYPOGRAPHY }                     from '../../../shared/theme/typography';


type NavProp = StackNavigationProp<RootStackParams, 'SignInScreen'>;

export const SignInScreen = () => {
  const navigation = useNavigation<NavProp>();
  const insets     = useSafeAreaInsets();
  const authInFlight = useRef(false);

  const [email,      setEmail]      = useState('');
  const [password,   setPassword]   = useState('');
  const [showPass,   setShowPass]   = useState(false);
  const [loading,    setLoading]    = useState(false);
  const [googleLoad, setGoogleLoad] = useState(false);

  // ─── LOGIN EMAIL / PASSWORD ───────────────────────────────────────────────
  const handleEmailLogin = async () => {
    if (authInFlight.current) return;
    if (!email.trim() || !password.trim()) {
      Alert.alert('Campos vacíos', 'Por favor completa email y contraseña.');
      return;
    }
    authInFlight.current = true;
    setLoading(true);
    try {
      const { user } = await firebaseAuth.signInWithEmailAndPassword(email.trim(), password);
      const result = await resolveStudentSignIn(user.uid);
      if (result.status === 'existing') {
        enterStudentSession(result.profile, 'email');
      } else {
        navigation.navigate('AvatarPickerScreen', {
          uid: result.uid,
          displayName: result.displayName,
          method: 'email',
        });
      }

    } catch (error: any) {
      // FIX red: sin internet da mensaje claro
      if (error.code === 'auth/network-request-failed') {
        Alert.alert('Sin conexión', 'Verifica tu conexión a internet e inténtalo de nuevo.');
      } else {
        Alert.alert('Error al ingresar', mapFirebaseError(error.code));
      }
    } finally {
      authInFlight.current = false;
      setLoading(false);
    }
  };

  // ─── LOGIN GOOGLE ─────────────────────────────────────────────────────────
  const handleGoogleLogin = async () => {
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
        Alert.alert('Error con Google', 'No se pudo iniciar sesión. Inténtalo de nuevo.');
      }
    } finally {
      authInFlight.current = false;
      setGoogleLoad(false);
    }
  };

  // ─── RENDER ──────────────────────────────────────────────────────────────
  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 30 },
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
          <Text style={styles.title}>¡Bienvenido!{'\n'}Un gusto verte{'\n'}otra vez :)</Text>
        </Animated.View>

        <Animated.View style={styles.form}>
          <View style={styles.inputWrapper}>
            <TextInput
              style={styles.input}
              placeholder="correo electrónico"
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
              placeholder="contraseña"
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

          <TouchableOpacity
            style={styles.forgotWrapper}
            onPress={() => navigation.navigate('ForgotPasswordScreen')}
          >
            <Text style={styles.forgotText}>¿Olvidaste tu contraseña?</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.btnLogin, loading && styles.btnDisabled]}
            activeOpacity={0.85}
            onPress={handleEmailLogin}
            disabled={loading || googleLoad}
          >
            {loading
              ? <ActivityIndicator color="#FFF" />
              : <Text style={styles.btnLoginText}>Iniciar Sesión</Text>
            }
          </TouchableOpacity>

          <View style={styles.dividerRow}>
            <View style={styles.dividerLine} />
            <Text style={styles.dividerText}>o</Text>
            <View style={styles.dividerLine} />
          </View>

          <TouchableOpacity
            style={[styles.googleBtn, googleLoad && styles.btnDisabled]}
            activeOpacity={0.8}
            onPress={handleGoogleLogin}
            disabled={loading || googleLoad}
          >
            <Image
              source={require('../../../assets/google_logo.png')}
              style={{ width: 24, height: 24 }}
              resizeMode="contain"
            />
          </TouchableOpacity>
        </Animated.View>

        <Animated.View style={styles.footerRow}>
          <Text style={styles.footerText}>¿No tienes una cuenta? </Text>
          <TouchableOpacity onPress={() => navigation.replace('SignUpScreen')}>
            <Text style={styles.footerLink}>Regístrate</Text>
          </TouchableOpacity>
        </Animated.View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
};

// ─── Mapeo de errores Firebase ────────────────────────────────────────────────
const mapFirebaseError = (code: string): string => {
  switch (code) {
    case 'auth/user-not-found':     return 'No existe una cuenta con ese correo.';
    case 'auth/wrong-password':     return 'Contraseña incorrecta.';
    case 'auth/invalid-email':      return 'El formato del correo no es válido.';
    case 'auth/too-many-requests':  return 'Demasiados intentos. Espera un momento.';
    case 'auth/invalid-credential': return 'Correo o contraseña incorrectos.';
    default:                        return 'Ocurrió un error. Inténtalo de nuevo.';
  }
};

// ─── Estilos ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  root:   { flex: 1, backgroundColor: '#FFF' },
  scroll: { flexGrow: 1, paddingHorizontal: 24 },

  backBtn: { width: 40, height: 40, justifyContent: 'center' },

  titleWrapper: { marginTop: 16, marginBottom: 32 },
  title: {
    fontSize: 32,
    fontFamily: TYPOGRAPHY.primary.bold,
    color: '#1A1A1A',
    lineHeight: 40,
  },

  form: { gap: 14 },

  inputWrapper: {
    backgroundColor: '#F4F4F4',
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  input: {
    flex: 1,
    paddingVertical: 16,
    paddingHorizontal: 18,
    fontSize: 15,
    fontFamily: TYPOGRAPHY.primary.regular,
    color: '#1A1A1A',
  },
  eyeBtn: {
    position: 'absolute',
    right: 14,
    padding: 6,
  },

  forgotWrapper: { alignSelf: 'flex-end', marginTop: -4 },
  forgotText: {
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.medium,
    color: '#888',
  },

  btnLogin: {
    backgroundColor: '#00AEEF',
    borderRadius: 14,
    paddingVertical: 16,
    alignItems: 'center',
    marginTop: 4,
    elevation: 3,
  },
  btnDisabled: { opacity: 0.6 },
  btnLoginText: {
    color: '#FFF',
    fontSize: 16,
    fontFamily: TYPOGRAPHY.primary.semiBold,
  },

  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 8,
  },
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

  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 32,
  },
  footerText: {
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.regular,
    color: '#888',
  },
  footerLink: {
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    color: COLORS.primary,
  },
});
