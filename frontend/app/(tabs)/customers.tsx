import React, { useState, useCallback, useMemo, useEffect } from 'react';
import { View, StyleSheet, TouchableOpacity, RefreshControl, TextInput as RNTextInput, Keyboard } from 'react-native';
import { Text, useTheme, FAB, Surface, Divider, IconButton, Menu, Appbar } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { useRouter, useFocusEffect } from 'expo-router';
import { customerService } from '../../src/services/customer.service';
import { Customer } from '../../src/database/models';
import { CustomerCard } from '../../src/components/CustomerCard';
import { CustomerFilterModal, FilterType, SortType } from '../../src/components/CustomerFilterModal';
import { useBusinessStore } from '../../src/store/businessStore';
import { businessRepository } from '../../src/repository/business.repository';
import { onDataChanged } from '../../src/sync/socket.client';
import { useTranslation } from '../../src/i18n/useTranslation';

const AnyFlashList = FlashList as any;

export default function CustomersScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { activeBusinessId, activeBusinessRole, businessesList } = useBusinessStore();
  const { t } = useTranslation();

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [activeTab, setActiveTab] = useState<'CUSTOMERS' | 'SUPPLIERS'>('CUSTOMERS');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  const [currentFilter, setCurrentFilter] = useState<FilterType>('All');
  const [currentSort, setCurrentSort] = useState<SortType>('Most Recent');
  const [menuVisible, setMenuVisible] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [businessCurrency, setBusinessCurrency] = useState('INR');

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(searchQuery), 250);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    if (activeBusinessId) {
      businessRepository
        .getBusinessById(activeBusinessId)
        .then((b) => {
          if (b?.currency) setBusinessCurrency(b.currency);
        })
        .catch(() => {});
    }
  }, [activeBusinessId]);

  const loadData = useCallback(async () => {
    if (!activeBusinessId) {
      setCustomers([]);
      return;
    }
    try {
      const list = await customerService.getAllBusinessCustomers(activeBusinessId, debouncedQuery);
      setCustomers(list);
    } catch (e) {
      console.error('[CustomersScreen] loadData error:', e);
    }
  }, [activeBusinessId, debouncedQuery]);

  useFocusEffect(
    useCallback(() => {
      useBusinessStore.getState().refreshRole().catch(() => {});
      loadData();
      const unsubscribe = onDataChanged(() => {
        loadData();
      });
      return () => unsubscribe();
    }, [loadData])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      const { SyncService } = await import('../../src/sync/sync.service');
      await SyncService.runSync({ forceFullSync: true });
    } catch {}
    await loadData();
    setRefreshing(false);
  };

  const { totalWillGive, totalWillGet } = useMemo(() => {
    let willGive = 0;
    let willGet = 0;
    customers.forEach((c) => {
      const bal = c.balance || 0;
      if (bal > 0) willGive += bal;
      else if (bal < 0) willGet += Math.abs(bal);
    });
    return { totalWillGive: willGive, totalWillGet: willGet };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    let list = customers.filter((c) => {
      const isSupplier = (c.address && c.address.includes('[SUPPLIER]')) || c.name.toLowerCase().includes('supplier');
      return activeTab === 'SUPPLIERS' ? isSupplier : !isSupplier;
    });

    if (currentFilter === 'You will get') list = list.filter((c) => (c.balance || 0) < -0.001);
    else if (currentFilter === 'You will give') list = list.filter((c) => (c.balance || 0) > 0.001);
    else if (currentFilter === 'Settled') list = list.filter((c) => Math.abs(c.balance || 0) <= 0.001);

    list.sort((a, b) => {
      if (currentSort === 'By Name (A-Z)') return a.name.localeCompare(b.name);
      if (currentSort === 'Highest Amount') return Math.abs(b.balance || 0) - Math.abs(a.balance || 0);
      if (currentSort === 'Least Amount') return Math.abs(a.balance || 0) - Math.abs(b.balance || 0);
      if (currentSort === 'Oldest') return (a.createdAt || 0) - (b.createdAt || 0);
      return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
    });

    return list;
  }, [customers, activeTab, currentFilter, currentSort]);

  const activeBusiness = businessesList.find((b) => b.id === activeBusinessId);
  const canCreateCustomer = Boolean(activeBusinessRole);
  const isOwner = activeBusinessRole === 'OWNER';

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
        <Appbar.Content
          title={activeBusiness?.name || t('customers')}
          subtitle={activeBusinessRole ? `${t('role_label')}: ${activeBusinessRole}` : undefined}
          titleStyle={{ fontWeight: '700' }}
        />
        {activeBusinessId && (
          <Appbar.Action
            icon="history"
            onPress={() => router.push('/folders/uncategorized/activity')}
          />
        )}
        {activeBusinessId && (
          <Menu
            visible={menuVisible}
            onDismiss={() => setMenuVisible(false)}
            contentStyle={{ backgroundColor: theme.colors.surface }}
            anchor={<Appbar.Action icon="dots-vertical" onPress={() => setMenuVisible(true)} />}
          >
            {isOwner && (
              <Menu.Item
                leadingIcon="share-variant"
                title="Share Business (QR & Code)"
                onPress={() => {
                  setMenuVisible(false);
                  router.push('/folders/business/invite');
                }}
              />
            )}
            <Menu.Item
              leadingIcon="qrcode-scan"
              title="Join Business"
              onPress={() => {
                setMenuVisible(false);
                router.push('/join');
              }}
            />
            <Menu.Item
              leadingIcon="account-group"
              title="Business Members"
              onPress={() => {
                setMenuVisible(false);
                router.push('/businesses/members');
              }}
            />
            <Menu.Item
              leadingIcon="store-cog"
              title={t('business_settings')}
              onPress={() => {
                setMenuVisible(false);
                router.push('/businesses/settings');
              }}
            />
          </Menu>
        )}
      </Appbar.Header>

      {!activeBusinessId ? (
        <View style={styles.emptyContainer}>
          <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant }}>
            {t('no_business_selected')}
          </Text>
        </View>
      ) : (
        <>
          <Surface style={[styles.tabsRow, { backgroundColor: theme.colors.surface }]} elevation={0}>
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setActiveTab('CUSTOMERS')}
              style={[styles.tabButton, activeTab === 'CUSTOMERS' && styles.activeTabButton]}
            >
              <Text
                variant="labelLarge"
                style={[
                  styles.tabText,
                  { color: activeTab === 'CUSTOMERS' ? theme.colors.primary : theme.colors.onSurfaceVariant },
                  activeTab === 'CUSTOMERS' && { fontWeight: '800' },
                ]}
              >
                {t('customers_tab')}
              </Text>
              {activeTab === 'CUSTOMERS' && <View style={[styles.tabIndicator, { backgroundColor: '#eab308' }]} />}
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => setActiveTab('SUPPLIERS')}
              style={[styles.tabButton, activeTab === 'SUPPLIERS' && styles.activeTabButton]}
            >
              <Text
                variant="labelLarge"
                style={[
                  styles.tabText,
                  { color: activeTab === 'SUPPLIERS' ? theme.colors.primary : theme.colors.onSurfaceVariant },
                  activeTab === 'SUPPLIERS' && { fontWeight: '800' },
                ]}
              >
                {t('suppliers_tab')}
              </Text>
              {activeTab === 'SUPPLIERS' && <View style={[styles.tabIndicator, { backgroundColor: '#eab308' }]} />}
            </TouchableOpacity>
          </Surface>

          <View style={styles.summaryCardWrapper}>
            <Surface
              style={[
                styles.summaryCard,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)',
                  borderWidth: 1,
                },
              ]}
              elevation={1}
            >
              <View style={styles.summaryTopRow}>
                <View style={styles.summaryColumn}>
                  <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginBottom: 4 }}>
                    {t('you_will_give')}
                  </Text>
                  <Text variant="titleLarge" style={{ fontWeight: '800', color: totalWillGive > 0 ? '#16a34a' : theme.colors.onSurface }}>
                    ₹ {totalWillGive.toLocaleString('en-IN')}
                  </Text>
                </View>

                <View style={[styles.verticalDivider, { backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0' }]} />

                <View style={styles.summaryColumn}>
                  <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginBottom: 4 }}>
                    {t('you_will_get')}
                  </Text>
                  <Text variant="titleLarge" style={{ fontWeight: '800', color: totalWillGet > 0 ? '#dc2626' : theme.colors.onSurface }}>
                    ₹ {totalWillGet.toLocaleString('en-IN')}
                  </Text>
                </View>
              </View>

              <Divider style={{ marginVertical: 10, backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.08)' : '#f1f5f9' }} />

              <TouchableOpacity activeOpacity={0.7} onPress={() => router.push('/reports')} style={styles.viewReportsRow}>
                <Text style={{ fontSize: 16, marginRight: 6 }}>📄</Text>
                <Text variant="labelLarge" style={{ fontWeight: '700', color: theme.colors.primary }}>
                  {t('view_reports')}
                </Text>
              </TouchableOpacity>
            </Surface>
          </View>

          <View style={styles.filterBarRow}>
            <View
              style={[
                styles.searchBox,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)',
                },
              ]}
            >
              <IconButton icon="magnify" size={18} style={{ margin: 0 }} />
              <RNTextInput
                placeholder={t('search_customers_folders')}
                placeholderTextColor={theme.colors.onSurfaceVariant}
                value={searchQuery}
                onChangeText={setSearchQuery}
                style={[styles.searchInput, { color: theme.colors.onSurface }]}
              />
              {searchQuery.length > 0 && (
                <IconButton
                  icon="close"
                  size={18}
                  style={{ margin: 0 }}
                  onPress={() => {
                    setSearchQuery('');
                    Keyboard.dismiss();
                  }}
                />
              )}
            </View>

            <TouchableOpacity
              onPress={() => setFilterModalVisible(true)}
              style={[
                styles.filterBtn,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)',
                },
              ]}
            >
              <IconButton icon="filter-variant" size={18} style={{ margin: 0 }} />
              <Text variant="labelMedium" style={{ color: theme.colors.onSurface, paddingRight: 8 }}>
                {t('filter')}
              </Text>
            </TouchableOpacity>
          </View>

          <AnyFlashList
            data={filteredCustomers}
            keyExtractor={(item: Customer) => item.id}
            estimatedItemSize={78}
            contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 100 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[theme.colors.primary]} />}
            renderItem={({ item, index }: { item: Customer; index: number }) => (
              <CustomerCard
                customer={item}
                index={index}
                onPress={() => router.push(`/customers/${item.id}`)}
              />
            )}
            ListEmptyComponent={
              <View style={styles.emptyContainer}>
                <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center' }}>
                  No customers yet. Tap "+ {t('add_customer')}" to add your first contact.
                </Text>
              </View>
            }
          />

          {canCreateCustomer && (
            <FAB
              icon="account-plus"
              label={t('add_customer')}
              style={[styles.fab, { backgroundColor: theme.colors.primary }]}
              color="#000000"
              onPress={() => router.push('/customers/add')}
            />
          )}

          <CustomerFilterModal
            visible={filterModalVisible}
            onDismiss={() => setFilterModalVisible(false)}
            activeFilter={currentFilter}
            activeSort={currentSort}
            onApply={(f, s) => {
              setCurrentFilter(f);
              setCurrentSort(s);
              setFilterModalVisible(false);
            }}
          />
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  emptyContainer: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 32, marginTop: 40 },
  tabsRow: { flexDirection: 'row', paddingHorizontal: 16, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: 'rgba(128,128,128,0.2)' },
  tabButton: { flex: 1, alignItems: 'center', paddingVertical: 12, position: 'relative' },
  activeTabButton: {},
  tabText: { fontSize: 13, fontWeight: '600', letterSpacing: 0.5 },
  tabIndicator: { position: 'absolute', bottom: 0, left: '20%', right: '20%', height: 3, borderRadius: 2 },
  summaryCardWrapper: { paddingHorizontal: 16, paddingTop: 12 },
  summaryCard: { borderRadius: 14, padding: 14 },
  summaryTopRow: { flexDirection: 'row', alignItems: 'center' },
  summaryColumn: { flex: 1, alignItems: 'center' },
  verticalDivider: { width: 1, height: 36 },
  viewReportsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingTop: 2 },
  filterBarRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 10, gap: 8 },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', borderRadius: 10, borderWidth: 1, height: 42 },
  searchInput: { flex: 1, fontSize: 14, paddingVertical: 4, paddingRight: 8 },
  filterBtn: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, borderWidth: 1, height: 42 },
  fab: { position: 'absolute', margin: 16, right: 0, bottom: 0, borderRadius: 14 },
});
