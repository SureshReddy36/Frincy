import React, { useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Appbar, List, Divider, useTheme, Dialog, Portal, Avatar, Button, Text } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useBusinessStore } from '../../src/store/businessStore';
import { useTranslation } from '../../src/i18n/useTranslation';
import { PrimaryButton } from '../../src/components/PrimaryButton';

export default function BusinessTeamSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const { businessesList, activeBusinessId, activeBusinessRole, setActiveBusiness } = useBusinessStore();
  const [isSwitcherVisible, setSwitcherVisible] = useState(false);

  const activeBusiness = businessesList.find((b) => b.id === activeBusinessId);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={t('cat_business_title')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content}>
        {activeBusiness && (
          <List.Section>
            <List.Subheader>{t('switch_workspace')}</List.Subheader>
            <List.Item
              title={activeBusiness.name}
              description={`${t('role_label')}: ${activeBusinessRole || 'Unknown'}`}
              left={() => (
                <Avatar.Text
                  size={40}
                  label={activeBusiness.name.slice(0, 1).toUpperCase()}
                  style={{ marginLeft: 16, backgroundColor: theme.colors.secondaryContainer }}
                />
              )}
              right={() => (
                <PrimaryButton onPress={() => setSwitcherVisible(true)} style={{ alignSelf: 'center' }}>
                  {t('switch')}
                </PrimaryButton>
              )}
            />
          </List.Section>
        )}

        <Divider />

        <List.Section>
          <List.Subheader>{t('cat_business_title')}</List.Subheader>
          <List.Item
            title={t('business_settings')}
            description={t('business_settings_desc')}
            left={(p) => <List.Icon {...p} icon="domain" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/businesses/settings')}
          />
          <List.Item
            title={t('create_new')}
            description={t('switch_workspace')}
            left={(p) => <List.Icon {...p} icon="plus-circle-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/businesses/create')}
          />
          <List.Item
            title={t('join_shared_folder')}
            description={t('join_shared_folder_desc')}
            left={(p) => <List.Icon {...p} icon="folder-account-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/join')}
          />
        </List.Section>
      </ScrollView>

      <Portal>
        {isSwitcherVisible && (
          <Dialog visible={isSwitcherVisible} onDismiss={() => setSwitcherVisible(false)}>
            <Dialog.Title>{t('switch_workspace')}</Dialog.Title>
            <Dialog.ScrollArea style={{ paddingHorizontal: 0 }}>
              <ScrollView>
                {businessesList.map((b) => (
                  <List.Item
                    key={b.id}
                    title={b.name}
                    description={b.currency}
                    left={() =>
                      b.logoUrl ? (
                        <Avatar.Image size={40} source={{ uri: b.logoUrl }} style={{ marginLeft: 16 }} />
                      ) : (
                        <Avatar.Text size={40} label={b.name.slice(0, 1).toUpperCase()} style={{ marginLeft: 16 }} />
                      )
                    }
                    onPress={() => {
                      setActiveBusiness(b.id);
                      setSwitcherVisible(false);
                    }}
                    style={activeBusinessId === b.id ? { backgroundColor: theme.colors.secondaryContainer } : undefined}
                  />
                ))}
              </ScrollView>
            </Dialog.ScrollArea>
            <Dialog.Actions>
              <Button
                onPress={() => {
                  setSwitcherVisible(false);
                  (router as any).push('/businesses/settings');
                }}
              >
                {t('manage')}
              </Button>
              <Button
                onPress={() => {
                  setSwitcherVisible(false);
                  (router as any).push('/businesses/create');
                }}
              >
                {t('create_new')}
              </Button>
              <PrimaryButton onPress={() => setSwitcherVisible(false)}>{t('close')}</PrimaryButton>
            </Dialog.Actions>
          </Dialog>
        )}
      </Portal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { paddingBottom: 32 },
});
