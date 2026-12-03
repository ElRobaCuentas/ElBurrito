import React, { useState, useEffect, useRef } from 'react';
import { 
  View, Text, StyleSheet, TouchableOpacity,
  Switch, Dimensions, TouchableWithoutFeedback, TextInput,
  Modal, KeyboardAvoidingView, Platform, Alert, ActivityIndicator,
  BackHandler
} from 'react-native';
import { useDrawerStore } from '../../../store/drawerStore';
import { useUserStore } from '../../../store/userStore';
import { useThemeStore } from '../../../store/themeStore'; 
import { COLORS } from '../../../shared/theme/colors';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import LinearGradient from 'react-native-linear-gradient';
import Animated, { 
  useSharedValue, useAnimatedStyle, withSpring, withTiming, 
  Layout 
} from 'react-native-reanimated';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import { MapService } from '../services/map_service';
import { firebaseAuth } from '../../../shared/config/firebase';
import DeviceInfo from 'react-native-device-info';
import analytics from '@react-native-firebase/analytics';
import { logoutStudent } from '../../auth/services/studentLogout';
import { useNavigation } from '@react-navigation/native';
import { getProfilePresentation } from '../../auth/services/profilePresentation';
import { AvatarOptionsSheet } from '../../auth/components/AvatarOptionsSheet';
import { AvatarPreview } from '../../auth/components/AvatarPreview';
import { BusSkinSheet } from '../../auth/components/BusSkinSheet';
import { useBusSkinStore } from '../../../store/busSkinStore';
import type { BusSkinId } from '../../../shared/config/busSkins';

const { width } = Dimensions.get('window');
const DRAWER_WIDTH = width * 0.72;

const logBusSkinChange = async (skin: BusSkinId) => {
  try {
    await analytics().logEvent('bus_skin_cambiada', { skin });
  } catch {
    // Analytics no forma parte del guardado local.
  }
};

export const CustomDrawer = () => {
  const navigation = useNavigation<any>();
  const { isOpen, closeDrawer } = useDrawerStore() as any;
  const { uuid, username, avatar, faculty, taglineId, email, logout, savePreferences, isSavingPreferences } = useUserStore();
  const { isDarkMode, toggleTheme } = useThemeStore() as any; 

  const [avatarSheet, setAvatarSheet] = useState<{ id: number; uid: typeof uuid } | null>(null);
  const [busSkinSheet, setBusSkinSheet] = useState(false);
  const busSkin = useBusSkinStore(state => state.skin);
  const [modalVisible,  setModalVisible]  = useState(false);
  const [rating,        setRating]        = useState(0);
  const [feedback,      setFeedback]      = useState('');
  const [isSending,     setIsSending]     = useState(false);
  const [appVersion,    setAppVersion]    = useState('');

  const logoutInFlight = useRef(false);
  const avatarSheetId = useRef(0);
  const savingAvatarSheet = useRef<typeof avatarSheet>(null);
  const translateX      = useSharedValue(-DRAWER_WIDTH - 50); 
  const backdropOpacity = useSharedValue(0);

  useEffect(() => {
    const onBackPress = () => {
      if (isOpen) {
        if (!savingAvatarSheet.current) closeDrawer();
        return true;
      }
      return false;
    };
    const subscription = BackHandler.addEventListener('hardwareBackPress', onBackPress);
    return () => subscription.remove();
  }, [isOpen, closeDrawer]);

  useEffect(() => {
    setAppVersion(`v.${DeviceInfo.getVersion()}`);
  }, []);

  useEffect(() => {
    if (isOpen) {
      translateX.value      = withSpring(0, { damping: 20, stiffness: 150, overshootClamping: true });
      backdropOpacity.value = withTiming(1, { duration: 300 });
    } else {
      translateX.value      = withSpring(-DRAWER_WIDTH - 50, { damping: 20, stiffness: 150 });
      backdropOpacity.value = withTiming(0, { duration: 300 });
      const pendingSheet = savingAvatarSheet.current;
      setAvatarSheet(current => current === pendingSheet ? current : null);
      setBusSkinSheet(false);
    }
  }, [isOpen]);

  useEffect(() => {
    if (savingAvatarSheet.current?.uid !== uuid) savingAvatarSheet.current = null;
    setAvatarSheet(current => current?.uid === uuid ? current : null);
  }, [uuid]);

  const animatedDrawerStyle   = useAnimatedStyle(() => ({ 
    transform: [{ translateX: translateX.value }], 
    opacity: translateX.value <= -DRAWER_WIDTH ? 0 : 1 
  }));
  const animatedBackdropStyle = useAnimatedStyle(() => ({ opacity: backdropOpacity.value }));

  const theme = { 
    bg:             isDarkMode ? '#121212'          : '#F4F7F9', 
    card:           isDarkMode ? '#1E1E1E'          : '#FFFFFF', 
    text:           isDarkMode ? '#FFFFFF'          : '#1A1A1A', 
    subText:        isDarkMode ? '#A0A0A0'          : '#666666', 
    headerGradient: isDarkMode ? ['#0F172A','#1E293B'] : [COLORS.primary,'#00AEEF'], 
  };

  const presentation = getProfilePresentation(avatar, faculty, taglineId);

  const handleSendFeedback = async () => {
    if (rating === 0) {
      Alert.alert('Atención', 'Por favor, selecciona una calificación con estrellas.');
      return;
    }
    const currentUser = firebaseAuth.currentUser;
    if (!currentUser?.uid) {
      Alert.alert(
        'Sesión no disponible',
        'No se pudo verificar tu sesión. Inicia sesión nuevamente para enviar tu opinión.',
      );
      return;
    }
    setIsSending(true);
    const success = await MapService.sendFeedback({
      username: username || 'Anónimo',
      avatar:   avatar   || 'Estudiante',
      rating,
      mensaje:  feedback,
      uid:      currentUser.uid,
      email:    email   || 'sin correo',  
    });
    if (success) {
      Alert.alert('¡Enviado!', 'Tu opinión ha sido registrada con éxito.');
      setModalVisible(false);
      setRating(0);
      setFeedback('');
    } else {
      Alert.alert('Error', 'No se pudo enviar el comentario. Intenta de nuevo.');
    }
    setIsSending(false);
  };

  const handleLogout = async () => {
    if (logoutInFlight.current || savingAvatarSheet.current) return;

    logoutInFlight.current = true;
    closeDrawer();
    setTimeout(async () => {
      try {
        const result = await logoutStudent(logout);
        if (!result.success) {
          console.warn('Error en signOut:', result.error);
          Alert.alert(
            'No se pudo cerrar sesión',
            'Firebase no confirmó el cierre. Inténtalo de nuevo.',
          );
        }
      } catch (error) {
        console.warn('Error en signOut:', error);
        Alert.alert(
          'No se pudo cerrar sesión',
          'Firebase no confirmó el cierre. Inténtalo de nuevo.',
        );
      } finally {
        logoutInFlight.current = false;
      }
    }, 200);
  };

  return (
    <View style={styles.overlay} pointerEvents="box-none">
      <TouchableWithoutFeedback onPress={() => {
        if (!savingAvatarSheet.current) closeDrawer();
      }}>
        <Animated.View style={[styles.backdrop, animatedBackdropStyle, { display: isOpen ? 'flex' : 'none' }]} />
      </TouchableWithoutFeedback>
      
      <Animated.View style={[styles.drawerContainer, { backgroundColor: theme.bg }, animatedDrawerStyle]}>
        
        <LinearGradient colors={theme.headerGradient} style={styles.header}>
          <Text style={styles.brandText}>EL BURRITO</Text>
          <Text style={styles.brandSubtext}>by well.</Text>
        </LinearGradient>

        <View style={styles.avatarWrapper}>
          <View style={[styles.avatarShadow, { borderColor: theme.bg }]}>
            <AvatarPreview avatar={presentation.avatar} style={styles.avatarPreview} />
          </View>
        </View>

        <View style={styles.userInfo}>
          <Text style={[styles.userName, { color: theme.text }]}>{username || 'Sanmarquino'}</Text>
          <View style={[styles.facultyBadge, { backgroundColor: COLORS.primary + '20' }]}>
            <Icon name="school-outline" size={14} color={COLORS.primary} />
            <Text style={[styles.facultyText, { color: COLORS.primary }]}>
              {presentation.badge.toUpperCase()}
            </Text>
          </View>
          {presentation.subtitle && (
            <Text style={[styles.facultyUnderText, { color: theme.subText }]}>
              {presentation.subtitle}
            </Text>
          )}
        </View>

        <View style={styles.content}>
          <View style={styles.bentoRow}>
            <View style={[styles.bentoCard, { backgroundColor: theme.card }]}>
              <View style={[styles.iconCircle, { backgroundColor: COLORS.primary + '15', marginBottom: 8 }]}>
                <Icon name={isDarkMode ? 'weather-night' : 'weather-sunny'} size={20} color={COLORS.primary} />
              </View>
              <Text style={[styles.bentoTitle, { color: theme.text }]}>Tema</Text>
              <Switch 
                style={{ marginTop: 5, transform: [{ scale: 0.8 }] }} 
                value={isDarkMode} 
                onValueChange={() => {
                  analytics().logEvent(!isDarkMode ? 'modo_oscuro_activado' : 'modo_claro_activado'); // ← NUEVO
                  toggleTheme();
                }} 
                trackColor={{ false: '#D1D1D1', true: COLORS.primary }} 
                thumbColor={isDarkMode ? COLORS.primary : '#f4f3f4'} 
              />
            </View>

            <TouchableOpacity 
              style={[styles.bentoCard, { backgroundColor: theme.card }]} 
              onPress={() => setModalVisible(true)}
            >
              <View style={[styles.iconCircle, { backgroundColor: '#FFD700' + '20', marginBottom: 8 }]}>
                <Icon name="star" size={20} color="#FFD700" />
              </View>
              <Text style={[styles.bentoTitle, { color: theme.text }]}>Opinar</Text>
              <Text style={[styles.bentoSubtitle, { color: COLORS.primary, marginTop: 10 }]}>Feedback</Text>
            </TouchableOpacity>
          </View>

          <Animated.View layout={Layout.springify()} style={[styles.menuCard, { backgroundColor: theme.card, marginTop: 12 }]}>
            <TouchableOpacity style={styles.menuItemSpace} onPress={() => {
              const next = { id: ++avatarSheetId.current, uid: uuid };
              setAvatarSheet(current => current?.uid === uuid ? current : next);
            }}>
              <View style={styles.row}>
                <View style={[styles.iconCircle, { backgroundColor: COLORS.primary + '15' }]}>
                  <Icon name="account-edit-outline" size={20} color={COLORS.primary} />
                </View>
                <Text style={[styles.menuText, { color: theme.text }]}>Personalizar perfil</Text>
              </View>
              <Icon name="chevron-right" size={22} color={COLORS.primary} />
            </TouchableOpacity>

            <TouchableOpacity style={styles.menuItemSpace} onPress={() => setBusSkinSheet(true)}>
              <View style={styles.row}>
                <View style={[styles.iconCircle, { backgroundColor: COLORS.primary + '15' }]}>
                  <Icon name="bus" size={20} color={COLORS.primary} />
                </View>
                <Text style={[styles.menuText, { color: theme.text }]}>Personalizar El Burrito</Text>
              </View>
              <Icon name="chevron-right" size={22} color={COLORS.primary} />
            </TouchableOpacity>

          </Animated.View>


        </View>

        <View style={styles.footer}>
          <TouchableOpacity 
            style={[styles.logoutButton, { backgroundColor: isDarkMode ? 'rgba(255,82,82,0.05)' : '#FFF5F5' }]} 
            onPress={handleLogout}
          >
            <View style={styles.row}>
              <View style={[styles.iconCircle, { backgroundColor: 'rgba(255,82,82,0.1)' }]}>
                <Icon name="logout-variant" size={20} color="#FF5252" />
              </View>
              <Text style={styles.logoutText}>Cerrar Sesión</Text>
            </View>
          </TouchableOpacity>

          <Text style={[styles.versionText, { color: theme.subText }]}>{appVersion || 'Cargando...'}</Text>
        </View>
      </Animated.View>

      {/* MODAL DE FEEDBACK */}
      <Modal visible={modalVisible} transparent animationType="slide" onRequestClose={() => setModalVisible(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
          <View style={styles.modalOverlay}>
            <TouchableWithoutFeedback onPress={() => setModalVisible(false)}>
              <View style={{ flex: 1 }} />
            </TouchableWithoutFeedback>
            
            <View style={[styles.bottomSheet, { backgroundColor: theme.bg }]}>
              <View style={styles.sheetHandle} />
              <Text style={[styles.sheetTitle, { color: theme.text }]}>¿Cómo puedo mejorar?</Text>
              
              <View style={styles.starsRowModal}>
                {[1, 2, 3, 4, 5].map((star) => (
                  <TouchableOpacity key={star} onPress={() => setRating(star)}>
                    <Icon
                      name={rating >= star ? 'star' : 'star-outline'}
                      size={36}
                      color={rating >= star ? '#FFD700' : theme.subText}
                    />
                  </TouchableOpacity>
                ))}
              </View>

              <TextInput 
                style={[styles.feedbackInputModal, { backgroundColor: theme.card, color: theme.text }]} 
                placeholder="Escribe tus sugerencias aquí..." 
                placeholderTextColor={theme.subText} 
                multiline 
                numberOfLines={4}
                value={feedback} 
                onChangeText={setFeedback} 
                blurOnSubmit={false}
              />
              
              <TouchableOpacity 
                style={[styles.sendBtnModal, { backgroundColor: isSending ? '#A0A0A0' : COLORS.primary }]} 
                onPress={handleSendFeedback}
                disabled={isSending}
              >
                {isSending ? (
                  <ActivityIndicator color="white" />
                ) : (
                  <>
                    <Text style={styles.sendBtnText}>Enviar</Text>
                    <Icon name="check-circle-outline" size={18} color="#FFF" style={{ marginLeft: 8 }} />
                  </>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {avatarSheet && avatarSheet.uid === uuid && <AvatarOptionsSheet
        key={avatarSheet.id}
        visible
        avatar={avatar}
        faculty={faculty}
        taglineId={taglineId ?? null}
        name={username}
        dark={isDarkMode}
        saving={isSavingPreferences}
        onSave={async changes => {
          if (savingAvatarSheet.current === avatarSheet) return;
          savingAvatarSheet.current = avatarSheet;
          try {
            if (Object.keys(changes).length) await savePreferences(changes);
            setAvatarSheet(current => current === avatarSheet ? null : current);
          } catch {
            if (savingAvatarSheet.current === avatarSheet) {
              Alert.alert('No se guardaron los cambios', 'Comprueba tu conexión e inténtalo de nuevo.');
            }
            return;
          } finally {
            if (savingAvatarSheet.current === avatarSheet) savingAvatarSheet.current = null;
          }
          try {
            if (changes.avatarPreferido) await analytics().logEvent('avatar_cambiado', {
              avatar_id: changes.avatarPreferido,
              facultad: changes.facultadPreferida ?? faculty ?? 'sin_facultad',
            });
            if (changes.facultadPreferida) await analytics().logEvent('facultad_cambiada', { facultad: changes.facultadPreferida });
          } catch {}
        }}
        onClose={() => {
          if (savingAvatarSheet.current !== avatarSheet) {
            setAvatarSheet(current => current === avatarSheet ? null : current);
          }
        }}
      />}

      {busSkinSheet && (
        <BusSkinSheet
          selected={busSkin}
          dark={isDarkMode}
          onSave={async nextSkin => {
            if (await useBusSkinStore.getState().save(nextSkin)) {
              logBusSkinChange(nextSkin);
            }
          }}
          onClose={() => setBusSkinSheet(false)}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  overlay:         { ...StyleSheet.absoluteFillObject, zIndex: 9999 },
  backdrop:        { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(0,0,0,0.5)' },
  drawerContainer: { 
    width: DRAWER_WIDTH, height: '100%', elevation: 25, 
    borderTopRightRadius: 25, borderBottomRightRadius: 25, 
    overflow: 'hidden', position: 'absolute', left: 0, top: 0, bottom: 0,
  },
  header:    { height: 160, paddingTop: 40, alignItems: 'center' },
  brandText: { color: 'white', fontSize: 14, fontFamily: TYPOGRAPHY.primary.bold, opacity: 0.9, letterSpacing: 2, marginTop: 18 },
  brandSubtext: { color: 'white', fontSize: 11, fontFamily: TYPOGRAPHY.primary.regular, opacity: 0.7, letterSpacing: 1, marginTop: 2 },
  
  avatarWrapper:  { alignItems: 'center', marginTop: -45, marginBottom: 10 },
  avatarShadow: {
    width: 140, height: 140, borderRadius: 70,
    borderWidth: 4,
    elevation: 10,
    shadowColor: '#000', shadowOffset: { width: 0, height: 5 },
    shadowOpacity: 0.3, shadowRadius: 10,
  },
  avatarClip: {
    width: '100%', height: '100%',
    borderRadius: 50,
    overflow: 'hidden',      
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#F0F0F0',
  },
  avatarPreview: { width: '100%', height: '100%', borderRadius: 70 },

  userInfo:     { alignItems: 'center', marginBottom: 25, paddingHorizontal: 10 },
  userName:     { fontSize: 22, fontFamily: TYPOGRAPHY.primary.bold, textAlign: 'center' },
  facultyBadge: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 20, marginTop: 6 },
  facultyText:  { fontSize: 11, marginLeft: 5, fontFamily: TYPOGRAPHY.primary.bold, letterSpacing: 0.5 },
  facultyUnderText: {
    fontSize: 11, marginTop: 4, fontFamily: TYPOGRAPHY.primary.regular,
    textAlign: 'center', lineHeight: 15, paddingHorizontal: 6,
  },
  
  content:       { paddingHorizontal: 15, flex: 1, paddingBottom: 10 },
  bentoRow:      { flexDirection: 'row', justifyContent: 'space-between' },
  bentoCard:     { flex: 1, borderRadius: 18, padding: 15, elevation: 2, alignItems: 'center', marginHorizontal: 4 },
  bentoTitle:    { fontFamily: TYPOGRAPHY.primary.bold, fontSize: 13 },
  bentoSubtitle: { fontFamily: TYPOGRAPHY.primary.semiBold, fontSize: 10 },
  menuCard:      { borderRadius: 18, paddingHorizontal: 12, paddingVertical: 5, elevation: 2, overflow: 'hidden' },
  menuItemSpace: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 10 },
  row:           { flexDirection: 'row', alignItems: 'center' },
  iconCircle:    { width: 38, height: 38, borderRadius: 12, justifyContent: 'center', alignItems: 'center' },
  menuText:      { marginLeft: 12, fontSize: 15, fontFamily: TYPOGRAPHY.primary.semiBold },
  
  avatarSelectionWrapper: { borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.05)' },
  avatarSelectionRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 15, paddingHorizontal: 5 },
  avatarOption:  { alignItems: 'center', width: 64, marginRight: 8 },
  facultyRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 10, borderTopWidth: 1, borderTopColor: 'rgba(0,0,0,0.05)',
  },
  facultyRowText: { flex: 1, marginLeft: 12 },
  facultyRowValue: { fontSize: 11, fontFamily: TYPOGRAPHY.primary.regular, marginTop: 2 },

  // ── Mini avatar: misma técnica ──
  smallAvatarShadow: {
    width: 50, height: 50, borderRadius: 25,
    elevation: 3,
    marginBottom: 5,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.15, shadowRadius: 4,
  },
  smallAvatarClip: {
    width: '100%', height: '100%',
    borderRadius: 25,
    overflow: 'hidden',
    backgroundColor: COLORS.primary + '15',
    justifyContent: 'center',
    alignItems: 'center',
  },
  smallAvatarImg:   { width: '100%', height: '100%', resizeMode: 'cover' },
  smallAvatarLabel: { fontSize: 10, fontFamily: TYPOGRAPHY.primary.semiBold, textAlign: 'center' },

  // ── Footer: logout + versión ──
  footer: { 
    paddingHorizontal: 15, paddingBottom: 20, paddingTop: 8,
    alignItems: 'center',
  },
  logoutButton: { 
    flexDirection: 'row', alignItems: 'center', 
    padding: 14, borderRadius: 18, 
    width: '100%', marginBottom: 12,
  },
  logoutText:   { marginLeft: 12, fontSize: 15, fontFamily: TYPOGRAPHY.primary.semiBold, color: '#FF5252' },
  versionText:  { fontSize: 11, fontFamily: TYPOGRAPHY.primary.regular },

  // Modal de feedback
  modalOverlay:       { flex: 1, justifyContent: 'flex-end' },
  bottomSheet:        { borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 24, paddingBottom: 40, alignItems: 'center' },
  sheetHandle:        { width: 40, height: 5, backgroundColor: '#E0E0E0', borderRadius: 3, marginBottom: 20 },
  sheetTitle:         { fontSize: 20, fontFamily: TYPOGRAPHY.primary.bold, marginBottom: 16 },
  starsRowModal:      { flexDirection: 'row', gap: 8, marginBottom: 20 },
  feedbackInputModal: { width: '100%', borderRadius: 14, padding: 14, minHeight: 100, textAlignVertical: 'top', fontSize: 14, fontFamily: TYPOGRAPHY.primary.regular, marginBottom: 16 },
  sendBtnModal:       { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', width: '100%', borderRadius: 14, paddingVertical: 15 },
  sendBtnText:        { color: '#FFF', fontSize: 16, fontFamily: TYPOGRAPHY.primary.semiBold },
});
