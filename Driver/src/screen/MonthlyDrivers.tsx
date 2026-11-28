import React, { useEffect, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import database from '@react-native-firebase/database';
import { getLimaDate } from '../services/pilotTripAccess';
import { COLORS } from '../shared/theme/colors';
import { TYPOGRAPHY } from '../shared/theme/typography';

type Name = {id: string; name: string};
const currentMonth = () => getLimaDate().slice(0, 7);

export function MonthlyDrivers({active = false}: {active?: boolean}) {
  const [month, setMonth] = useState(currentMonth);
  const [directory, setDirectory] = useState<{month: string; names: Name[]; failed?: boolean} | null>(null);
  const [selection, setSelection] = useState<{month: string; id: string} | null>(null);

  useEffect(() => {
    const updateMonth = () => setMonth(currentMonth());
    const timer = setInterval(updateMonth, 30000);
    const appState = AppState.addEventListener('change', state => { if (state === 'active') updateMonth(); });
    return () => { clearInterval(timer); appState.remove(); };
  }, []);

  useEffect(() => {
    let subscribed = true;
    const ref = database().ref(`/directorioMensualPiloto/${month}`);
    const listener = ref.on('value', snapshot => {
      if (!subscribed) return;
      const names: Name[] = [];
      snapshot.forEach(child => {
        const name: unknown = child.child('nombreVisible').val();
        if (child.key && typeof name === 'string' && name.trim()) names.push({id: child.key, name: name.trim()});
        return undefined;
      });
      setDirectory({month, names});
      setSelection(previous => previous?.month === month && names.some(name => name.id === previous.id) ? previous : null);
    }, () => {
      if (!subscribed) return;
      setDirectory({month, names: [], failed: true});
      setSelection(null);
    });
    return () => { subscribed = false; ref.off('value', listener); };
  }, [month]);

  const current = directory?.month === month ? directory : null;
  if (!current) return null;
  if (!current.names.length) return current.failed ? null : <Text style={styles.empty}>No hay conductores programados</Text>;
  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.grid}>
      {current?.names.map(({id, name}) => {
        const selected = selection?.month === month && selection.id === id;
        return (
          <Pressable key={id} accessibilityRole="button" accessibilityState={{selected}}
            style={[styles.row, active && styles.activeRow, selected && styles.selected]} onPress={() => setSelection(selected ? null : {month, id})}>
            <Text style={styles.name}>{name}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {flexGrow: 0, flexShrink: 1, minHeight: 0, borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, backgroundColor: COLORS.white},
  grid: {flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignContent: 'flex-start', rowGap: 12, padding: 12},
  row: {width: '48%', alignItems: 'center', justifyContent: 'center', minHeight: 72, padding: 12, borderWidth: 1, borderRadius: 12, borderColor: COLORS.border, backgroundColor: COLORS.white},
  activeRow: {minHeight: 100},
  selected: {backgroundColor: COLORS.primary, borderColor: COLORS.primary},
  name: {fontFamily: TYPOGRAPHY.primary.medium, fontSize: 18, color: COLORS.textTitle, textAlign: 'center'},
  empty: {fontFamily: TYPOGRAPHY.primary.semiBold, fontSize: 20, color: COLORS.textMuted, textAlign: 'center', paddingVertical: 20},
});
