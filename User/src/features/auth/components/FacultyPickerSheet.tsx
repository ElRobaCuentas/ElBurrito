import React, { useMemo, useState } from 'react';
import {
  FlatList, KeyboardAvoidingView, Modal, Platform, StyleSheet,
  Text, TextInput, TouchableOpacity, TouchableWithoutFeedback, View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import { FACULTIES, FacultyId } from '../../../shared/config/avatars';

interface FacultyPickerSheetProps {
  visible: boolean;
  selected: FacultyId | null;
  onSelect: (id: FacultyId) => void;
  onClose: () => void;
  dark?: boolean;
}

export const FacultyPickerSheet = ({ visible, selected, onSelect, onClose, dark = false }: FacultyPickerSheetProps) => {
  const [query, setQuery] = useState('');
  const surface = dark ? '#1E1E1E' : '#FFF';
  const textColor = dark ? '#FFF' : '#1A1A1A';
  const fieldColor = dark ? '#2A2A2A' : '#F4F4F4';
  const borderColor = dark ? '#333' : '#F0F0F0';

  const results = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return FACULTIES;
    return FACULTIES.filter(item => item.label.toLowerCase().includes(normalized));
  }, [query]);

  const choose = (id: FacultyId) => {
    onSelect(id);
    setQuery('');
    onClose();
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.overlay}
      >
        <TouchableWithoutFeedback onPress={onClose}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>

        <View style={[styles.sheet, { backgroundColor: surface }]}>
          <View style={styles.handle} />
          <Text style={[styles.title, { color: textColor }]}>Elige tu facultad</Text>

          <View style={[styles.searchWrapper, { backgroundColor: fieldColor }]}>
            <Icon name="magnify" size={18} color="#999" />
            <TextInput
              style={[styles.search, { color: textColor }]}
              placeholder="Buscar facultad"
              placeholderTextColor="#AAAAAA"
              value={query}
              onChangeText={setQuery}
              autoCapitalize="none"
            />
          </View>

          <FlatList
            data={results}
            keyExtractor={item => item.id}
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            renderItem={({ item }) => (
              <TouchableOpacity style={[styles.row, { borderBottomColor: borderColor }]} onPress={() => choose(item.id)}>
                <Text style={[styles.rowText, selected === item.id && styles.rowTextSelected, { color: textColor }]}>
                  {item.label}
                </Text>
                {selected === item.id && <Icon name="check" size={18} color={COLORS.primary} />}
              </TouchableOpacity>
            )}
          />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)' },
  sheet: {
    maxHeight: '80%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    backgroundColor: '#FFF',
    padding: 24,
    paddingBottom: 32,
  },
  handle: { width: 40, height: 5, backgroundColor: '#E0E0E0', borderRadius: 3, marginBottom: 16 },
  title: { fontSize: 20, fontFamily: TYPOGRAPHY.primary.bold, color: '#1A1A1A', marginBottom: 16 },
  searchWrapper: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: '#F4F4F4', borderRadius: 14,
    paddingHorizontal: 14, marginBottom: 8,
  },
  search: {
    flex: 1, paddingVertical: 12, paddingHorizontal: 10,
    fontSize: 14, fontFamily: TYPOGRAPHY.primary.regular, color: '#1A1A1A',
  },
  list: { flexGrow: 0 },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F0F0F0',
  },
  rowText: { flex: 1, fontSize: 14, fontFamily: TYPOGRAPHY.primary.regular, color: '#444' },
  rowTextSelected: { color: COLORS.primary, fontFamily: TYPOGRAPHY.primary.semiBold },
});
