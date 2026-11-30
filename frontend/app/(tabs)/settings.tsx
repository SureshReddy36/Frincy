import React, { useEffect, useState, useCallback } from 'react';
import { View, StyleSheet, ScrollView, TouchableOpacity, Alert, TextInput as RNTextInput, Keyboard, RefreshControl } from 'react-native';
import { Appbar, List, Switch, useTheme, Divider, Avatar, Text, Surface, IconButton, Dialog, Portal, TextInput, Button, Searchbar, ActivityIndicator } from 'react-native-paper';
import { useRouter, useFocusEffect } from 'expo-router';
import { useAppStore } from '../../src/store';
import { useAuthStore } from '../../src/store/authStore';
import { useSyncStore } from '../../src/store/syncStore';
import { useBusinessStore } from '../../src/store/businessStore';
import { database } from '../../src/database';
import { customers, ledgers, products, invoices, syncQueue } from '../../src/database/schema';
import { eq, sql } from 'drizzle-orm';
import * as ImagePicker from 'expo-image-picker';
import { CustomAlert } from '../../src/providers/AlertProvider';
import { invitationRepository } from '../../src/repository/invitation.repository';
import { businessMemberService } from '../../src/services/businessMembers.service';
import { Invitation } from '../../src/database/models';
import { SyncService } from '../../src/sync/sync.service';
import { useTranslation } from '../../src/i18n/useTranslation';
import { PrimaryButton } from '../../src/components/PrimaryButton';
import { UserAvatar } from '../../src/components/UserAvatar';
import { apiClient } from '../../src/api/client';

export default function SettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { t, languageLabel } = useTranslation();
  const { isDarkMode, activeTheme, setTheme } = useAppStore();
  const { user, logout } = useAuthStore();
  const { status: syncStatus, lastSyncedAt } = useSyncStore();
  const { businessesList, activeBusinessId, activeBusinessRole, setActiveBusiness } = useBusinessStore();

  const [pendingInvitations, setPendingInvitations] = useState<Invitation[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [isReady, setIsReady] = useState(false);

  useEffect(() => {
    const task = setTimeout(() => {
      setIsReady(true);
    }, 0);
    return () => clearTimeout(task);
  }, []);

  useFocusEffect(
    useCallback(() => {
      useBusinessStore.getState().refreshRole();
      const currentUser = useAuthStore.getState().user;
      if (currentUser) {
        invitationRepository.getPendingForUser(currentUser.email ?? null, currentUser.phone ?? null)
          .then(setPendingInvitations)
          .catch(console.error);
        apiClient.get('/auth/me').then((res) => {
          const fresh = res.data?.data;
          if (fresh) {
            useAuthStore.getState().updateUser(fresh);
          }
        }).catch(() => {});
      }
    }, [user?.id])
  );

  const resetAndSync = useCallback(async () => {
    setRefreshing(true);
    try {
      // Reset all stuck/failed sync queue items — clears retry backoff so they get re-pushed
      await database.update(syncQueue).set({
        retryCount: 0,
        nextRetryAt: null,
        lastError: null,
      });

      // Run a full sync — push all pending local changes, then pull everything
      await SyncService.runSync({ forceFullSync: true });

      if (user) {
        const invites = await invitationRepository.getPendingForUser(user.email ?? null, user.phone ?? null);
        setPendingInvitations(invites);
      }
    } catch (error) {
      console.error('Failed to reset and sync', error);
    } finally {
      setRefreshing(false);
    }
  }, [user]);

  const onRefresh = resetAndSync;

  const handleAcceptInvite = async (invitation: Invitation) => {
    if (!user) return;
    try {
      await businessMemberService.acceptInvitation(invitation, user.id);
      setPendingInvitations(prev => prev.filter(i => i.id !== invitation.id));
      
      CustomAlert.alert('Success', 'Invitation accepted! Syncing business data...');
      
      // Push the acceptance to the server and pull the new business data
      const SyncService = require('../../src/sync/sync.service').SyncService;
      await SyncService.runSync({ forceFullSync: true });
      
      await useBusinessStore.getState().loadBusinesses(user.id);
    } catch (e: any) {
      CustomAlert.alert('Error', e.message || 'Failed to accept invitation');
    }
  };

  const handleDeclineInvite = async (invitation: Invitation) => {
    try {
      await businessMemberService.declineInvitation(invitation.id);
      setPendingInvitations(prev => prev.filter(i => i.id !== invitation.id));
      CustomAlert.alert('Success', 'Invitation declined.');
      
      const SyncService = require('../../src/sync/sync.service').SyncService;
      SyncService.runSync().catch(console.error); // Run in background
    } catch (e: any) {
      CustomAlert.alert('Error', e.message || 'Failed to decline invitation');
    }
  };

  const [isSwitcherVisible, setSwitcherVisible] = useState(false);
  const [themeDialogVisible, setThemeDialogVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchVisible, setSearchVisible] = useState(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);

  const showItem = (title: string, desc?: string) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return title.toLowerCase().includes(q) || (desc && desc.toLowerCase().includes(q));
  };

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    try {
      let Updates: any;
      try { Updates = require('expo-updates'); } catch (e) { throw new Error('Updates not supported in this environment'); }
      if (!Updates?.isEnabled) {
        CustomAlert.alert('Up to Date', 'You are running Frincy v1.0.0.');
        return;
      }
      const update = await Updates.checkForUpdateAsync();
      if (update.isAvailable) {
        CustomAlert.alert(
          'Update Available',
          'A new version is available. Install now?',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Update', onPress: async () => { await Updates.fetchUpdateAsync(); await Updates.reloadAsync(); } }
          ]
        );
      } else {
        CustomAlert.alert('Up to Date', 'You are running the latest version.');
      }
    } catch (e: any) {
      CustomAlert.alert('Error', e.message || 'Could not check for updates.');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  const lastSync = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleString()
    : 'Never';

  const activeBusiness = businessesList.find(b => b.id === activeBusinessId);

  if (!isReady) {
    return <View style={[styles.container, { backgroundColor: theme.colors.background }]} />;
  }

  const trimmedQuery = searchQuery.trim().toLowerCase();
  const allSearchItems = [
    { title: t('edit_profile'), desc: t('edit_profile_desc'), icon: 'account-edit-outline', route: '/settings/profile' },
    { title: t('business_settings'), desc: t('business_settings_desc'), icon: 'domain', route: '/businesses/settings' },
    { title: t('join_shared_folder'), desc: t('join_shared_folder_desc'), icon: 'folder-account-outline', route: '/join' },
    { title: t('language'), desc: languageLabel, icon: 'translate', route: '/settings/preferences' },
    { title: t('theme'), desc: activeTheme, icon: 'palette-outline', route: '/settings/preferences' },
    { title: t('notifications'), desc: t('notifications_desc'), icon: 'bell-outline', route: '/settings/notifications' },
    { title: t('sync_status'), desc: `${syncStatus} · ${lastSync}`, icon: 'cloud-sync', route: '/settings/sync' },
    { title: t('reports_center'), desc: t('reports_center_desc'), icon: 'chart-bar', route: '/reports' },
    { title: t('global_search'), desc: t('global_search_desc'), icon: 'magnify', route: '/search' },
    { title: t('import_center'), desc: t('import_center_desc'), icon: 'database-import', route: '/settings/import' },
    { title: t('backup_restore'), desc: t('backup_restore_desc'), icon: 'database-sync', route: '/settings/backup' },
    { title: t('security_settings'), desc: t('security_settings_desc'), icon: 'shield-lock-outline', route: '/settings/security' },
    { title: t('active_sessions'), desc: t('active_sessions_desc'), icon: 'devices', route: '/settings/sessions' },
    { title: t('about_frincy'), desc: 'Version 1.0.0', icon: 'information-outline', route: '/settings/about' },
    { title: t('privacy_policy'), desc: t('cat_about_title'), icon: 'shield-account-outline', route: '/settings/privacy' },
    { title: t('terms_of_service'), desc: t('cat_about_title'), icon: 'file-document-outline', route: '/settings/terms' },
  ];

  const categories = [
    {
      key: 'business',
      title: t('cat_business_title'),
      description: t('cat_business_desc'),
      icon: 'domain',
      route: '/settings/business-team',
    },
    {
      key: 'preferences',
      title: t('cat_preferences_title'),
      description: t('cat_preferences_desc'),
      icon: 'tune',
      route: '/settings/preferences',
    },
    {
      key: 'data-sync',
      title: t('cat_data_sync_title'),
      description: t('cat_data_sync_desc'),
      icon: 'database-sync-outline',
      route: '/settings/data-sync',
    },
    {
      key: 'security',
      title: t('cat_security_title'),
      description: t('cat_security_desc'),
      icon: 'shield-lock-outline',
      route: '/settings/account-security',
    },
    {
      key: 'about',
      title: t('cat_about_title'),
      description: t('cat_about_desc'),
      icon: 'information-outline',
      route: '/settings/support',
    },
  ];

  const filteredSearchItems = trimmedQuery
    ? allSearchItems.filter(
        (item) =>
          item.title.toLowerCase().includes(trimmedQuery) ||
          item.desc.toLowerCase().includes(trimmedQuery)
      )
    : [];

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.background, elevation: 0 }}>
        {searchVisible ? (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 }}>
            <RNTextInput
              autoFocus
              placeholder={t('search_settings_placeholder')}
              placeholderTextColor={theme.colors.onSurfaceVariant}
              value={searchQuery}
              onChangeText={setSearchQuery}
              style={{ flex: 1, fontSize: 16, paddingHorizontal: 8, paddingVertical: 8, color: theme.colors.onSurface }}
            />
            <IconButton
              icon="close"
              size={20}
              onPress={() => { setSearchVisible(false); setSearchQuery(''); Keyboard.dismiss(); }}
            />
          </View>
        ) : (
          <>
            <Appbar.Content title={t('settings_title')} style={{ paddingLeft: 16 }} />
            <Appbar.Action icon="magnify" onPress={() => setSearchVisible(true)} />
          </>
        )}
      </Appbar.Header>

      <ScrollView
        contentContainerStyle={{ paddingBottom: 100 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />
        }
      >
        {/* ── Profile Card ─────────────────────────────────────────────────── */}
        {user && (
          <Surface elevation={1} style={[styles.card, { backgroundColor: theme.colors.surface }]}>
            <List.Item
              title={user.name ?? 'User'}
              description={
                user.email?.endsWith('@phone.frincy.app')
                  ? user.phone || user.email.replace('@phone.frincy.app', '')
                  : `${user.email} ${user.phone ? `• ${user.phone}` : ''}`
              }
              left={() => (
                <TouchableOpacity onPress={() => (router as any).push('/settings/profile')}>
                  <UserAvatar
                    uri={user.avatarUrl}
                    name={user.name}
                    size={50}
                    style={{ marginLeft: 8 }}
                  />
                </TouchableOpacity>
              )}
              right={(p) => <List.Icon {...p} icon="chevron-right" />}
              onPress={() => (router as any).push('/settings/profile')}
            />
          </Surface>
        )}

        {/* ── Pending Invitations ──────────────────────────────────────────── */}
        {pendingInvitations.length > 0 && (
          <Surface elevation={1} style={[styles.card, { backgroundColor: theme.colors.surface }]}>
            <List.Section style={{ marginVertical: 0 }}>
              <List.Subheader>{t('pending_invitations')}</List.Subheader>
              {pendingInvitations.map((inv) => (
                <List.Item
                  key={inv.id}
                  title={t('business_invitation')}
                  description={`${t('role_label')}: ${inv.role}`}
                  left={(p) => <List.Icon {...p} icon="email-receive" color={theme.colors.primary} />}
                  right={(p) => (
                    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                      <IconButton {...p} icon="check" iconColor={theme.colors.primary} onPress={() => handleAcceptInvite(inv)} />
                      <IconButton {...p} icon="close" iconColor={theme.colors.error} onPress={() => handleDeclineInvite(inv)} />
                    </View>
                  )}
                />
              ))}
            </List.Section>
          </Surface>
        )}

        {/* ── Search Results or Settings Folder Categories ─────────────────── */}
        {trimmedQuery ? (
          <View style={styles.categoryList}>
            {filteredSearchItems.map((item) => (
              <Surface
                key={`${item.route}-${item.title}`}
                elevation={1}
                style={[styles.folderCard, { backgroundColor: theme.colors.surface }]}
              >
                <List.Item
                  title={item.title}
                  description={item.desc}
                  left={(p) => <List.Icon {...p} icon={item.icon} color={theme.colors.primary} />}
                  right={(p) => <List.Icon {...p} icon="chevron-right" />}
                  onPress={() => (router as any).push(item.route)}
                />
              </Surface>
            ))}
          </View>
        ) : (
          <View style={styles.categoryList}>
            {categories.map((cat) => (
              <TouchableOpacity
                key={cat.key}
                activeOpacity={0.75}
                onPress={() => (router as any).push(cat.route)}
              >
                <Surface elevation={1} style={[styles.folderCard, { backgroundColor: theme.colors.surface }]}>
                  <View style={styles.folderRow}>
                    <View style={[styles.folderIconBox, { backgroundColor: theme.colors.primaryContainer }]}>
                      <List.Icon icon={cat.icon} color={theme.colors.onPrimaryContainer} style={{ margin: 0 }} />
                    </View>
                    <View style={styles.folderText}>
                      <Text variant="titleMedium" style={{ fontWeight: '600', color: theme.colors.onSurface }}>
                        {cat.title}
                      </Text>
                      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 2 }}>
                        {cat.description}
                      </Text>
                    </View>
                    <List.Icon icon="chevron-right" color={theme.colors.onSurfaceVariant} style={{ margin: 0 }} />
                  </View>
                </Surface>
              </TouchableOpacity>
            ))}
          </View>
        )}

        <View style={{ height: 32 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  card: {
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 14,
    overflow: 'hidden',
  },
  categoryList: {
    paddingHorizontal: 16,
    paddingTop: 14,
    gap: 10,
  },
  folderCard: {
    borderRadius: 14,
    overflow: 'hidden',
  },
  folderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    gap: 14,
  },
  folderIconBox: {
    width: 44,
    height: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  folderText: {
    flex: 1,
  },
});
