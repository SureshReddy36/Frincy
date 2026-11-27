import React, { useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, Alert } from 'react-native';
import { TextInput, Button, useTheme, Appbar, HelperText, SegmentedButtons, ActivityIndicator } from 'react-native-paper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { transactionService } from '../../src/services/transaction.service';
import { Transaction } from '../../src/database/models';
import { useBusinessStore } from '../../src/store/businessStore';
import { database } from '../../src/database';
import { users } from '../../src/database/schema';
import { eq } from 'drizzle-orm';
import { CustomDatePicker } from '../../src/components/CustomDatePicker';
import { CustomAlert } from '../../src/providers/AlertProvider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';


const txSchema = z.object({
  amount: z.string().refine(val => !isNaN(Number(val)) && Number(val) > 0, { message: 'Enter a valid positive amount' }),
  note: z.string().optional(),
});

export default function EditTransactionScreen() {
  const { id } = useLocalSearchParams();
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeBusinessRole } = useBusinessStore();

  const [transaction, setTransaction] = useState<Transaction | null>(null);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState<string>('INCOME');
  const [date, setDate] = useState<Date>(new Date());
  const [datePickerOpen, setDatePickerOpen] = useState(false);
  const [updaterName, setUpdaterName] = useState<string | null>(null);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setIsReady(true), 350);
    return () => clearTimeout(t);
  }, []);

  const { control, handleSubmit, formState: { errors, isSubmitting }, reset } = useForm({
    resolver: zodResolver(txSchema),
  });

  useEffect(() => {
    const fetchTx = async () => {
      try {
        const record = await transactionService.getById(id as string);
        setTransaction(record);
        setType(record.type);
        setDate(new Date(record.date * 1000)); // Drizzle stores dates as UNIX seconds usually, or timestamps
        reset({
          amount: record.amount.toString(),
          note: record.note || '',
        });
        
        if (record.updatedBy) {
          const u = await database.select().from(users).where(eq(users.id, record.updatedBy)).limit(1);
          if (u.length > 0) setUpdaterName(u[0].name || u[0].email);
        }
      } catch (error) {
        CustomAlert.alert('Error', 'Transaction not found.');
        router.back();
      } finally {
        setLoading(false);
      }
    };
    fetchTx();
  }, [id]);

  const onSubmit = async (data: any) => {
    if (!transaction) return;
    try {
      await transactionService.updateTransaction(transaction.id, {
        amount: Number(data.amount),
        type,
        date: Math.floor(date.getTime() / 1000), // Convert to UNIX seconds
        note: data.note
      });
      router.back();
    } catch (error) {
      console.error('Failed to update transaction', error);
    }
  };

  const handleDelete = () => {
    CustomAlert.alert('Delete', 'Delete this transaction permanently?', [
      { text: 'Cancel', style: 'cancel' },
      { 
        text: 'Delete', 
        style: 'destructive',
        onPress: async () => {
          if (!transaction) return;
          await transactionService.deleteTransaction(transaction.id);
          router.back();
        }
      }
    ]);
  };

  if (loading) {
    return (
      <View style={[styles.center, { backgroundColor: theme.colors.background }]}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  if (!isReady) {
    return <View style={[styles.container, { backgroundColor: theme.colors.background }]} />;
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title="Edit Transaction" subtitle={updaterName ? `Updated by ${updaterName}` : undefined} />
        <Appbar.Action icon="delete" onPress={handleDelete} color={theme.colors.error} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <SegmentedButtons
          value={type}
          onValueChange={setType}
          buttons={[
            { value: 'INCOME', label: 'Income' },
            { value: 'EXPENSE', label: 'Expense' },
          ]}
          style={styles.segmented}
        />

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
                disabled={false}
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

        <Controller
          control={control}
          name="note"
          render={({ field: { onChange, onBlur, value } }) => (
            <View style={styles.inputContainer}>
              <TextInput
                label="Notes (Optional)"
                mode="flat"
                multiline
                numberOfLines={3}
                onBlur={onBlur}
                onChangeText={onChange}
                value={value}
                disabled={false}
                style={{ backgroundColor: 'transparent' }}
              />
            </View>
          )}
        />

        {activeBusinessRole && (
          <>
            <Button 
              mode="contained" 
              onPress={handleSubmit(onSubmit)} 
              loading={isSubmitting}
              style={styles.submitBtn}
            >
              Update Transaction
            </Button>

            <Button 
              mode="outlined" 
              icon="delete-outline"
              textColor={theme.colors.error}
              onPress={handleDelete} 
              style={[styles.submitBtn, { borderColor: theme.colors.error }]}
            >
              Delete Transaction
            </Button>
          </>
        )}
      </ScrollView>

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
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  scrollContent: { padding: 16 },
  inputContainer: { marginBottom: 16 },
  segmented: { marginBottom: 24 },
  dateBtn: { marginBottom: 16, paddingVertical: 8 },
  submitBtn: { marginTop: 16, paddingVertical: 6 }
});
