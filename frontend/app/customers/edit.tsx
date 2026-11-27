import React, { useEffect, useState } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { TextInput, Button, useTheme, Appbar, HelperText, Dialog, Portal, IconButton, Avatar, RadioButton, Text } from 'react-native-paper';
import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { customerService } from '../../src/services/customer.service';
import { customerGroupRepository } from '../../src/repository/customerGroup.repository';
import { Customer } from '../../src/database/models';
import { useBusinessStore } from '../../src/store/businessStore';
import { businessRepository } from '../../src/repository/business.repository';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { CustomAlert } from '../../src/providers/AlertProvider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { getDialCodeForCurrency } from '../../src/utils/currency';

const customerSchema = z.object({
  name: z.string().min(2, 'Party name must be at least 2 characters'),
  phone: z.string()
    .max(10, 'Mobile number must be at most 10 digits')
    .refine(val => !val || /^\d{10}$/.test(val), { message: 'Enter a valid 10-digit mobile number' })
    .optional()
    .or(z.literal('')),
  gstin: z.string().optional(),
  address: z.string().optional(),
  groupId: z.string().optional(),
});

type CustomerFormValues = z.infer<typeof customerSchema>;

export default function EditCustomerScreen() {
  const { id } = useLocalSearchParams();
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeBusinessId } = useBusinessStore();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [partyType, setPartyType] = useState<'CUSTOMER' | 'SUPPLIER'>('CUSTOMER');
  const [showOptionalFields, setShowOptionalFields] = useState(false);

  const { control, handleSubmit, formState: { errors, isSubmitting }, reset } = useForm<CustomerFormValues>({
    resolver: zodResolver(customerSchema),
    defaultValues: { name: '', phone: '', gstin: '', address: '', groupId: '' }
  });

  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [logoDialogVisible, setLogoDialogVisible] = useState(false);
  const [businessCurrency, setBusinessCurrency] = useState<string>('INR');

  useEffect(() => {
    const loadCustomerAndBusiness = async () => {
      if (!activeBusinessId) return;
      try {
        const biz = await businessRepository.getBusinessById(activeBusinessId);
        if (biz?.currency) setBusinessCurrency(biz.currency);

        const cust = await customerService.getById(id as string);
        if (!cust) throw new Error('Not found');
        setCustomer(cust);
        setAvatarUrl(cust.avatarUrl || null);

        // Extract 10-digit phone if prefixed with dial code
        let localPhone = cust.phone || '';
        const digits = localPhone.replace(/\D/g, '');
        if (digits.length > 10) {
          localPhone = digits.slice(-10);
        } else {
          localPhone = digits;
        }

        // Parse [SUPPLIER] and GSTIN from address
        let rawAddr = cust.address || '';
        if (rawAddr.includes('[SUPPLIER]')) {
          setPartyType('SUPPLIER');
          rawAddr = rawAddr.replace(/\[SUPPLIER\]/g, '').trim();
        } else {
          setPartyType('CUSTOMER');
        }

        let parsedGstin = '';
        let parsedAddr = rawAddr;
        const gstinMatch = rawAddr.match(/^GSTIN:\s*([^|]+)(?:\|\s*(.*))?$/i);
        if (gstinMatch) {
          parsedGstin = gstinMatch[1].trim();
          parsedAddr = (gstinMatch[2] || '').trim();
        }

        if (parsedGstin || parsedAddr) {
          setShowOptionalFields(true);
        }

        reset({
          name: cust.name,
          phone: localPhone,
          gstin: parsedGstin,
          address: parsedAddr,
          groupId: cust.groupId || '',
        });
      } catch (error) {
        CustomAlert.alert('Error', 'Customer not found.');
        router.back();
      }
    };
    loadCustomerAndBusiness();
  }, [id, activeBusinessId, reset]);

  const handlePickLogo = async (mode: 'camera' | 'gallery') => {
    setLogoDialogVisible(false);
    let result;
    if (mode === 'camera') {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        CustomAlert.alert('Permission Denied', 'Camera permission is required.');
        return;
      }
      result = await ImagePicker.launchCameraAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.5 });
    } else {
      result = await ImagePicker.launchImageLibraryAsync({ allowsEditing: true, aspect: [1, 1], quality: 0.5 });
    }

    if (!result.canceled) {
      setAvatarUrl(result.assets[0].uri);
    }
  };

  const onSubmit = async (data: CustomerFormValues) => {
    try {
      if (!activeBusinessId || !customer) return;

      let formattedPhone = data.phone?.trim() || '';
      if (formattedPhone) {
        const digitsOnly = formattedPhone.replace(/\D/g, '');
        const { dialCode } = getDialCodeForCurrency(businessCurrency);
        if (digitsOnly.length === 10) {
          formattedPhone = `${dialCode}${digitsOnly}`;
        } else if (digitsOnly.length > 10) {
          formattedPhone = `+${digitsOnly}`;
        } else {
          formattedPhone = `${dialCode}${digitsOnly}`;
        }
      }

      let finalGroupId = data.groupId;
      if (!finalGroupId) {
        const uncat = await customerGroupRepository.getOrCreateUncategorized(activeBusinessId);
        finalGroupId = uncat.id;
      }

      let combinedAddress = (data.address || '').trim();
      if (data.gstin && data.gstin.trim()) {
        combinedAddress = `GSTIN: ${data.gstin.trim()}${combinedAddress ? ' | ' + combinedAddress : ''}`;
      }
      if (partyType === 'SUPPLIER') {
        combinedAddress = combinedAddress ? `${combinedAddress} [SUPPLIER]` : '[SUPPLIER]';
      }

      await customerService.updateCustomer(activeBusinessId, customer.id, {
        name: data.name.trim(),
        phone: formattedPhone || null,
        address: combinedAddress || null,
        groupId: finalGroupId,
        avatarUrl,
      });

      router.back();
    } catch (error) {
      console.error('Failed to update customer', error);
      CustomAlert.alert('Error', 'Failed to update customer.');
    }
  };

  if (!activeBusinessId || !customer) return null;

  const headerBg = theme.dark ? theme.colors.surface : theme.colors.primary;
  const headerTextColor = theme.dark ? theme.colors.onSurface : '#FFFFFF';
  const cardBorderColor = theme.dark ? 'rgba(255,255,255,0.15)' : '#E0E0E0';
  const { dialCode, flag } = getDialCodeForCurrency(businessCurrency);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />

      <Appbar.Header style={{ backgroundColor: headerBg, elevation: 0 }} statusBarHeight={insets.top}>
        <Appbar.BackAction color={headerTextColor} onPress={() => router.back()} />
        <Appbar.Content
          title="Edit Party"
          titleStyle={{ color: headerTextColor, fontWeight: '700', fontSize: 18 }}
        />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        {/* Photo Avatar Picker */}
        <View style={styles.avatarContainer}>
          <TouchableOpacity onPress={() => setLogoDialogVisible(true)} activeOpacity={0.8}>
            {avatarUrl ? (
              <Image
                source={{ uri: avatarUrl }}
                style={{ width: 84, height: 84, borderRadius: 42 }}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            ) : (
              <Avatar.Text
                size={84}
                label={customer.name.substring(0, 2).toUpperCase()}
                style={{ backgroundColor: theme.colors.surfaceVariant }}
                color={theme.colors.onSurfaceVariant}
              />
            )}
            <View style={[styles.avatarBadge, { backgroundColor: theme.colors.primary }]}>
              <IconButton icon="camera" size={16} iconColor="#FFFFFF" style={{ margin: 0 }} />
            </View>
          </TouchableOpacity>
        </View>

        {/* Party Name Input */}
        <Controller
          control={control}
          name="name"
          render={({ field: { onChange, onBlur, value } }) => (
            <View style={styles.inputContainer}>
              <TextInput
                placeholder="Party name"
                mode="outlined"
                outlineColor={cardBorderColor}
                activeOutlineColor={theme.colors.primary}
                textColor={theme.colors.onSurface}
                style={[styles.input, { backgroundColor: theme.colors.surface }]}
                onBlur={onBlur}
                onChangeText={onChange}
                value={value}
                error={!!errors.name}
              />
              {errors.name && (
                <HelperText type="error" visible={!!errors.name}>
                  {errors.name.message}
                </HelperText>
              )}
            </View>
          )}
        />

        {/* Mobile Number Row with Currency-based Dial Code */}
        <Controller
          control={control}
          name="phone"
          render={({ field: { onChange, onBlur, value } }) => (
            <View style={styles.inputContainer}>
              <View style={styles.phoneRow}>
                <View
                  style={[
                    styles.countryCodeBox,
                    {
                      borderColor: cardBorderColor,
                      backgroundColor: theme.colors.surface,
                    },
                  ]}
                >
                  <Text style={styles.flagEmoji}>{flag}</Text>
                  <Text style={[styles.countryCodeText, { color: theme.colors.onSurface }]}>
                    {dialCode}
                  </Text>
                </View>

                <TextInput
                  placeholder="Mobile Number"
                  mode="outlined"
                  outlineColor={cardBorderColor}
                  activeOutlineColor={theme.colors.primary}
                  textColor={theme.colors.onSurface}
                  style={[styles.phoneInput, { backgroundColor: theme.colors.surface }]}
                  keyboardType="phone-pad"
                  maxLength={10}
                  onBlur={onBlur}
                  onChangeText={(text) => {
                    const digits = text.replace(/\D/g, '');
                    onChange(digits);
                  }}
                  value={value}
                  error={!!errors.phone}
                />
              </View>
              {errors.phone && (
                <HelperText type="error" visible={!!errors.phone}>
                  {errors.phone.message}
                </HelperText>
              )}
            </View>
          )}
        />

        {/* "Who are they? Customer / Supplier" Radio Group */}
        <View style={styles.radioGroupContainer}>
          <Text style={[styles.radioGroupLabel, { color: theme.colors.onSurfaceVariant }]}>
            Who are they?
          </Text>

          <View style={styles.radioOptionsRow}>
            <TouchableOpacity
              style={styles.radioOption}
              activeOpacity={0.7}
              onPress={() => setPartyType('CUSTOMER')}
            >
              <RadioButton
                value="CUSTOMER"
                status={partyType === 'CUSTOMER' ? 'checked' : 'unchecked'}
                onPress={() => setPartyType('CUSTOMER')}
                color={theme.colors.primary}
              />
              <Text
                style={[
                  styles.radioLabel,
                  {
                    color: theme.colors.onSurface,
                    fontWeight: partyType === 'CUSTOMER' ? '600' : '400',
                  },
                ]}
              >
                Customer
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.radioOption}
              activeOpacity={0.7}
              onPress={() => setPartyType('SUPPLIER')}
            >
              <RadioButton
                value="SUPPLIER"
                status={partyType === 'SUPPLIER' ? 'checked' : 'unchecked'}
                onPress={() => setPartyType('SUPPLIER')}
                color={theme.colors.primary}
              />
              <Text
                style={[
                  styles.radioLabel,
                  {
                    color: theme.colors.onSurface,
                    fontWeight: partyType === 'SUPPLIER' ? '600' : '400',
                  },
                ]}
              >
                Supplier
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Collapsible "+ ADD GSTIN & ADDRESS (OPTIONAL)" Link */}
        <TouchableOpacity
          style={styles.optionalToggle}
          onPress={() => setShowOptionalFields(!showOptionalFields)}
          activeOpacity={0.7}
        >
          <Text style={[styles.optionalToggleText, { color: theme.colors.primary }]}>
            {showOptionalFields ? '− HIDE GSTIN & ADDRESS' : '+ ADD GSTIN & ADDRESS (OPTIONAL)'}
          </Text>
        </TouchableOpacity>

        {showOptionalFields && (
          <View style={styles.optionalSection}>
            <Controller
              control={control}
              name="gstin"
              render={({ field: { onChange, onBlur, value } }) => (
                <View style={styles.inputContainer}>
                  <TextInput
                    placeholder="GSTIN (Optional)"
                    mode="outlined"
                    autoCapitalize="characters"
                    outlineColor={cardBorderColor}
                    activeOutlineColor={theme.colors.primary}
                    textColor={theme.colors.onSurface}
                    style={[styles.input, { backgroundColor: theme.colors.surface }]}
                    onBlur={onBlur}
                    onChangeText={onChange}
                    value={value}
                  />
                </View>
              )}
            />

            <Controller
              control={control}
              name="address"
              render={({ field: { onChange, onBlur, value } }) => (
                <View style={styles.inputContainer}>
                  <TextInput
                    placeholder="Flat / Building / Street Address (Optional)"
                    mode="outlined"
                    multiline
                    numberOfLines={3}
                    outlineColor={cardBorderColor}
                    activeOutlineColor={theme.colors.primary}
                    textColor={theme.colors.onSurface}
                    style={[styles.input, { backgroundColor: theme.colors.surface }]}
                    onBlur={onBlur}
                    onChangeText={onChange}
                    value={value}
                  />
                </View>
              )}
            />
          </View>
        )}
      </ScrollView>

      {/* Persistent Bottom UPDATE CUSTOMER Button */}
      <View style={[styles.bottomBar, { backgroundColor: theme.colors.background, borderTopColor: cardBorderColor, paddingBottom: Math.max(insets.bottom, 16) }]}>
        <Button
          mode="contained"
          onPress={handleSubmit(onSubmit)}
          loading={isSubmitting}
          disabled={isSubmitting}
          style={[styles.submitBtn, { backgroundColor: theme.colors.primary }]}
          labelStyle={[styles.submitBtnLabel, { color: theme.colors.onPrimary }]}
        >
          UPDATE CUSTOMER
        </Button>
      </View>

      <Portal>
        <Dialog
          visible={logoDialogVisible}
          onDismiss={() => setLogoDialogVisible(false)}
          style={{ backgroundColor: theme.colors.surface }}
        >
          <Dialog.Title style={{ color: theme.colors.onSurface }}>Update Profile Picture</Dialog.Title>
          <Dialog.Content>
            <Button
              icon="camera"
              onPress={() => handlePickLogo('camera')}
              textColor={theme.colors.onSurface}
              style={{ marginVertical: 4, justifyContent: 'flex-start' }}
            >
              Take Photo
            </Button>
            <Button
              icon="image"
              onPress={() => handlePickLogo('gallery')}
              textColor={theme.colors.onSurface}
              style={{ marginVertical: 4, justifyContent: 'flex-start' }}
            >
              Choose from Gallery
            </Button>
            {avatarUrl && (
              <Button
                icon="delete"
                textColor={theme.colors.error}
                onPress={() => {
                  setAvatarUrl(null);
                  setLogoDialogVisible(false);
                }}
                style={{ marginVertical: 4, justifyContent: 'flex-start' }}
              >
                Remove Picture
              </Button>
            )}
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setLogoDialogVisible(false)} textColor={theme.colors.primary}>
              Cancel
            </Button>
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
    padding: 16,
    paddingBottom: 110,
  },
  avatarContainer: {
    alignItems: 'center',
    marginVertical: 16,
  },
  avatarBadge: {
    position: 'absolute',
    bottom: -4,
    right: -4,
    borderRadius: 16,
    width: 32,
    height: 32,
    justifyContent: 'center',
    alignItems: 'center',
    elevation: 3,
  },
  inputContainer: {
    marginBottom: 14,
  },
  input: {
    fontSize: 16,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  countryCodeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    height: 56,
    borderWidth: 1,
    borderRadius: 4,
    gap: 6,
  },
  flagEmoji: {
    fontSize: 18,
  },
  countryCodeText: {
    fontSize: 16,
    fontWeight: '600',
  },
  phoneInput: {
    flex: 1,
    fontSize: 16,
  },
  radioGroupContainer: {
    marginVertical: 10,
  },
  radioGroupLabel: {
    fontSize: 14,
    marginBottom: 6,
  },
  radioOptionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
  },
  radioOption: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  radioLabel: {
    fontSize: 15,
    marginLeft: 4,
  },
  optionalToggle: {
    marginVertical: 14,
    paddingVertical: 6,
  },
  optionalToggleText: {
    fontSize: 14,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  optionalSection: {
    marginTop: 4,
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    padding: 16,
    borderTopWidth: 1,
  },
  submitBtn: {
    borderRadius: 6,
    paddingVertical: 6,
  },
  submitBtnLabel: {
    fontWeight: '700',
    fontSize: 15,
    letterSpacing: 0.8,
  },
});
