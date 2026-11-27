import React, { useCallback, useState } from 'react';
import {
  View,
  StyleSheet,
  ScrollView,
  RefreshControl,
  TextInput as RNTextInput,
  Keyboard,
} from 'react-native';
import {
  Appbar,
  Text,
  useTheme,
  Surface,
  Chip,
  IconButton,
  Button,
} from 'react-native-paper';
import { useRouter, useFocusEffect } from 'expo-router';
import Animated, { FadeInDown } from 'react-native-reanimated';

import { useBusinessStore } from '../../src/store/businessStore';
import { useAuthStore } from '../../src/store/authStore';
import { useDashboard, formatCompactCurrency } from '../../src/dashboard/useDashboard';
import { useNotifications } from '../../src/notifications/useNotifications';
import { KpiCard } from '../../src/dashboard/components/KpiCard';
import { QuickActions } from '../../src/dashboard/components/QuickActions';
import { UpcomingReminders } from '../../src/dashboard/components/UpcomingReminders';
import { DashboardSkeleton } from '../../src/dashboard/components/DashboardSkeleton';
import { DateRangeSelector } from '../../src/dashboard/components/DateRangeSelector';
import { SyncStatusBadge } from '../../src/components/SyncStatusBadge';
import { useSync } from '../../src/sync/useSyncHook';
import { onDataChanged } from '../../src/sync/socket.client';
import { useTranslation } from '../../src/i18n/useTranslation';

export default function DashboardScreen() {
  const theme = useTheme();
  const router = useRouter();
  const { t } = useTranslation();
  const { activeBusinessId } = useBusinessStore();
  const { user } = useAuthStore();
  const { status: syncStatus } = useSync();

  const {
    financial, customers, ledgers, categoryStats, cashFlow,
    topCustomers, upcomingReminders, insights,
    loading, error, dateRange, setDateRange, refresh,
    setCustomFilter, customFilter
  } = useDashboard(activeBusinessId);

  const { unreadCount } = useNotifications(activeBusinessId, user?.id ?? null);

  const [refreshing, setRefreshing] = useState(false);
  const [searchVisible, setSearchVisible] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  useFocusEffect(
    useCallback(() => {
      refresh();
      const unsub = onDataChanged(() => {
        refresh();
      });
      return () => unsub();
    }, [refresh])
  );

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const { SyncService } = await import('../../src/sync/sync.service');
      await SyncService.runSync({ forceFullSync: true });
    } catch {}
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  if (!activeBusinessId) {
    return (
      <ScrollView
        contentContainerStyle={[styles.centered, { flexGrow: 1, backgroundColor: theme.colors.background }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        <Text style={{ fontSize: 48, marginBottom: 16 }}>🏢</Text>
        <Text variant="headlineMedium" style={{ color: theme.colors.onBackground, fontWeight: 'bold' }}>
          {t('no_business_selected')}
        </Text>
        <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center', marginTop: 8, paddingHorizontal: 32 }}>
          {t('no_business_desc')}
        </Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 12, marginTop: 24 }}>
          <Button mode="contained" onPress={() => (router as any).push('/businesses/create')}>
            {t('create_business')}
          </Button>
          <Button 
            mode="outlined" 
            icon="sync" 
            onPress={onRefresh}
          >
            {t('sync_cloud_data')}
          </Button>
          <Button mode="outlined" icon="qrcode-scan" onPress={() => (router as any).push('/join')}>
            {t('join_folder')}
          </Button>
        </View>
      </ScrollView>
    );
  }

  if (loading) return <DashboardSkeleton />;

  if (error) {
    return (
      <View style={[styles.centered, { backgroundColor: theme.colors.background }]}>
        <Text style={{ fontSize: 48, marginBottom: 16 }}>⚠️</Text>
        <Text variant="headlineSmall" style={{ color: theme.colors.error }}>Load Failed</Text>
        <Text variant="bodyMedium" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center', marginTop: 8 }}>
          {error}
        </Text>
        <Chip icon="refresh" onPress={refresh} style={{ marginTop: 16 }}>Retry</Chip>
      </View>
    );
  }

  const currency = 'INR';
  const fc = (n: number) => formatCompactCurrency(n, currency);

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      {/* ── App Bar ─────────────────────────────────────────────────────── */}
      <Appbar.Header style={{ backgroundColor: theme.colors.background }} elevated>
        {searchVisible ? (
          <View style={styles.searchBar}>
            <RNTextInput
              autoFocus
              placeholder={t('search_all_placeholder')}
              placeholderTextColor={theme.colors.onSurfaceVariant}
              value={searchQuery}
              onChangeText={setSearchQuery}
              onSubmitEditing={() => {
                if (searchQuery.trim()) {
                  (router as any).push(`/search?q=${encodeURIComponent(searchQuery)}`);
                }
              }}
              style={[styles.searchInput, { color: theme.colors.onSurface }]}
            />
            <IconButton
              icon="close"
              size={20}
              onPress={() => { setSearchVisible(false); setSearchQuery(''); Keyboard.dismiss(); }}
            />
          </View>
        ) : (
          <>
            <Appbar.Content
              title={user?.name ? `${t('hi_greeting')}, ${user.name.split(' ')[0]} 👋` : t('tab_dashboard')}
              titleStyle={{ fontSize: 18, fontWeight: '700' }}
              style={{ paddingLeft: 16 }}
            />
            <SyncStatusBadge />
            <Appbar.Action icon="magnify" onPress={() => setSearchVisible(true)} />
            <View>
              <Appbar.Action icon="bell-outline" onPress={() => (router as any).push('/notifications')} />
              {unreadCount > 0 && (
                <View style={[styles.badge, { backgroundColor: theme.colors.error }]}>
                  <Text style={styles.badgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
                </View>
              )}
            </View>
          </>
        )}
      </Appbar.Header>

      <ScrollView
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        contentContainerStyle={styles.scrollContent}
      >
        {/* ── Date Range Filter ─────────────────────────────────────────── */}
        <DateRangeSelector 
          selected={dateRange} 
          onSelect={(r) => { setDateRange(r); setCustomFilter(undefined); }} 
          onCustomFilter={(filter) => { setCustomFilter(filter); setDateRange('custom'); }}
          customFilter={customFilter}
        />

        {/* ── Balance Hero Card ─────────────────────────────────────────── */}
        <Animated.View entering={FadeInDown.duration(400)}>
          <Surface style={[styles.heroCard, { backgroundColor: theme.colors.primaryContainer }]} elevation={3}>
            <Text variant="labelLarge" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.8 }}>
              {t('total_balance')}
            </Text>
            <Text variant="displaySmall" style={{ color: theme.colors.onPrimaryContainer, fontWeight: '800', marginVertical: 4 }}>
              {fc(financial.totalBalance)}
            </Text>
            <View style={styles.heroRow}>
              <View style={styles.heroStat}>
                <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.7 }}>{t('receivable')}</Text>
                <Text variant="titleSmall" style={{ color: '#22c55e', fontWeight: '700' }}>
                  {fc(financial.totalReceivable)}
                </Text>
              </View>
              <View style={styles.heroDivider} />
              <View style={styles.heroStat}>
                <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.7 }}>{t('payable')}</Text>
                <Text variant="titleSmall" style={{ color: '#ef4444', fontWeight: '700' }}>
                  {fc(financial.totalPayable)}
                </Text>
              </View>
              <View style={styles.heroDivider} />
              <View style={styles.heroStat}>
                <Text variant="bodySmall" style={{ color: theme.colors.onPrimaryContainer, opacity: 0.7 }}>
                  {financial.profit > 0 ? t('net_profit') : financial.profit < 0 ? t('net_loss') : t('break_even')}
                </Text>
                <Text variant="titleSmall" style={{
                  color: financial.profit > 0 ? '#22c55e' : financial.profit < 0 ? '#ef4444' : theme.colors.onPrimaryContainer,
                  fontWeight: '700',
                  opacity: financial.profit === 0 ? 0.6 : 1,
                }}>
                  {fc(Math.abs(financial.profit))}
                </Text>
              </View>
            </View>
          </Surface>
        </Animated.View>

        {/* ── Financial KPIs ────────────────────────────────────────────── */}
        <Surface
          style={[
            styles.sectionCard,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.dark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.08)',
            },
          ]}
          elevation={1}
        >
          <Text variant="titleMedium" style={[styles.sectionTitle, { color: theme.colors.onSurface }]}>
            {t('financial_overview')}
          </Text>
          <View style={styles.kpiGrid}>
            <KpiCard label={t('income')} value={fc(financial.income)} icon="💰" color="#22c55e" index={0} />
            <KpiCard label={t('expense')} value={fc(financial.expense)} icon="💸" color="#ef4444" index={1} negative={financial.expense > financial.income} />
            <KpiCard label={t('today_income')} value={fc(insights.todayIncome ?? 0)} icon="📈" color="#3b82f6" index={2} />
            <KpiCard label={t('today_expense')} value={fc(insights.todayExpense ?? 0)} icon="📉" color="#f59e0b" index={3} />
          </View>
        </Surface>

        {/* ── Customer KPIs ─────────────────────────────────────────────── */}
        <Surface
          style={[
            styles.sectionCard,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.dark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.08)',
            },
          ]}
          elevation={1}
        >
          <Text variant="titleMedium" style={[styles.sectionTitle, { color: theme.colors.onSurface }]}>
            {t('customers')}
          </Text>
          <View style={styles.kpiGrid}>
            <KpiCard label={t('total_customers')} value={customers.total.toString()} icon="👥" color="#6366f1" index={0} />
            <KpiCard label={t('with_due_amount')} value={customers.withDue.toString()} icon="⚠️" color="#ef4444" index={1} />
          </View>
        </Surface>

        {/* ── Quick Actions ─────────────────────────────────────────────── */}
        <QuickActions businessId={activeBusinessId} />

        {/* ── Upcoming Reminders ────────────────────────────────────────── */}
        <UpcomingReminders reminders={upcomingReminders} onRefresh={refresh} />

        <View style={{ height: 80 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  centered: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 },
  scrollContent: { paddingBottom: 24 },

  searchBar: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8 },
  searchInput: { flex: 1, fontSize: 16, paddingHorizontal: 8, paddingVertical: 8 },

  heroCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 20,
    padding: 24,
  },
  heroRow: { flexDirection: 'row', marginTop: 16, alignItems: 'center' },
  heroStat: { flex: 1, alignItems: 'center' },
  heroDivider: { width: 1, height: 32, backgroundColor: 'rgba(0,0,0,0.1)' },
  row: { flexDirection: 'row', gap: 16 },
  col: { flex: 1 },

  sectionCard: {
    marginHorizontal: 16,
    marginBottom: 16,
    borderRadius: 20,
    padding: 16,
    borderWidth: 1.5,
  },
  sectionTitle: {
    marginBottom: 12,
    fontWeight: '700',
  },
  kpiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
    justifyContent: 'space-between',
  },

  insightsCard: { marginHorizontal: 16, marginBottom: 16, borderRadius: 16, padding: 16 },
  insightRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  badge: {
    position: 'absolute',
    top: 4,
    right: 4,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  badgeText: {
    color: 'white',
    fontSize: 10,
    fontWeight: 'bold',
  }
});
