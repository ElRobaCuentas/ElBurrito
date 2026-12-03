import React, { useRef, useState } from 'react';
import {
  Image, Modal, StyleSheet, Text, TouchableOpacity,
  TouchableWithoutFeedback, View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { BUS_SKINS, type BusSkinId } from '../../../shared/config/busSkins';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';

interface BusSkinSheetProps {
  selected: BusSkinId;
  dark?: boolean;
  onSave: (skin: BusSkinId) => Promise<void>;
  onClose: () => void;
}

export const BusSkinSheet = ({
  selected, dark = false, onSave, onClose,
}: BusSkinSheetProps) => {
  const [draft, setDraft] = useState<BusSkinId | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const savingRef = useRef(false);
  const selectedSkin = draft ?? selected;

  const palette = dark ? darkPalette : lightPalette;

  const handleClose = () => {
    if (!savingRef.current) onClose();
  };

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveFailed(false);
    try {
      await onSave(selectedSkin);
      onClose();
    } catch {
      setSaveFailed(true);
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={handleClose}>
      <View style={styles.overlay}>
        <TouchableWithoutFeedback onPress={handleClose}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>

        <View style={[styles.sheet, palette.sheet]}>
          <View style={styles.handle} />
          <Text style={[styles.title, palette.text]}>Personalizar El Burrito</Text>
          <Text style={[styles.subtitle, palette.subText]}>Elige cómo quieres ver el Burrito en el mapa</Text>

          <View style={styles.grid}>
            {BUS_SKINS.map(item => {
              const isSelected = selectedSkin === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  accessibilityState={{ selected: isSelected, disabled: saving }}
                  style={[styles.option, palette.option, isSelected && styles.optionSelected]}
                  disabled={saving}
                  onPress={() => setDraft(item.id)}
                  activeOpacity={0.85}
                >
                  <View style={[styles.previewWrap, palette.previewWrap]}>
                    <Image source={item.previewImage} style={styles.preview} resizeMode="contain" />
                  </View>
                  <Text style={[styles.optionLabel, palette.text, isSelected && styles.optionLabelSelected]}>
                    {item.label}
                  </Text>
                  {isSelected && (
                    <View style={styles.check}>
                      <Icon name="check" size={12} color="#FFF" />
                    </View>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>

          {saveFailed && (
            <Text accessibilityRole="alert" style={[styles.subtitle, palette.text]}>
              No se pudo guardar la selección. Inténtalo de nuevo.
            </Text>
          )}
          <View style={styles.actions}>
            <TouchableOpacity style={[styles.action, palette.option]} disabled={saving} onPress={handleClose}>
              <Text style={[styles.actionText, palette.text]}>Cancelar</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.action, styles.save]} disabled={saving} onPress={handleSave}>
              <Text style={styles.saveText}>{saving ? 'Guardando…' : 'Guardar'}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 20, paddingBottom: 28 },
  handle: { width: 40, height: 4, borderRadius: 2, backgroundColor: '#CCCCCC', alignSelf: 'center', marginTop: 10, marginBottom: 12 },
  title: { fontSize: 20, fontFamily: TYPOGRAPHY.primary.semiBold, textAlign: 'center' },
  subtitle: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.regular, textAlign: 'center', marginTop: 4, marginBottom: 18 },
  grid: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 20 },
  option: { width: '48%', borderRadius: 16, padding: 10, alignItems: 'center' },
  optionSelected: { borderWidth: 1.5, borderColor: COLORS.primary, backgroundColor: COLORS.primary + '12' },
  previewWrap: { width: '100%', aspectRatio: 1, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  preview: { width: '82%', height: '82%' },
  optionLabel: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.semiBold },
  optionLabelSelected: { color: COLORS.primary },
  check: {
    position: 'absolute', top: 8, right: 8, width: 22, height: 22, borderRadius: 11,
    backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center',
  },
  actions: { flexDirection: 'row' },
  action: { flex: 1, paddingVertical: 12, borderRadius: 12, alignItems: 'center', marginRight: 8 },
  actionText: { fontSize: 13, fontFamily: TYPOGRAPHY.primary.semiBold },
  save: { backgroundColor: COLORS.primary, marginRight: 0 },
  saveText: { fontSize: 13, color: '#FFFFFF', fontFamily: TYPOGRAPHY.primary.semiBold },
});

const lightPalette = StyleSheet.create({
  sheet: { backgroundColor: '#FFFFFF' },
  text: { color: '#1A1A1A' },
  subText: { color: '#666666' },
  option: { backgroundColor: '#F4F4F4' },
  previewWrap: { backgroundColor: '#FFFFFF' },
});

const darkPalette = StyleSheet.create({
  sheet: { backgroundColor: '#1E1E1E' },
  text: { color: '#FFFFFF' },
  subText: { color: '#A0A0A0' },
  option: { backgroundColor: '#2A2A2A' },
  previewWrap: { backgroundColor: '#1A1A1A' },
});
