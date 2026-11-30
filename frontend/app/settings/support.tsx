import React, { useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Appbar, List, Divider, useTheme, ActivityIndicator } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useTranslation } from '../../src/i18n/useTranslation';
import { CustomAlert } from '../../src/providers/AlertProvider';

export default function SupportSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const [isCheckingUpdate, setIsCheckingUpdate] = useState(false);

  const handleCheckUpdate = async () => {
    setIsCheckingUpdate(true);
    try {
      let Updates: any;
      try {
        Updates = require('expo-updates');
      } catch {
        // Module not available — show "up to date" rather than an error
        CustomAlert.alert(t('up_to_date'), 'You are running Frincy v1.0.0.');
        return;
      }
      // isEnabled is false when OTA updates are not configured (e.g. dev / preview builds)
      if (!Updates?.isEnabled) {
        CustomAlert.alert(t('up_to_date'), 'You are running Frincy v1.0.0.');
        return;
      }
      let update: any;
      try {
        update = await Updates.checkForUpdateAsync();
      } catch (checkErr: any) {
        // checkForUpdateAsync rejects when updates channel is not configured;
        // treat gracefully instead of surfacing a scary error.
        const msg: string = checkErr?.message ?? '';
        if (
          msg.includes('not supported') ||
          msg.includes('not enabled') ||
          msg.includes('not configured') ||
          msg.includes('rejected')
        ) {
          CustomAlert.alert(t('up_to_date'), 'You are running Frincy v1.0.0.');
          return;
        }
        throw checkErr;
      }
      if (update.isAvailable) {
        CustomAlert.alert(t('update_available'), t('update_available_msg'), [
          { text: t('cancel'), style: 'cancel' },
          {
            text: t('update'),
            onPress: async () => {
              await Updates.fetchUpdateAsync();
              await Updates.reloadAsync();
            },
          },
        ]);
      } else {
        CustomAlert.alert(t('up_to_date'), t('up_to_date_msg'));
      }
    } catch (e: any) {
      CustomAlert.alert(t('error'), e.message || 'Could not check for updates.');
    } finally {
      setIsCheckingUpdate(false);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={t('cat_about_title')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content}>
        <List.Section>
          <List.Subheader>{t('cat_about_title')}</List.Subheader>
          <List.Item
            title={t('about_frincy')}
            description="Version 1.0.0"
            left={(p) => <List.Icon {...p} icon="information-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/about')}
          />
          <List.Item
            title={t('check_for_updates')}
            description={t('check_for_updates_desc')}
            left={(p) => <List.Icon {...p} icon="cloud-download" color={theme.colors.primary} />}
            right={() => (isCheckingUpdate ? <ActivityIndicator size="small" /> : null)}
            onPress={handleCheckUpdate}
          />
        </List.Section>

        <Divider />

        <List.Section>
          <List.Item
            title={t('privacy_policy')}
            left={(p) => <List.Icon {...p} icon="shield-account-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/privacy')}
          />
          <List.Item
            title={t('terms_of_service')}
            left={(p) => <List.Icon {...p} icon="file-document-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/terms')}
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
