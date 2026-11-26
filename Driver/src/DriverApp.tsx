import React, { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import auth, { FirebaseAuthTypes } from '@react-native-firebase/auth';
import database from '@react-native-firebase/database';

import { PilotAccessScreen } from './screen/PilotAccessScreen';
import { SendCoordinates, isTrackingBusy, subscribeToTrackingState } from './screen/SendCoordinates';
import { initializePilotAuth, isPilotLab, readPilotAccess, type PilotAccess, type PilotUser } from './services/pilotAccess';
import { createPilotTripAccess } from './services/pilotTripAccess';
import { COLORS } from './shared/theme/colors';
import crashlytics from '@react-native-firebase/crashlytics';

const syncCrashlyticsUser = (uid: string | null) => {
  try {
    crashlytics().setUserId(uid ?? '').catch(() => undefined);
  } catch {
    // Un fallo de Crashlytics no debe bloquear autenticación ni navegación.
  }
};

export const DriverApp = () => {
  const [initializing, setInitializing] = useState(true);
  const [user, setUser] = useState<FirebaseAuthTypes.User | null>(null);
  const [unlockedUid, setUnlockedUid] = useState<string | null>(null);
  const [trackingMounted, setTrackingMounted] = useState(false);
  const [accessVersion, setAccessVersion] = useState(0);
  const [access, setAccess] = useState<{uid: string; result: PilotAccess} | null>(null);
  const trackingBusy = useSyncExternalStore(subscribeToTrackingState, isTrackingBusy);
  const uid = user?.uid;
  const tripAccess = useMemo(() => createPilotTripAccess(readPilotAccess, undefined, uid), [uid]);

  useEffect(() => {
    initializePilotAuth();
    const subscriber = auth().onAuthStateChanged((currentUser) => {
      setUser(currentUser);
      setUnlockedUid(previous => previous === currentUser?.uid ? previous : null);
      setAccess(previous => previous?.uid === currentUser?.uid ? previous : null);
      setInitializing(false);
      if (!isPilotLab) syncCrashlyticsUser(currentUser?.uid ?? null);
    });
    return subscriber;
  }, []);

  useEffect(() => {
    if (!uid) return;
    const ref = database().ref('.info/connected');
    const listener = ref.on('value', snapshot => tripAccess.setConnection(snapshot.val() === true ? true : snapshot.val() === false ? false : null),
      () => tripAccess.setConnection(null));
    return () => ref.off('value', listener);
  }, [uid, tripAccess]);

  const observe = useCallback((observedUid: string, result: PilotAccess) => {
    if (auth().currentUser?.uid !== observedUid || (result.status === 'unavailable' && !result.invalidBus)) return;
    if (result.status === 'unavailable') {
      setAccess(previous => previous?.uid === observedUid && previous.result.status === 'authorized'
        ? {uid: observedUid, result: {status: 'authorized', busId: null}} : previous);
      return;
    }
    setAccess({uid: observedUid, result});
    if (result.status === 'denied') setUnlockedUid(previous => previous === observedUid ? null : previous);
  }, []);

  const inspect = useCallback(async (account: PilotUser) => (await tripAccess.inspect(account, result => observe(account.uid, result))).status, [tripAccess, observe]);
  const denied = access?.uid === uid && access?.result.status === 'denied';
  const unlocked = Boolean(uid && uid === unlockedUid && !denied);
  const showTracking = unlocked || trackingBusy;
  const lock = () => {
    if (isTrackingBusy()) return;
    setUnlockedUid(null);
    setAccessVersion(version => version + 1);
  };

  if (initializing) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea}>
        <View style={showTracking ? styles.hidden : styles.content}>
          <PilotAccessScreen key={`${uid ?? 'setup'}:${accessVersion}`} user={user} inspect={inspect} denied={denied} onUnlock={accountUid => {
            if (auth().currentUser?.uid !== accountUid) return;
            setUnlockedUid(accountUid);
            setTrackingMounted(true);
          }} />
        </View>
        {trackingMounted && <View style={showTracking ? styles.content : styles.hidden}>
          <SendCoordinates technical={{
            uid: unlocked ? uid : undefined,
            busId: access?.uid === uid && access?.result.status === 'authorized' ? access.result.busId : null,
            resolveStart: async () => {
              if (!unlocked || !user || auth().currentUser?.uid !== uid) return {problem: 'denied'};
              return tripAccess.resolveStart(user, result => observe(user.uid, result));
            },
            onLock: lock,
          }} />
        </View>}
      </SafeAreaView>
    </SafeAreaProvider>
  );
};

const styles = StyleSheet.create({
  content: { flex: 1 },
  hidden: { display: 'none' },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: COLORS.background,
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#F4F7F9',
  },
});
