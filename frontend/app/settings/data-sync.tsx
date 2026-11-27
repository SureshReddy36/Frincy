import React from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Appbar, List, Divider, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useSyncStore } from '../../src/store/syncStore';
import { useTranslation } from '../../src/i18n/useTranslation';

export default function DataSyncSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const { status: syncStatus, lastSyncedAt } = useSyncStore();

  const lastSync = lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : t('never');

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={t('cat_data_sync_title')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content}>
        <List.Section>
          <List.Subheader>{t('sync_status')}</List.Subheader>
          <List.Item
            title={t('sync_status')}
            description={`${syncStatus} · ${t('last_synced')}: ${lastSync}`}
            left={(p) => <List.Icon {...p} icon="cloud-sync" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/sync')}
          />
        </List.Section>

        <Divider />

        <List.Section>
          <List.Subheader>{t('reports_center')}</List.Subheader>
          <List.Item
            title={t('reports_center')}
            description={t('reports_center_desc')}
            left={(p) => <List.Icon {...p} icon="chart-bar" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/reports')}
          />
          <List.Item
            title={t('global_search')}
            description={t('global_search_desc')}
            left={(p) => <List.Icon {...p} icon="magnify" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/search')}
          />
        </List.Section>

        <Divider />

        <List.Section>
          <List.Subheader>{t('backup_restore')}</List.Subheader>
          <List.Item
            title={t('import_center')}
            description={t('import_center_desc')}
            left={(p) => <List.Icon {...p} icon="database-import" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/import')}
          />
          <List.Item
            title={t('backup_restore')}
            description={t('backup_restore_desc')}
            left={(p) => <List.Icon {...p} icon="database-sync" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/backup')}
          />
        </List.Section>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 32 },
});

