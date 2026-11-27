import React from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Appbar, List, Divider, useTheme } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../src/store/authStore';
import { useTranslation } from '../../src/i18n/useTranslation';

export default function AccountSecuritySettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { logout } = useAuthStore();
  const { t } = useTranslation();

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={t('cat_security_title')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content}>
        <List.Section>
          <List.Subheader>{t('cat_security_title')}</List.Subheader>
          <List.Item
            title={t('edit_profile')}
            description={t('edit_profile_desc')}
            left={(p) => <List.Icon {...p} icon="account-edit-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/profile')}
          />
          <List.Item
            title={t('security_settings')}
            description={t('security_settings_desc')}
            left={(p) => <List.Icon {...p} icon="shield-lock-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/security')}
          />
          <List.Item
            title={t('active_sessions')}
            description={t('active_sessions_desc')}
            left={(p) => <List.Icon {...p} icon="devices" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/sessions')}
          />
        </List.Section>

        <Divider />

        <List.Section>
          <List.Item
            title={t('sign_out')}
            left={(p) => <List.Icon {...p} icon="logout" color={theme.colors.error} />}
            titleStyle={{ color: theme.colors.error, fontWeight: '600' }}
            onPress={logout}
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

