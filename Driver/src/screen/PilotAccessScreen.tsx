import React, { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import auth, { type FirebaseAuthTypes } from '@react-native-firebase/auth';
import { credentialError, isFourDigits, pinStore, type Authorization, type PilotUser } from '../services/pilotAccess';
import { COLORS } from '../shared/theme/colors';
import { TYPOGRAPHY } from '../shared/theme/typography';

type Phase = 'checking' | 'connection' | 'revoked' | 'setup' | 'confirm' | 'locked' | 'limited' | 'recovery';
const digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', '⌫'];
const storageError = 'No se pudo acceder al PIN local. Contacta a la oficina.';

function Action({ title, onPress, disabled = false, secondary = false }: {
  title: string; onPress: () => void; disabled?: boolean; secondary?: boolean;
}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={title} disabled={disabled} onPress={onPress}
    style={[styles.action, secondary && styles.secondary, disabled && styles.disabled]}>
    <Text style={[styles.actionText, secondary && styles.secondaryText]}>{title}</Text>
  </Pressable>;
}

export function PilotAccessScreen({ user, inspect, onUnlock, denied }: {
  user: FirebaseAuthTypes.User | null;
  inspect: (user: PilotUser) => Promise<Authorization>;
  onUnlock: (uid: string) => void;
  denied: boolean;
}) {
  const [phase, setPhase] = useState<Phase>('checking');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [firstPin, setFirstPin] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const deniedRef = useRef(denied);
  deniedRef.current = denied;

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    if (!user || !pinStore) return;
    const store = pinStore;
    let active = true;
    let checking = false;
    let first = true;
    const check = async () => {
      if (checking || inFlight.current) return;
      checking = true;
      try {
        const result = await inspect(user);
        if (!active || auth().currentUser?.uid !== user.uid) return;
        if (result === 'denied') {
          setPhase('revoked');
          setPin('');
          setFirstPin('');
          setPassword('');
          await store.setRevoked(user.uid, true);
          return;
        }
        if (result === 'authorized') await store.setRevoked(user.uid, false);
        const local = await store.status(user.uid);
        if (!active) return;
        if (local === 'revoked') setPhase('revoked');
        else if (first || result === 'authorized') {
          setPhase(previous => {
            if (!['checking', 'connection', 'revoked'].includes(previous)) return previous;
            if (local === 'missing') return result === 'authorized' ? 'setup' : 'connection';
            return local;
          });
        }
      } catch {
        if (active) {
          setMessage(storageError);
          setPhase(previous => previous === 'revoked' ? previous : 'connection');
        }
      } finally {
        first = false;
        checking = false;
      }
    };
    check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') check(); });
    const timer = setInterval(() => { if (AppState.currentState === 'active') check(); }, 30000);
    return () => { active = false; sub.remove(); clearInterval(timer); };
  }, [user, retry, inspect]);

  useEffect(() => {
    if (!denied || !user) return;
    setPhase('revoked');
    setPin('');
    setFirstPin('');
    setPassword('');
    pinStore?.setRevoked(user.uid, true).catch(() => setMessage(storageError));
  }, [denied, user]);

  const run = async (operation: () => Promise<void>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('');
    try { await operation(); }
    finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  const credentials = () => run(async () => {
    try {
      if (!user) {
        await auth().signInWithEmailAndPassword(email.trim(), password);
        return;
      }
      if (!user.email) return;
      await user.reauthenticateWithCredential(auth.EmailAuthProvider.credential(user.email, password));
      const result = await inspect(user);
      if (!mounted.current || auth().currentUser?.uid !== user.uid) return;
      if (result === 'denied') {
        setPhase('revoked');
        await pinStore?.setRevoked(user.uid, true);
      } else if (result === 'unavailable') {
        setMessage('No se pudo verificar la autorización. Conéctate e inténtalo de nuevo.');
      } else {
        await pinStore?.setRevoked(user.uid, false);
        setPin('');
        setFirstPin('');
        setPhase('setup');
      }
    } catch (error) {
      if (mounted.current) setMessage(credentialError(error));
    } finally {
      if (mounted.current) setPassword('');
    }
  });

  const submitPin = () => run(async () => {
    if (!user || !pinStore || !isFourDigits(pin)) return;
    setPin('');
    try {
      if (phase === 'setup') { setFirstPin(pin); setPhase('confirm'); return; }
      if (phase === 'confirm') {
        if (pin !== firstPin) {
          setFirstPin('');
          setPhase('setup');
          setMessage('Los PIN no coinciden. Elige el PIN otra vez.');
          return;
        }
        await pinStore.configure(user.uid, pin);
        setFirstPin('');
        if (mounted.current && !deniedRef.current && auth().currentUser?.uid === user.uid) onUnlock(user.uid);
        return;
      }
      const result = await pinStore.verify(user.uid, pin);
      if (result === 'incorrect') setMessage('PIN incorrecto. Intenta de nuevo.');
      else if (result === 'unlocked') {
        if (mounted.current && !denied && auth().currentUser?.uid === user.uid) onUnlock(user.uid);
      } else setPhase(previous => previous === 'locked' ? result : previous);
    } catch { setMessage(storageError); }
  });

  if (!pinStore) return <View style={styles.content}><Text style={styles.body}>{storageError}</Text></View>;
  const keypad = user && ['setup', 'confirm', 'locked'].includes(phase);
  const enteringCredentials = !user || phase === 'recovery';
  const title = !user ? 'Configurar PILOTO' : ({
    checking: 'Verificando acceso', connection: 'No se pudo verificar el acceso', revoked: 'Teléfono no autorizado',
    setup: 'Elige un PIN', confirm: 'Confirma el PIN', locked: 'Desbloquear PILOTO',
    limited: 'Demasiados intentos', recovery: 'Recuperar acceso',
  })[phase];

  return <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    {phase !== 'locked' && <Text accessibilityRole="header" style={styles.title}>{title}</Text>}
    <View style={styles.formSection}>
    {enteringCredentials && <>
      {!user && <TextInput accessibilityLabel="Correo técnico" style={styles.input} value={email} onChangeText={setEmail}
        placeholder="Correo técnico" autoCapitalize="none" autoCorrect={false} keyboardType="email-address" editable={!busy} />}
      <TextInput accessibilityLabel="Contraseña técnica" style={styles.input} value={password} onChangeText={setPassword}
        placeholder="Contraseña técnica" secureTextEntry editable={!busy} />
      <Action title={user ? 'Verificar credenciales' : 'Ingresar'} disabled={busy || !password || (!user && !email.trim())} onPress={credentials} />
      {user && <Action title="Volver" secondary disabled={busy} onPress={() => {
        setPassword(''); setMessage(''); setPhase('checking'); setRetry(n => n + 1);
      }} />}
    </>}
    {keypad && <>
      {phase !== 'locked' && <Text style={styles.body}>{phase === 'confirm' ? 'Vuelve a ingresar los cuatro dígitos.' : 'Ingresa cuatro dígitos.'}</Text>}
      <Text style={styles.dots} accessibilityLabel={`${pin.length} de 4 dígitos ingresados`}>{'● '.repeat(pin.length)}{'○ '.repeat(4 - pin.length)}</Text>
      <View style={styles.keypad}>
        {digits.map(key => key ? <Pressable key={key} accessibilityRole="button" accessibilityLabel={key === '⌫' ? 'Borrar dígito' : key}
          style={styles.key} disabled={busy} onPress={() => setPin(value => key === '⌫' ? value.slice(0, -1) : value.length < 4 ? value + key : value)}>
          <Text style={styles.keyText}>{key}</Text>
        </Pressable> : <View key="blank" style={styles.blank} />)}
      </View>
      <Action title={phase === 'locked' ? 'Desbloquear' : 'Continuar'} disabled={busy || !isFourDigits(pin)} onPress={submitPin} />
    </>}
    {user && (phase === 'locked' || phase === 'limited') && <Action title="Olvidé el PIN" secondary disabled={busy} onPress={() => {
      setPin(''); setMessage(''); setPhase('recovery');
    }} />}
    {user && (phase === 'connection' || phase === 'revoked') && <>
      <Text style={styles.body}>{phase === 'revoked' ? 'Comunícate con la oficina para habilitar este teléfono.' : 'Verifica la conexión e inténtalo de nuevo.'}</Text>
      <Action title="Reintentar" secondary disabled={busy} onPress={() => { setMessage(''); setPhase('checking'); setRetry(n => n + 1); }} />
      {phase === 'revoked' && <Action title="Usar otra cuenta" secondary disabled={busy} onPress={() => run(async () => {
        try { await auth().signOut(); } catch { setMessage('No se pudo cambiar de cuenta.'); }
      })} />}
    </>}
    {message !== '' && <Text accessibilityRole="alert" style={styles.error}>{message}</Text>}
    </View>
  </ScrollView>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, width: '100%', maxWidth: 496, alignSelf: 'center', justifyContent: 'center', paddingHorizontal: 28, paddingVertical: 40 },
  title: { fontFamily: TYPOGRAPHY.primary.semiBold, fontSize: 30, lineHeight: 40, color: COLORS.textTitle, textAlign: 'left', borderLeftWidth: 5, borderLeftColor: COLORS.primary, paddingLeft: 16, marginBottom: 28 },
  formSection: { backgroundColor: COLORS.white, borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, padding: 20, gap: 14 },
  body: { fontFamily: TYPOGRAPHY.primary.regular, color: COLORS.textMuted, fontSize: 16, textAlign: 'center' },
  input: { fontFamily: TYPOGRAPHY.primary.regular, backgroundColor: COLORS.background, borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, paddingVertical: 14, paddingHorizontal: 16, fontSize: 16, color: COLORS.textTitle },
  dots: { textAlign: 'center', fontSize: 28, color: COLORS.primary },
  keypad: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  key: { width: '31%', minHeight: 56, justifyContent: 'center', alignItems: 'center', borderRadius: 12, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border },
  blank: { width: '31%' },
  keyText: { fontFamily: TYPOGRAPHY.primary.semiBold, fontSize: 28, color: COLORS.textTitle },
  action: { minHeight: 48, paddingVertical: 16, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: COLORS.primary, marginTop: 6, elevation: 2, shadowColor: COLORS.shadow, shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.12, shadowRadius: 4 },
  secondary: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border },
  disabled: { opacity: 0.6 },
  actionText: { fontFamily: TYPOGRAPHY.primary.bold, fontSize: 16, color: COLORS.textTitle },
  secondaryText: { color: COLORS.textTitle },
  error: { fontFamily: TYPOGRAPHY.primary.regular, color: COLORS.danger, fontSize: 16, textAlign: 'center' },
});
