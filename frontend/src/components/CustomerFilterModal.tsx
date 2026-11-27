import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity, ScrollView, Modal, Pressable } from 'react-native';
import { Text, useTheme, Button, RadioButton } from 'react-native-paper';

export type FilterType = 'All' | 'You will get' | 'You will give' | 'Settled' | 'Due Today' | 'Upcoming' | 'No Due Date';
export type SortType = 'Most Recent' | 'Highest Amount' | 'By Name (A-Z)' | 'Oldest' | 'Least Amount';

interface Props {
  visible: boolean;
  onDismiss: () => void;
  activeFilter: FilterType;
  activeSort: SortType;
  onApply: (filter: FilterType, sort: SortType) => void;
}

const FILTER_OPTIONS: FilterType[] = [
  'All',
  'You will get',
  'You will give',
  'Settled',
  'Due Today',
  'Upcoming',
  'No Due Date',
];

const SORT_OPTIONS: SortType[] = [
  'Most Recent',
  'Highest Amount',
  'By Name (A-Z)',
  'Oldest',
  'Least Amount',
];

export const CustomerFilterModal = ({
  visible,
  onDismiss,
  activeFilter: initialFilter,
  activeSort: initialSort,
  onApply,
}: Props) => {
  const theme = useTheme();
  const [selectedFilter, setSelectedFilter] = useState<FilterType>(initialFilter);
  const [selectedSort, setSelectedSort] = useState<SortType>(initialSort);

  React.useEffect(() => {
    if (visible) {
      setSelectedFilter(initialFilter);
      setSelectedSort(initialSort);
    }
  }, [visible, initialFilter, initialSort]);

  const handleApply = () => {
    onApply(selectedFilter, selectedSort);
    onDismiss();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onDismiss}
    >
      <Pressable style={styles.backdrop} onPress={onDismiss}>
        <Pressable 
          style={[styles.sheetContainer, { backgroundColor: theme.colors.surface }]} 
          onPress={(e) => e.stopPropagation()}
        >
          {/* Sheet Handle */}
          <View style={styles.handleBar} />

          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            {/* Filter by Section */}
            <Text variant="titleMedium" style={[styles.sectionTitle, { color: theme.colors.onSurface }]}>
              Filter by
            </Text>

            <View style={styles.chipsContainer}>
              {FILTER_OPTIONS.map((filter) => {
                const isSelected = selectedFilter === filter;
                return (
                  <TouchableOpacity
                    key={filter}
                    activeOpacity={0.7}
                    onPress={() => setSelectedFilter(filter)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: isSelected
                          ? (theme.dark ? 'rgba(56, 189, 248, 0.15)' : '#e0f2fe')
                          : (theme.dark ? 'rgba(255, 255, 255, 0.05)' : '#ffffff'),
                        borderColor: isSelected
                          ? theme.colors.primary
                          : (theme.dark ? 'rgba(255, 255, 255, 0.15)' : '#cbd5e1'),
                      },
                    ]}
                  >
                    <Text
                      variant="bodyMedium"
                      style={[
                        styles.chipText,
                        {
                          color: isSelected
                            ? theme.colors.primary
                            : theme.colors.onSurfaceVariant,
                          fontWeight: isSelected ? '700' : '400',
                        },
                      ]}
                    >
                      {filter}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Sort by Section */}
            <Text variant="titleMedium" style={[styles.sectionTitle, { color: theme.colors.onSurface, marginTop: 24 }]}>
              Sort by
            </Text>

            <RadioButton.Group
              onValueChange={(value) => setSelectedSort(value as SortType)}
              value={selectedSort}
            >
              {SORT_OPTIONS.map((sort) => {
                const isSelected = selectedSort === sort;
                return (
                  <TouchableOpacity
                    key={sort}
                    activeOpacity={0.7}
                    onPress={() => setSelectedSort(sort)}
                    style={styles.sortRow}
                  >
                    <Text
                      variant="bodyLarge"
                      style={[
                        styles.sortLabel,
                        {
                          color: isSelected ? theme.colors.primary : theme.colors.onSurface,
                          fontWeight: isSelected ? '600' : '400',
                        },
                      ]}
                    >
                      {sort}
                    </Text>
                    <RadioButton.Android
                      value={sort}
                      color={theme.colors.primary}
                      uncheckedColor={theme.colors.onSurfaceVariant}
                    />
                  </TouchableOpacity>
                );
              })}
            </RadioButton.Group>
          </ScrollView>

          {/* Bottom Action Button */}
          <View style={[styles.footer, { borderTopColor: theme.dark ? 'rgba(255, 255, 255, 0.08)' : '#f1f5f9' }]}>
            <Button
              mode="contained"
              buttonColor={theme.colors.primary}
              textColor={theme.colors.onPrimary}
              onPress={handleApply}
              style={styles.applyButton}
              contentStyle={{ height: 48 }}
              labelStyle={{ fontWeight: '700', fontSize: 16 }}
            >
              VIEW RESULT
            </Button>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  sheetContainer: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '85%',
    minHeight: '60%',
    paddingTop: 12,
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(156, 163, 175, 0.4)',
    alignSelf: 'center',
    marginBottom: 16,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  sectionTitle: {
    fontWeight: '700',
    fontSize: 17,
    marginBottom: 12,
  },
  chipsContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 14,
  },
  sortRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
  },
  sortLabel: {
    fontSize: 15,
  },
  footer: {
    padding: 16,
    borderTopWidth: 1,
  },
  applyButton: {
    borderRadius: 10,
  },
});

