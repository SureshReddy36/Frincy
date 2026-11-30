import React, { useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Modal,
  TouchableWithoutFeedback,
  Keyboard,
} from 'react-native';
import { Button, TextInput, HelperText, SegmentedButtons, Switch, Text, useTheme, IconButton } from 'react-native-paper';
import { CustomDatePicker } from './CustomDatePicker';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { transactionService } from '../services/transaction.service';
import { ledgerRepository } from '../repository/ledger.repository';
import { notificationService } from '../services/notification.service';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../i18n/useTranslation';

const txSchema = z.object({
  amount: z.string().refine(val => !isNaN(Number(val)) && Number(val) > 0, { message: 'Enter a valid positive amount' }),
  note: z.string().optional(),
});

interface AddTransactionDialogProps {
  visible: boolean;
  onDismiss: () => void;
  ledgerId: string;
  initialType: 'INCOME' | 'EXPENSE' | 'GOT' | 'GAVE';
  activeBusinessId: string;
  onSuccess: () => void;
}

export const AddTransactionDialog = ({
  visible,
  onDismiss,
  ledgerId,
  initialType,
  activeBusinessId,
  onSuccess,
}: AddTransactionDialogProps) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const [type, setType] = useState<string>(initialType);
  const [reminderEnabled, setReminderEnabled] = useState(false);
  const [reminderCount, setReminderCount] = useState('1');
  const [reminderUnit, setReminderUnit] = useState<'days' | 'weeks' | 'months'>('days');
  const [date, setDate] = useState<Date>(new Date());
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const showSub = Keyboard.addListener('keyboardDidShow', (e) => {
      setKeyboardHeight(e.endCoordinates.height);
    });
    const hideSub = Keyboard.addListener('keyboardDidHide', () => {
      setKeyboardHeight(0);
    });
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const getReminderDate = () => {
    const count = parseInt(reminderCount, 10);
    if (isNaN(count) || count <= 0) return null;
    const d = new Date(date);
    if (reminderUnit === 'days') {
      d.setDate(d.getDate() + count);
    } else if (reminderUnit === 'weeks') {
      d.setDate(d.getDate() + count * 7);
    } else if (reminderUnit === 'months') {
      d.setMonth(d.getMonth() + count);
    }
    return d;
  };

  const { control, handleSubmit, formState: { errors, isSubmitting }, reset } = useForm({
    resolver: zodResolver(txSchema),
    defaultValues: { amount: '', note: '' },
  });

  React.useEffect(() => {
    if (visible) {
      setType(initialType);
      reset({ amount: '', note: '' });
      setReminderEnabled(false);
      setReminderCount('1');
      setReminderUnit('days');
      setDate(new Date());
    }
  }, [visible, initialType, reset]);

  const onSubmit = async (data: any) => {
    try {
      await transactionService.create({
        ledgerId,
        amount: Number(data.amount),
        type,
        date: Math.floor(date.getTime() / 1000),
        note: data.note,
      });

      if ((type === 'EXPENSE' || type === 'GAVE') && reminderEnabled && activeBusinessId) {
        const dueDate = getReminderDate();
        if (dueDate) {
          const ledger = await ledgerRepository.findById(ledgerId);
          if (ledger?.customerId) {
            await notificationService.addReminder(
              activeBusinessId,
              `Collection due (${data.amount})`,
              dueDate,
              ledger.customerId
            );
          }
        }
      }

      onSuccess();
      onDismiss();
    } catch (error) {
      console.error('Failed to create transaction', error);
    }
  };

  const isGot = type === 'INCOME' || type === 'GOT';
  const title = isGot ? 'You Got ₹' : 'You Gave ₹';
  const accentColor = isGot ? '#1B8755' : '#C62828';

  return (
    <>
      <Modal
        visible={visible}
        transparent
        animationType="slide"
        onRequestClose={onDismiss}
        statusBarTranslucent
      >
        <View style={styles.modalRoot}>
          {/* Dim backdrop — tap to dismiss */}
          <TouchableWithoutFeedback onPress={() => { Keyboard.dismiss(); onDismiss(); }}>
            <View style={styles.backdrop} />
          </TouchableWithoutFeedback>

          {/* Full-height container so KAV (iOS) / keyboardHeight (Android) positions sheet above keyboard */}
          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={[
              styles.kavContainer,
              Platform.OS === 'android' && keyboardHeight > 0 ? { paddingBottom: keyboardHeight } : null,
            ]}
            pointerEvents="box-none"
          >
            <View
              style={[
                styles.sheet,
                {
                  backgroundColor: theme.colors.surface,
                  paddingBottom: Math.max(insets.bottom, 12),
                },
              ]}
            >
              {/* Fixed Header: Title only (Got and Gave are separate modals) */}
              <View style={styles.header}>
                <View style={styles.titleRow}>
                  <Text variant="titleMedium" style={{ color: accentColor, fontWeight: '800', fontSize: 18 }}>
                    {title}
                  </Text>
                  <IconButton
                    icon="close"
                    size={20}
                    onPress={onDismiss}
                    style={{ margin: 0 }}
                  />
                </View>
              </View>

              {/* Scrollable form content */}
              <ScrollView
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                bounces={false}
                overScrollMode="never"
                contentContainerStyle={styles.scrollContent}
              >
                <Controller
                  control={control}
                  name="amount"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <View style={styles.inputContainer}>
                      <TextInput
                        label="Amount (₹) *"
                        mode="flat"
                        keyboardType="decimal-pad"
                        onBlur={onBlur}
                        onChangeText={onChange}
                        value={value}
                        error={!!errors.amount}
                        style={{ fontSize: 24, textAlign: 'center', backgroundColor: 'transparent' }}
                      />
                      {errors.amount && <HelperText type="error">{String(errors.amount.message)}</HelperText>}
                    </View>
                  )}
                />

                <Button
                  mode="outlined"
                  icon="calendar"
                  onPress={() => setDatePickerOpen(true)}
                  style={styles.dateBtn}
                >
                  {date.toLocaleDateString()}
                </Button>

                {(type === 'EXPENSE' || type === 'GAVE') && (
                  <View style={[styles.reminderContainer, { backgroundColor: theme.dark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.03)' }]}>
                    <View style={styles.reminderHeader}>
                      <Text variant="titleSmall" style={{ fontWeight: '600' }}>{t('set_collection_reminder')}</Text>
                      <Switch
                        value={reminderEnabled}
                        onValueChange={setReminderEnabled}
                      />
                    </View>

                    {reminderEnabled && (
                      <View style={styles.reminderConfig}>
                        <View style={styles.numberRow}>
                          <Text variant="bodyMedium" style={{ fontWeight: '500' }}>{t('remind_after')}</Text>
                          <TextInput
                            mode="outlined"
                            keyboardType="number-pad"
                            value={reminderCount}
                            onChangeText={(t) => setReminderCount(t.replace(/\D/g, ''))}
                            style={styles.durationInput}
                            dense
                          />
                        </View>

                        <SegmentedButtons
                          value={reminderUnit}
                          onValueChange={(v) => setReminderUnit(v as 'days' | 'weeks' | 'months')}
                          density="small"
                          buttons={[
                            { value: 'days', label: t('days') },
                            { value: 'weeks', label: t('weeks') },
                            { value: 'months', label: t('months') },
                          ]}
                          style={styles.unitSegmented}
                        />

                        {getReminderDate() && (
                          <Text variant="bodySmall" style={styles.reminderPreviewText}>
                            ⏰ Due on {getReminderDate()!.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                          </Text>
                        )}
                      </View>
                    )}
                  </View>
                )}

                <Controller
                  control={control}
                  name="note"
                  render={({ field: { onChange, onBlur, value } }) => (
                    <View style={styles.inputContainer}>
                      <TextInput
                        label={t('notes_optional')}
                        mode="flat"
                        multiline
                        numberOfLines={2}
                        onBlur={onBlur}
                        onChangeText={onChange}
                        value={value}
                        style={{ backgroundColor: 'transparent' }}
                      />
                    </View>
                  )}
                />
              </ScrollView>

              {/* Action buttons pinned at bottom of sheet above keyboard */}
              <View style={styles.actionButtons}>
                <Button onPress={onDismiss} style={styles.actionBtn} mode="outlined">
                  {t('cancel')}
                </Button>
                <Button
                  mode="contained"
                  onPress={handleSubmit(onSubmit)}
                  loading={isSubmitting}
                  buttonColor={theme.colors.primary}
                  textColor="#000000"
                  style={[styles.actionBtn, { borderRadius: 10 }]}
                >
                  {t('save')}
                </Button>
              </View>
            </View>
          </KeyboardAvoidingView>

          {/* Date Picker rendered inside the Modal window on top of the sheet */}
          <CustomDatePicker
            visible={datePickerOpen}
            onDismiss={() => setDatePickerOpen(false)}
            date={date}
            onConfirm={(d: Date) => {
              setDatePickerOpen(false);
              setDate(d);
            }}
          />
        </View>
      </Modal>
    </>
  );
};

const styles = StyleSheet.create({
  modalRoot: {
    flex: 1,
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  kavContainer: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    elevation: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 12,
  },
  header: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(0,0,0,0.08)',
    paddingBottom: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 8,
    paddingBottom: 4,
  },
  segmentedWrapper: {
    paddingHorizontal: 20,
    paddingTop: 2,
  },
  scrollContent: {
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 8,
  },
  inputContainer: {
    marginBottom: 14,
  },
  segmented: {
    marginBottom: 16,
  },
  dateBtn: {
    marginBottom: 14,
    paddingVertical: 4,
  },
  reminderContainer: {
    marginBottom: 14,
    padding: 12,
    borderRadius: 8,
  },
  reminderHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  reminderConfig: {
    marginTop: 10,
  },
  numberRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  durationInput: {
    width: 90,
    backgroundColor: 'transparent',
  },
  unitSegmented: {
    width: '100%',
  },
  reminderPreviewText: {
    marginTop: 8,
    color: '#6366f1',
    fontWeight: '500',
  },
  actionButtons: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    paddingHorizontal: 20,
    paddingVertical: 10,
    gap: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(0,0,0,0.08)',
  },
  actionBtn: {
    minWidth: 90,
  },
});
