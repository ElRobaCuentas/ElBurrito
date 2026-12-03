import React, { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView, Modal, Platform, SectionList, StyleSheet,
  Text, TextInput, TouchableOpacity, TouchableWithoutFeedback, View,
} from 'react-native';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import { COLORS } from '../../../shared/theme/colors';
import { TYPOGRAPHY } from '../../../shared/theme/typography';
import {
  FACULTY_GROUPS,
  FacultyId,
  SelectableFacultyId,
} from '../../../shared/config/avatars';

interface FacultyPickerSheetProps {
  visible: boolean;
  selected: FacultyId | null;
  onSelect: (id: SelectableFacultyId) => void;
  onClose: () => void;
  dark?: boolean;
}

export const FacultyPickerSheet = ({ visible, selected, onSelect, onClose, dark = false }: FacultyPickerSheetProps) => {
  const [query, setQuery] = useState('');
  const surface = dark ? '#1E1E1E' : '#FFF';
  const textColor = dark ? '#FFF' : '#1A1A1A';
  const fieldColor = dark ? '#2A2A2A' : '#F4F4F4';
  const borderColor = dark ? '#333' : '#F0F0F0';
  const sectionColor = dark ? '#9CA3AF' : '#6B7280';

  const sections = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    return FACULTY_GROUPS
      .map(group => ({
        title: group.label,
        data: group.faculties.filter(item =>
          !normalized || item.label.toLowerCase().includes(normalized)),
      }))
      .filter(section => section.data.length > 0);
  }, [query]);

  const choose = (id: SelectableFacultyId) => {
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

          <SectionList
            sections={sections}
            keyExtractor={item => item.id}
            style={styles.list}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            stickySectionHeadersEnabled={false}
            renderSectionHeader={({ section }) => (
              <Text style={[styles.sectionHeader, { color: sectionColor }]}>
                {section.title}
              </Text>
            )}
            renderItem={({ item }) => (
              <TouchableOpacity style={[styles.row, { borderBottomColor: borderColor }]} onPress={() => choose(item.id as SelectableFacultyId)}>
                <Text style={[styles.rowText, selected === item.id && styles.rowTextSelected, { color: textColor }]}>
                  {item.label}
                </Text>
                {selected === item.id && <Icon name="check" size={18} color={COLORS.primary} />}
              </TouchableOpacity>
            )}
            ListEmptyComponent={
              <Text style={[styles.empty, { color: sectionColor }]}>
                No se encontraron facultades
              </Text>
            }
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
  sectionHeader: {
    fontSize: 11,
    fontFamily: TYPOGRAPHY.primary.semiBold,
    letterSpacing: 0.8,
    textTransform: 'uppercase',
    paddingTop: 14,
    paddingBottom: 6,
  },
  row: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: '#F0F0F0',
  },
  rowText: { flex: 1, fontSize: 14, fontFamily: TYPOGRAPHY.primary.regular, color: '#444' },
  rowTextSelected: { color: COLORS.primary, fontFamily: TYPOGRAPHY.primary.semiBold },
  empty: {
    fontSize: 13,
    fontFamily: TYPOGRAPHY.primary.regular,
    textAlign: 'center',
    paddingVertical: 18,
  },
});
