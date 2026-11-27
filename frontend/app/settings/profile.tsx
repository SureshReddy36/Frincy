import React, { useState, useCallback } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity } from 'react-native';
import { Appbar, useTheme, Avatar, Text, IconButton, TextInput, Button, ActivityIndicator } from 'react-native-paper';
import { useRouter, useFocusEffect, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../../src/store/authStore';
import { useBusinessStore } from '../../src/store/businessStore';
import { database } from '../../src/database';
import { customers, ledgers, products, invoices, users } from '../../src/database/schema';
import { eq, sql } from 'drizzle-orm';
import * as ImagePicker from 'expo-image-picker';
import { Image } from 'expo-image';
import { apiClient } from '../../src/api/client';
import { CustomAlert } from '../../src/providers/AlertProvider';
import { useTranslation } from '../../src/i18n/useTranslation';
import { PrimaryButton } from '../../src/components/PrimaryButton';

export default function ProfileScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { user } = useAuthStore();
  const { businessesList, activeBusinessId } = useBusinessStore();

  const [stats, setStats] = useState({ customers: 0, transactions: 0, products: 0, invoices: 0 });
  const [profileForm, setProfileForm] = useState({ name: user?.name || '', phone: user?.phone || '' });
  const [avatarUrl, setAvatarUrl] = useState<string | null>(user?.avatarUrl || null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const memberSince = React.useMemo(() => {
    const raw = user?.createdAt as any;
    if (!raw) return 'Today';
    let parsed: Date;
    if (typeof raw === 'number') {
      parsed = new Date(raw > 1e11 ? raw : raw * 1000);
    } else if (typeof raw === 'string' && /^\d+$/.test(raw)) {
      const num = Number(raw);
      parsed = new Date(num > 1e11 ? num : num * 1000);
    } else {
      parsed = new Date(raw);
    }
    return isNaN(parsed.getTime()) ? 'Today' : parsed.toLocaleDateString();
  }, [user?.createdAt]);

  useFocusEffect(
    useCallback(() => {
      // Fetch latest user profile from server so avatar/name stay synced across devices
      apiClient.get('/auth/me').then((res) => {
        const fresh = res.data?.data;
        if (fresh && user) {
          useAuthStore.setState({ user: { ...user, ...fresh } as any });
          setAvatarUrl(fresh.avatarUrl || null);
          setProfileForm({ name: fresh.name || '', phone: fresh.phone || '' });
        }
      }).catch(() => {});

      if (activeBusinessId) {
        const loadStats = async () => {
          const custRes = await database.select({ count: sql<number>`count(*)` }).from(customers).where(eq(customers.businessId, activeBusinessId));
          const ledgRes = await database.select({ count: sql<number>`count(*)` }).from(ledgers).where(eq(ledgers.businessId, activeBusinessId));
          const prodRes = await database.select({ count: sql<number>`count(*)` }).from(products).where(eq(products.businessId, activeBusinessId));
          const invRes = await database.select({ count: sql<number>`count(*)` }).from(invoices).where(eq(invoices.businessId, activeBusinessId));

          setStats({
            customers: custRes[0].count,
            transactions: ledgRes[0].count,
            products: prodRes[0].count,
            invoices: invRes[0].count,
          });
        };
        loadStats();
      }
    }, [activeBusinessId])
  );

  const handlePickImage = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.6,
      base64: true,
    });

    if (result.canceled || !result.assets?.[0]?.base64) return;

    setUploadingAvatar(true);
    try {
      const res = await apiClient.post('/auth/profile/avatar', {
        base64: result.assets[0].base64,
        fileName: `avatar_${user?.id}_${Date.now()}.jpg`,
      });
      const updated = res.data?.data;
      if (updated && user) {
        setAvatarUrl(updated.avatarUrl);
        useAuthStore.setState({ user: { ...user, avatarUrl: updated.avatarUrl } as any });
        await database
          .update(users)
          .set({ avatarUrl: updated.avatarUrl, updatedAt: Math.floor(Date.now() / 1000) })
          .where(eq(users.id, user.id));
      }
    } catch (err: any) {
      const msg = err?.response?.data?.message || err?.message || 'Failed to upload profile picture.';
      CustomAlert.alert('Upload Failed', msg);
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setUploadingAvatar(true);
    try {
      await apiClient.delete('/auth/profile/avatar');
      setAvatarUrl(null);
      if (user) {
        useAuthStore.setState({ user: { ...user, avatarUrl: null } as any });
        await database
          .update(users)
          .set({ avatarUrl: null, updatedAt: Math.floor(Date.now() / 1000) })
          .where(eq(users.id, user.id));
      }
    } catch (err: any) {
      CustomAlert.alert('Error', err?.response?.data?.message || 'Failed to remove profile picture.');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async () => {
    if (!user) return;
    setSavingProfile(true);
    try {
      const res = await apiClient.patch('/auth/profile', {
        name: profileForm.name.trim(),
        phone: profileForm.phone.trim() || null,
      });
      const updated = res.data?.data;
      useAuthStore.setState({
        user: {
          ...user,
          name: updated?.name ?? profileForm.name.trim(),
          phone: updated?.phone ?? profileForm.phone.trim(),
          avatarUrl: updated?.avatarUrl ?? avatarUrl,
        } as any,
      });
      await database
        .update(users)
        .set({
          name: profileForm.name.trim(),
          phone: profileForm.phone.trim() || null,
          avatarUrl: updated?.avatarUrl ?? avatarUrl,
          updatedAt: Math.floor(Date.now() / 1000),
        })
        .where(eq(users.id, user.id));
      router.back();
    } catch (err: any) {
      CustomAlert.alert('Error', err?.response?.data?.message || 'Failed to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={t('profile_title')} />
        <PrimaryButton
          onPress={handleSaveProfile}
          loading={savingProfile}
          disabled={savingProfile || uploadingAvatar}
          style={{ marginRight: 8 }}
        >
          {t('save')}
        </PrimaryButton>
      </Appbar.Header>

      <ScrollView contentContainerStyle={{ padding: 16 }}>
        <View style={{ alignItems: 'center', marginBottom: 24 }}>
          <TouchableOpacity onPress={handlePickImage} disabled={uploadingAvatar} style={{ marginBottom: 12 }}>
            {uploadingAvatar ? (
              <View style={[styles.avatarPlaceholder, { backgroundColor: theme.colors.surfaceVariant }]}>
                <ActivityIndicator size="large" />
              </View>
            ) : avatarUrl ? (
              <Image
                source={{ uri: avatarUrl }}
                style={{ width: 100, height: 100, borderRadius: 50 }}
                contentFit="cover"
                cachePolicy="none"
              />
            ) : (
              <Avatar.Text
                size={100}
                label={(user?.name ?? 'U').slice(0, 2).toUpperCase()}
                style={{ backgroundColor: theme.colors.primary }}
                color="#000000"
              />
            )}
            <View style={{ position: 'absolute', bottom: -5, right: -5, backgroundColor: theme.colors.surface, borderRadius: 14, padding: 2, elevation: 2 }}>
              <IconButton icon="camera" size={20} style={{ margin: 0 }} />
            </View>
          </TouchableOpacity>
          {avatarUrl && !uploadingAvatar && (
            <Button mode="text" compact textColor={theme.colors.error} onPress={handleRemoveAvatar}>
              {t('remove_photo')}
            </Button>
          )}
          <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>
            Member since {memberSince}
          </Text>
        </View>

        <TextInput
          label={t('full_name')}
          value={profileForm.name}
          onChangeText={text => setProfileForm(f => ({ ...f, name: text }))}
          mode="outlined"
          style={{ marginBottom: 16 }}
        />
        <TextInput
          label={t('phone_number')}
          value={profileForm.phone}
          onChangeText={text => setProfileForm(f => ({ ...f, phone: text }))}
          mode="outlined"
          keyboardType="phone-pad"
          style={{ marginBottom: 24 }}
        />

        <Text variant="titleMedium" style={{ marginBottom: 16, fontWeight: 'bold' }}>My Statistics</Text>

        <View style={styles.statsContainer}>
          <TouchableOpacity style={[styles.statBox, { backgroundColor: theme.colors.surface }]} onPress={() => router.push('/businesses/settings')}>
            <Text variant="headlineMedium" style={{ color: theme.colors.primary }}>{businessesList.length}</Text>
            <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>Businesses</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.statBox, { backgroundColor: theme.colors.surface }]} onPress={() => router.push('/(tabs)/customers')}>
            <Text variant="headlineMedium" style={{ color: theme.colors.primary }}>{stats.customers}</Text>
            <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>Customers</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.statBox, { backgroundColor: theme.colors.surface }]} onPress={() => router.push('/')}>
            <Text variant="headlineMedium" style={{ color: theme.colors.primary }}>{stats.transactions}</Text>
            <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>Ledgers</Text>
          </TouchableOpacity>

          <TouchableOpacity style={[styles.statBox, { backgroundColor: theme.colors.surface }]} onPress={() => router.push('/')}>
            <Text variant="headlineMedium" style={{ color: theme.colors.primary }}>{stats.products}</Text>
            <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant }}>Products</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  avatarPlaceholder: { width: 100, height: 100, borderRadius: 50, justifyContent: 'center', alignItems: 'center' },
  statsContainer: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  statBox: { width: '48%', padding: 16, borderRadius: 12, alignItems: 'center', elevation: 1 },
});
