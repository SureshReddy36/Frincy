import React, { useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Appbar, List, Divider, useTheme, Dialog, Portal, Button } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useAppStore, type AppLanguage, type ThemeName } from '../../src/store';
import { LANGUAGE_LABELS, useTranslation } from '../../src/i18n/useTranslation';
import { PrimaryButton } from '../../src/components/PrimaryButton';

const THEME_LABELS: Record<ThemeName, string> = {
  'classic-light': 'Classic Light',
  'soft-slate': 'Soft Slate',
  'warm-cream': 'Warm Cream',
  'classic-dark': 'Classic Dark',
  'midnight-navy': 'Midnight Navy',
  graphite: 'Graphite',
};

export default function PreferencesSettingsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { activeTheme, setTheme } = useAppStore();
  const { t, language, setLanguage, languageLabel } = useTranslation();

  const [themeDialogVisible, setThemeDialogVisible] = useState(false);
  const [langDialogVisible, setLangDialogVisible] = useState(false);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={t('cat_preferences_title')} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content}>
        <List.Section>
          <List.Subheader>{t('cat_preferences_title')}</List.Subheader>
          <List.Item
            title={t('language')}
            description={languageLabel}
            left={(p) => <List.Icon {...p} icon="translate" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => setLangDialogVisible(true)}
          />
          <List.Item
            title={t('theme')}
            description={THEME_LABELS[activeTheme] || 'Classic Light'}
            left={(p) => <List.Icon {...p} icon="palette-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => setThemeDialogVisible(true)}
          />
          <List.Item
            title={t('notifications')}
            description={t('notifications_desc')}
            left={(p) => <List.Icon {...p} icon="bell-outline" color={theme.colors.primary} />}
            right={(p) => <List.Icon {...p} icon="chevron-right" />}
            onPress={() => (router as any).push('/settings/notifications')}
          />
        </List.Section>
      </ScrollView>

      <Portal>
        {langDialogVisible && (
          <Dialog visible={langDialogVisible} onDismiss={() => setLangDialogVisible(false)}>
            <Dialog.Title>{t('select_language')}</Dialog.Title>
            <Dialog.ScrollArea style={{ paddingHorizontal: 0 }}>
              <ScrollView>
                {(['en', 'te', 'hi'] as AppLanguage[]).map((code) => (
                  <List.Item
                    key={code}
                    title={LANGUAGE_LABELS[code].nativeName}
                    description={LANGUAGE_LABELS[code].name}
                    onPress={() => {
                      setLanguage(code);
                      setLangDialogVisible(false);
                    }}
                    right={(p) =>
                      language === code ? <List.Icon {...p} icon="check" color={theme.colors.primary} /> : null
                    }
                  />
                ))}
              </ScrollView>
            </Dialog.ScrollArea>
            <Dialog.Actions>
              <PrimaryButton onPress={() => setLangDialogVisible(false)}>{t('close')}</PrimaryButton>
            </Dialog.Actions>
          </Dialog>
        )}

        {themeDialogVisible && (
          <Dialog visible={themeDialogVisible} onDismiss={() => setThemeDialogVisible(false)}>
            <Dialog.Title>{t('select_theme')}</Dialog.Title>
            <Dialog.ScrollArea style={{ paddingHorizontal: 0 }}>
              <ScrollView>
                <List.Subheader>{t('light_themes')}</List.Subheader>
                {(['classic-light', 'soft-slate', 'warm-cream'] as ThemeName[]).map((key) => (
                  <List.Item
                    key={key}
                    title={THEME_LABELS[key]}
                    onPress={() => {
                      setTheme(key);
                      setThemeDialogVisible(false);
                    }}
                    right={(p) =>
                      activeTheme === key ? <List.Icon {...p} icon="check" color={theme.colors.primary} /> : null
                    }
                  />
                ))}
                <Divider />
                <List.Subheader>{t('dark_themes')}</List.Subheader>
                {(['classic-dark', 'midnight-navy', 'graphite'] as ThemeName[]).map((key) => (
                  <List.Item
                    key={key}
                    title={THEME_LABELS[key]}
                    onPress={() => {
                      setTheme(key);
                      setThemeDialogVisible(false);
                    }}
                    right={(p) =>
                      activeTheme === key ? <List.Icon {...p} icon="check" color={theme.colors.primary} /> : null
                    }
                  />
                ))}
              </ScrollView>
            </Dialog.ScrollArea>
            <Dialog.Actions>
              <PrimaryButton onPress={() => setThemeDialogVisible(false)}>{t('close')}</PrimaryButton>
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

