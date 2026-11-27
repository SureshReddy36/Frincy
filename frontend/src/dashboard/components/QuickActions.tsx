import React from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { Surface, Text, useTheme, IconButton } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useTranslation } from '../../i18n/useTranslation';

interface QuickAction {
  id: string;
  label: string;
  icon: string;
  color: string;
  route?: string;
  onPress?: () => void;
}

interface Props {
  actions?: QuickAction[];
  businessId: string | null;
}

export const QuickActions = React.memo(({ businessId }: Props) => {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();

  const actions: QuickAction[] = [
    { id: 'customer', label: t('qa_add_customer'), icon: '👤', color: '#6366f1', route: '/customers/add' },
    { id: 'income', label: t('qa_add_income'), icon: '💰', color: '#22c55e', route: '/customers' },
    { id: 'expense', label: t('qa_add_expense'), icon: '💸', color: '#ef4444', route: '/customers' },
    { id: 'qr_scan', label: t('qa_qr_scan'), icon: 'qrcode-scan', color: '#0284c7', route: '/scanner/qr' },
    { id: 'reminder', label: t('qa_reminder'), icon: '🔔', color: '#3b82f6', route: '/customers' },
    { id: 'sync', label: t('qa_sync_now'), icon: '☁', color: '#a855f7', route: '/settings/sync' },
  ];

  return (
    <Surface
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.dark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.08)',
          borderWidth: 1.5,
        },
      ]}
      elevation={1}
    >
      <Text variant="titleSmall" style={[styles.title, { color: theme.colors.onSurface }]}>
        {t('quick_actions')}
      </Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.scroll}>
        {actions.map((action) => (
          <View key={action.id} style={styles.item}>
            <Surface
              style={[
                styles.iconBtn,
                {
                  backgroundColor: action.color + '18',
                  borderColor: action.color + '55',
                  borderWidth: 1.5,
                },
              ]}
              elevation={0}
              onTouchEnd={() => {
                if (action.route) (router as any).push(action.route);
                action.onPress?.();
              }}
            >
              {action.icon.length > 2 ? (
                <IconButton icon={action.icon} iconColor={action.color} size={28} style={{ margin: 0 }} />
              ) : (
                <Text style={{ fontSize: 28 }}>{action.icon}</Text>
              )}
            </Surface>
            <Text variant="bodySmall" style={[styles.actionLabel, { color: theme.colors.onSurfaceVariant }]}>
              {action.label}
            </Text>
          </View>
        ))}
      </ScrollView>
    </Surface>
  );
});

const styles = StyleSheet.create({
  container: { borderRadius: 20, padding: 16, marginBottom: 16, marginHorizontal: 16 },
  title: { fontWeight: '700', marginBottom: 12 },
  scroll: { marginHorizontal: -4 },
  item: { alignItems: 'center', marginHorizontal: 8, width: 64 },
  iconBtn: {
    width: 56,
    height: 56,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  actionLabel: { textAlign: 'center', fontSize: 10, lineHeight: 14 },
});
