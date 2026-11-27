import React, { useState } from 'react';
import { View, StyleSheet, ScrollView, FlatList } from 'react-native';
import { Text, TextInput, Button, useTheme, Appbar, HelperText, Searchbar, List, Dialog, Portal, TouchableRipple, Surface } from 'react-native-paper';
import { useRouter, Stack } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { database } from '../../src/database';
import { businesses, businessMembers } from '../../src/database/schema';
import { useAuthStore } from '../../src/store/authStore';
import { useBusinessStore } from '../../src/store/businessStore';
import { businessRepository } from '../../src/repository/business.repository';
import { businessMemberRepository } from '../../src/repository/businessMembers.repository';
import { SyncService } from '../../src/sync/sync.service';
import { CURRENCIES } from '../../src/utils/currency';

function generateId(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

const businessSchema = z.object({
  name: z.string().min(2, 'Business name must be at least 2 characters'),
  currency: z.string().min(3, 'Please select a currency').max(3),
});

type BusinessFormValues = z.infer<typeof businessSchema>;

export default function CreateBusinessScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { user } = useAuthStore();
  const { loadBusinesses, setActiveBusiness } = useBusinessStore();
  const [currencyDialogVisible, setCurrencyDialogVisible] = useState(false);
  const [currencySearch, setCurrencySearch] = useState('');

  const { control, handleSubmit, formState: { errors, isSubmitting }, setValue, watch } = useForm<BusinessFormValues>({
    resolver: zodResolver(businessSchema),
    defaultValues: { name: '', currency: 'INR' }
  });

  const selectedCurrency = watch('currency');
  const selectedCurrencyInfo = CURRENCIES.find(c => c.code === selectedCurrency);

  const filteredCurrencies = CURRENCIES.filter(c => {
    const q = currencySearch.toLowerCase();
    return c.code.toLowerCase().includes(q) || c.name.toLowerCase().includes(q) || c.symbol.includes(currencySearch);
  });

  const onSubmit = async (data: BusinessFormValues) => {
    if (!user) return;
    try {
      const business = await businessRepository.create({
        name: data.name.trim(),
        currency: data.currency.toUpperCase(),
        logoUrl: null,
      });
      
      await businessMemberRepository.create({
        businessId: business.id,
        userId: user.id,
        role: 'OWNER',
      });

      await loadBusinesses(user.id);
      await setActiveBusiness(business.id);
      
      // Trigger sync in background to upload the new business immediately
      SyncService.runSync().catch(console.error);

      router.replace('/(tabs)');
    } catch (error) {
      console.error('Failed to create business', error);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Appbar.Header style={{ backgroundColor: theme.colors.background }}>
        <Appbar.Action 
          icon="close" 
          onPress={() => router.replace('/(tabs)')} 
        />
        <Appbar.Content title="Create Business" />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <Text variant="headlineSmall" style={styles.title}>Let's setup your business!</Text>
        <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>
          Create a new business workspace to start tracking your customers and cash flow.
        </Text>

        <Controller
          control={control}
          name="name"
          render={({ field: { onChange, onBlur, value } }) => (
            <View style={styles.inputContainer}>
              <TextInput
                label="Business Name *"
                mode="flat"
                style={{ backgroundColor: 'transparent' }}
                onBlur={onBlur}
                onChangeText={onChange}
                value={value}
                error={!!errors.name}
              />
              {errors.name && <HelperText type="error">{errors.name.message}</HelperText>}
            </View>
          )}
        />

        <View style={styles.inputContainer}>
          <TextInput
            label="Currency *"
            mode="flat"
            style={{ backgroundColor: 'transparent' }}
            value={selectedCurrencyInfo ? `${selectedCurrencyInfo.symbol}  ${selectedCurrencyInfo.name} (${selectedCurrencyInfo.code})` : selectedCurrency}
            editable={false}
            right={<TextInput.Icon icon="chevron-down" onPress={() => setCurrencyDialogVisible(true)} />}
            onPressIn={() => setCurrencyDialogVisible(true)}
            error={!!errors.currency}
          />
          {errors.currency && <HelperText type="error">{errors.currency.message}</HelperText>}
        </View>

        <Button 
          mode="contained" 
          onPress={handleSubmit(onSubmit)} 
          loading={isSubmitting}
          disabled={isSubmitting}
          style={styles.submitBtn}
        >
          Create Workspace
        </Button>

        <View style={styles.dividerRow}>
          <View style={[styles.dividerLine, { backgroundColor: theme.colors.outlineVariant || 'rgba(0,0,0,0.1)' }]} />
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, paddingHorizontal: 12 }}>OR</Text>
          <View style={[styles.dividerLine, { backgroundColor: theme.colors.outlineVariant || 'rgba(0,0,0,0.1)' }]} />
        </View>

        <Surface style={[styles.joinCard, { backgroundColor: theme.colors.elevation.level1 }]} elevation={1}>
          <Text variant="titleSmall" style={{ fontWeight: 'bold', marginBottom: 4, color: theme.colors.primary }}>
            Joining an existing business or folder?
          </Text>
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginBottom: 12, lineHeight: 18 }}>
            If you were invited by a colleague, enter their invite code or scan their QR code to join immediately.
          </Text>
          <Button
            mode="outlined"
            icon="qrcode-scan"
            onPress={() => router.push('/join')}
          >
            Join with Invite Code / QR
          </Button>
        </Surface>
      </ScrollView>

      <Portal>
        <Dialog visible={currencyDialogVisible} onDismiss={() => { setCurrencyDialogVisible(false); setCurrencySearch(''); }} style={{ maxHeight: '80%' }}>
          <Dialog.Title>Select Currency</Dialog.Title>
          <Dialog.Content style={{ paddingHorizontal: 0 }}>
            <Searchbar
              placeholder="Search currency..."
              value={currencySearch}
              onChangeText={setCurrencySearch}
              style={{ marginHorizontal: 16, marginBottom: 8, elevation: 0 }}
            />
            <FlatList
              data={filteredCurrencies}
              keyExtractor={item => item.code}
              style={{ maxHeight: 350 }}
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                <TouchableRipple
                  onPress={() => {
                    setValue('currency', item.code);
                    setCurrencyDialogVisible(false);
                    setCurrencySearch('');
                  }}
                >
                  <List.Item
                    title={`${item.symbol}  ${item.name}`}
                    description={item.code}
                    left={props => <List.Icon {...props} icon={selectedCurrency === item.code ? 'check-circle' : 'circle-outline'} color={selectedCurrency === item.code ? theme.colors.primary : theme.colors.onSurfaceVariant} />}
                    style={selectedCurrency === item.code ? { backgroundColor: theme.colors.primaryContainer } : undefined}
                  />
                </TouchableRipple>
              )}
              ListEmptyComponent={<Text style={{ padding: 24, textAlign: 'center', color: theme.colors.onSurfaceVariant }}>No currencies found</Text>}
            />
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => { setCurrencyDialogVisible(false); setCurrencySearch(''); }}>Close</Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scrollContent: {
    padding: 24,
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {
    marginBottom: 32,
  },
  inputContainer: {
    marginBottom: 16,
  },
  submitBtn: {
    marginTop: 24,
    paddingVertical: 6,
  },
  dividerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginVertical: 24,
  },
  dividerLine: {
    flex: 1,
    height: 1,
  },
  joinCard: {
    padding: 16,
    borderRadius: 16,
  },
});
