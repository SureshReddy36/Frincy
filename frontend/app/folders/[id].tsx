import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet, TouchableOpacity, RefreshControl, TextInput as RNTextInput, Keyboard } from 'react-native';
import { Text, useTheme, Appbar, FAB, Surface, Divider, IconButton, Menu, Dialog, Portal, TextInput, Button } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter, Stack, useFocusEffect } from 'expo-router';
import { customerService } from '../../src/services/customer.service';
import { customerGroupService } from '../../src/services/customerGroup.service';
import { customerGroupRepository } from '../../src/repository/customerGroup.repository';
import { Customer, CustomerGroup } from '../../src/database/models';
import { CustomerCard } from '../../src/components/CustomerCard';
import { CustomerFilterModal, FilterType, SortType } from '../../src/components/CustomerFilterModal';
import { useBusinessStore } from '../../src/store/businessStore';
import { useTranslation } from '../../src/i18n/useTranslation';
import { permissionService } from '../../src/services/permission.service';
import { businessRepository } from '../../src/repository/business.repository';
import { onDataChanged } from '../../src/sync/socket.client';
import { database } from '../../src/database';
import { users } from '../../src/database/schema';
import { inArray } from 'drizzle-orm';
import { CustomAlert } from '../../src/providers/AlertProvider';

const AnyFlashList = FlashList as any;

export default function FolderDetailsScreen() {
  const { id } = useLocalSearchParams();
  const theme = useTheme();
  const router = useRouter();
  const { activeBusinessId, activeBusinessRole } = useBusinessStore();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const [group, setGroup] = useState<CustomerGroup | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isFolderOwner, setIsFolderOwner] = useState(false);
  const [activeTab, setActiveTab] = useState<'CUSTOMERS' | 'SUPPLIERS'>('CUSTOMERS');
  
  // Search & Filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [filterModalVisible, setFilterModalVisible] = useState(false);
  const [currentFilter, setCurrentFilter] = useState<FilterType>('All');
  const [currentSort, setCurrentSort] = useState<SortType>('Most Recent');

  const [menuVisible, setMenuVisible] = useState(false);
  const [editDialogVisible, setEditDialogVisible] = useState(false);
  const [renameValue, setRenameValue] = useState('');
  const [selectedCustomers, setSelectedCustomers] = useState<string[]>([]);
  const [userMap, setUserMap] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [isReady, setIsReady] = useState(false);
  const [businessCurrency, setBusinessCurrency] = useState('INR');

  useEffect(() => {
    if (activeBusinessId) {
      businessRepository.getBusinessById(activeBusinessId).then(b => {
        if (b?.currency) setBusinessCurrency(b.currency);
      }).catch(() => {});
    }
  }, [activeBusinessId]);

  useEffect(() => {
    const t = setTimeout(() => setIsReady(true), 250);
    return () => clearTimeout(t);
  }, []);

  const loadData = useCallback(async () => {
    let targetBusinessId = activeBusinessId;

    // Load group
    if (id === 'uncategorized') {
      if (!targetBusinessId) return;
      setGroup({
        id: 'uncategorized',
        businessId: targetBusinessId,
        name: 'Uncategorized',
        createdAt: 0,
        updatedAt: 0,
        syncStatus: 0,
        version: 1,
        serverId: null,
        deviceId: null,
        updatedBy: null,
        deletedAt: null,
        description: null,
      });
    } else {
      const found = await customerGroupService.getFolderById(id as string);
      if (found) {
        setGroup(found);
        targetBusinessId = found.businessId;
      }
    }

    if (!targetBusinessId) return;

    const ownerCheck = await permissionService.isBusinessOwner(targetBusinessId);
    setIsFolderOwner(ownerCheck);

    // Load customers
    let fetchedCusts: Customer[] = [];
    if (id === 'uncategorized') {
      const defaultGroup = await customerGroupRepository.getOrCreateUncategorized(targetBusinessId);
      fetchedCusts = await customerService.getActiveCustomers(targetBusinessId, defaultGroup.id);
    } else {
      fetchedCusts = await customerService.getActiveCustomers(targetBusinessId, id as string);
    }
    setCustomers(fetchedCusts);

    // Fetch user names for updatedBy
    const userIds = new Set<string>();
    if (group?.updatedBy) userIds.add(group.updatedBy);
    fetchedCusts.forEach(c => { if (c.updatedBy) userIds.add(c.updatedBy); });

    if (userIds.size > 0) {
      try {
        const usersData = await database
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, Array.from(userIds)));
        const map: Record<string, string> = {};
        usersData.forEach(u => {
          map[u.id] = u.name || u.email || 'Unknown User';
        });
        setUserMap(map);
      } catch {}
    }
  }, [id, activeBusinessId]);

  useFocusEffect(
    useCallback(() => {
      // 1. Load local data immediately so screen isn't blank
      loadData();

      // 2. Refresh immediately whenever real-time Socket.IO sync updates SQLite
      const unsubscribe = onDataChanged(() => {
        loadData();
      });

      // 3. Initial catch-up sync on focus (no 3s polling loop)
      import('../../src/sync/sync.service').then(({ SyncService }) => {
        SyncService.runSync().catch(() => {});
      }).catch(() => {});

      return () => {
        unsubscribe();
      };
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
  };  // Calculate Summary: "You will give" and "You will get"
  // balance < 0 means customer owes us money ("You will get")
  // balance > 0 means advance paid / we owe customer ("You will give")
  const { totalWillGive, totalWillGet } = useMemo(() => {
    let willGive = 0;
    let willGet = 0;
    customers.forEach(c => {
      const bal = c.balance || 0;
      if (bal > 0) {
        willGive += bal;
      } else if (bal < 0) {
        willGet += Math.abs(bal);
      }
    });
    return { totalWillGive: willGive, totalWillGet: willGet };
  }, [customers]);

  // Tab, Search, Filter & Sort filtering
  const processedCustomers = useMemo(() => {
    let list = [...customers];

    // 1. Tab filter (CUSTOMERS vs SUPPLIERS)
    if (activeTab === 'SUPPLIERS') {
      list = list.filter(c => (c.address && c.address.includes('[SUPPLIER]')) || (c.name.toLowerCase().includes('supplier')));
    } else {
      list = list.filter(c => !(c.address && c.address.includes('[SUPPLIER]')));
    }

    // 2. Search query
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter(c =>
        c.name.toLowerCase().includes(q) ||
        (c.phone && c.phone.toLowerCase().includes(q)) ||
        (c.email && c.email.toLowerCase().includes(q))
      );
    }

    // 3. Filter Type
    if (currentFilter === 'You will get') {
      list = list.filter(c => (c.balance || 0) < -0.001);
    } else if (currentFilter === 'You will give') {
      list = list.filter(c => (c.balance || 0) > 0.001);
    } else if (currentFilter === 'Settled') {
      list = list.filter(c => Math.abs(c.balance || 0) <= 0.001);
    }

    // 4. Sort Type
    list.sort((a, b) => {
      switch (currentSort) {
        case 'Highest Amount':
          return Math.abs(b.balance || 0) - Math.abs(a.balance || 0);
        case 'Least Amount':
          return Math.abs(a.balance || 0) - Math.abs(b.balance || 0);
        case 'By Name (A-Z)':
          return a.name.localeCompare(b.name);
        case 'Oldest':
          return (a.createdAt || 0) - (b.createdAt || 0);
        case 'Most Recent':
        default:
          return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      }
    });

    return list;
  }, [customers, activeTab, searchQuery, currentFilter, currentSort]);

  const handleRename = async () => {
    if (!renameValue.trim() || !group || group.id === 'uncategorized') return;
    try {
      await customerGroupService.update(group.id, { name: renameValue.trim() });
      setGroup({ ...group, name: renameValue.trim() });
      setEditDialogVisible(false);
    } catch (e: any) {
      CustomAlert.alert('Error', e.message);
    }
  };

  const handleDelete = () => {
    if (!group || group.id === 'uncategorized') return;
    CustomAlert.alert('Delete Folder', 'Are you sure you want to delete this folder?', [
      { text: 'Cancel', style: 'cancel' },
      { 
        text: 'Delete', 
        style: 'destructive',
        onPress: async () => {
          try {
            await customerGroupService.deleteGroup(activeBusinessId!, group.id);
            router.back();
          } catch (e: any) {
            CustomAlert.alert('Error', e.message || 'Failed to delete folder');
          }
        }
      }
    ]);
  };

  const toggleSelection = (customerId: string) => {
    setSelectedCustomers(prev => 
      prev.includes(customerId) ? prev.filter(cid => cid !== customerId) : [...prev, customerId]
    );
  };

  const handleCustomerPress = (customerId: string) => {
    if (selectedCustomers.length > 0) {
      toggleSelection(customerId);
    } else {
      router.push(`/customers/${customerId}`);
    }
  };

  const handleDeleteSelected = () => {
    CustomAlert.alert('Delete Customers', `Are you sure you want to delete ${selectedCustomers.length} customers?`, [
      { text: 'Cancel', style: 'cancel' },
      { 
        text: 'Delete', 
        style: 'destructive',
        onPress: async () => {
          try {
            await Promise.all(selectedCustomers.map(cid => customerService.deleteCustomer(activeBusinessId!, cid)));
            setCustomers(prev => prev.filter(c => !selectedCustomers.includes(c.id)));
            setSelectedCustomers([]);
          } catch (e: any) {
            CustomAlert.alert('Error', e.message || 'Failed to delete customers');
          }
        }
      }
    ]);
  };

  if (!isReady || !group) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <Stack.Screen options={{ headerShown: false }} />
      </View>
    );
  }

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>

        {/* Top Header */}
        {selectedCustomers.length > 0 ? (
          <Appbar.Header style={{ backgroundColor: theme.colors.primaryContainer }} statusBarHeight={insets.top}>
            <Appbar.Action icon="close" iconColor={theme.colors.onPrimaryContainer} onPress={() => setSelectedCustomers([])} />
            <Appbar.Content title={`${selectedCustomers.length} selected`} titleStyle={{ color: theme.colors.onPrimaryContainer }} />
            <Appbar.Action icon="delete" iconColor={theme.colors.onPrimaryContainer} onPress={handleDeleteSelected} />
          </Appbar.Header>
        ) : (
          <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
            <Appbar.BackAction onPress={() => router.back()} />
            <View style={{ flex: 1, justifyContent: 'center' }}>
              <Text variant="titleMedium" style={{ fontWeight: '700', color: theme.colors.onSurface }} numberOfLines={1}>
                {group ? group.name : 'Folder'}
              </Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }} numberOfLines={1}>
                {group?.description || 'Shared Customer Folder'}
              </Text>
            </View>

            {id !== 'uncategorized' && (
              <Appbar.Action 
                icon="history" 
                onPress={() => router.push(`/folders/${id}/activity`)} 
              />
            )}

            {id !== 'uncategorized' && isFolderOwner && (
              <Appbar.Action 
                icon="qrcode-scan" 
                onPress={() => router.push(`/folders/${id}/invite`)} 
              />
            )}

            {id !== 'uncategorized' && isFolderOwner && (
              <Menu
                visible={menuVisible}
                onDismiss={() => setMenuVisible(false)}
                contentStyle={{ backgroundColor: theme.colors.surface }}
                anchor={<Appbar.Action icon="dots-vertical" onPress={() => setMenuVisible(true)} />}
              >
                <Menu.Item 
                  leadingIcon="share-variant" 
                  onPress={() => { 
                    setMenuVisible(false); 
                    router.push(`/folders/${id}/invite`);
                  }} 
                  title="Share Folder (QR & Code)" 
                />
                <Menu.Item 
                  leadingIcon="pencil" 
                  onPress={() => { 
                    setMenuVisible(false); 
                    setRenameValue(group?.name || '');
                    setEditDialogVisible(true);
                  }} 
                  title="Rename Folder" 
                />
                <Menu.Item 
                  leadingIcon="account-group" 
                  onPress={() => { 
                    setMenuVisible(false); 
                    router.push(`/folders/${id}/members`);
                  }} 
                  title="Folder Members" 
                />
                <Menu.Item 
                  leadingIcon="delete" 
                  titleStyle={{ color: theme.colors.error }}
                  onPress={() => { 
                    setMenuVisible(false); 
                    handleDelete();
                  }} 
                  title="Delete Folder" 
                />
              </Menu>
            )}
          </Appbar.Header>
        )}

        {/* CUSTOMERS / SUPPLIERS Tabs */}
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
                activeTab === 'CUSTOMERS' && { fontWeight: '800' }
              ]}
            >
              {t('customers_tab')}
            </Text>
            {activeTab === 'CUSTOMERS' && (
              <View style={[styles.tabIndicator, { backgroundColor: '#eab308' }]} />
            )}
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
                activeTab === 'SUPPLIERS' && { fontWeight: '800' }
              ]}
            >
              {t('suppliers_tab')}
            </Text>
            {activeTab === 'SUPPLIERS' && (
              <View style={[styles.tabIndicator, { backgroundColor: '#eab308' }]} />
            )}
          </TouchableOpacity>
        </Surface>

        {/* Summary Card (Matching Image 3) */}
        <View style={styles.summaryCardWrapper}>
          <Surface 
            style={[
              styles.summaryCard, 
              { 
                backgroundColor: theme.colors.surface,
                borderColor: theme.dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.08)',
                borderWidth: 1,
              }
            ]} 
            elevation={1}
          >
            <View style={styles.summaryTopRow}>
              {/* You will give */}
              <View style={styles.summaryColumn}>
                <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginBottom: 4 }}>
                  {t('you_will_give')}
                </Text>
                <Text variant="titleLarge" style={{ fontWeight: '800', color: totalWillGive > 0 ? '#16a34a' : theme.colors.onSurface }}>
                  ₹ {totalWillGive.toLocaleString('en-IN')}
                </Text>
              </View>

              {/* Vertical Divider */}
              <View style={[styles.verticalDivider, { backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.1)' : '#e2e8f0' }]} />

              {/* You will get */}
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

            {/* View Reports Button */}
            <TouchableOpacity 
              activeOpacity={0.7}
              onPress={() => router.push('/reports')}
              style={styles.viewReportsRow}
            >
              <Text style={{ fontSize: 16, marginRight: 6 }}>📄</Text>
              <Text variant="labelLarge" style={{ fontWeight: '700', color: '#0284c7' }}>
                {t('view_reports')}
              </Text>
            </TouchableOpacity>
          </Surface>
        </View>

        {/* Search + Filters Bar */}
        <View style={styles.filterBarRow}>
          {/* Search Box */}
          <View 
            style={[
              styles.searchBox, 
              { 
                backgroundColor: theme.colors.surface, 
                borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)',
                borderWidth: 1,
              }
            ]}
          >
            <IconButton icon="magnify" size={20} iconColor={theme.colors.onSurfaceVariant} style={{ margin: 0 }} />
            <RNTextInput
              placeholder="Search Customer"
              placeholderTextColor={theme.colors.onSurfaceVariant}
              value={searchQuery}
              onChangeText={setSearchQuery}
              style={[styles.searchInput, { color: theme.colors.onSurface }]}
            />
            {searchQuery ? (
              <IconButton icon="close" size={16} onPress={() => setSearchQuery('')} style={{ margin: 0 }} />
            ) : null}
          </View>

          {/* Filters Button */}
          <TouchableOpacity 
            activeOpacity={0.7}
            onPress={() => setFilterModalVisible(true)}
            style={[
              styles.actionButton, 
              { 
                backgroundColor: theme.colors.surface,
                borderColor: currentFilter !== 'All' ? theme.colors.primary : (theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.1)'),
                borderWidth: 1,
              }
            ]}
          >
            <IconButton 
              icon="filter-variant" 
              size={18} 
              iconColor={currentFilter !== 'All' ? theme.colors.primary : theme.colors.onSurfaceVariant} 
              style={{ margin: 0 }} 
            />
            <Text 
              variant="labelMedium" 
              style={{ 
                color: currentFilter !== 'All' ? theme.colors.primary : theme.colors.onSurfaceVariant,
                fontWeight: currentFilter !== 'All' ? '700' : '500',
              }}
            >
              Filters
            </Text>
          </TouchableOpacity>
        </View>

        {/* Customer List */}
        {processedCustomers.length === 0 ? (
          <View style={styles.emptyContainer}>
            <Text style={{ fontSize: 44, marginBottom: 12 }}>👥</Text>
            <Text variant="titleMedium" style={{ color: theme.colors.onSurface, fontWeight: 'bold' }}>
              {searchQuery ? 'No customers found' : 'No customers in this list'}
            </Text>
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 4 }}>
              Tap "+ ADD CUSTOMER" below to create your first contact.
            </Text>
          </View>
        ) : (
          <AnyFlashList
            data={processedCustomers}
            renderItem={({ item, index }: any) => (
              <CustomerCard 
                customer={item} 
                index={index} 
                onPress={() => handleCustomerPress(item.id)} 
                onLongPress={() => toggleSelection(item.id)}
                selected={selectedCustomers.includes(item.id)}
                updaterName={item.updatedBy ? userMap[item.updatedBy] : undefined}
                onRemind={() => router.push(`/customers/reminder?customerId=${item.id}`)}
                currency={businessCurrency}
              />
            )}
            keyExtractor={(item: any) => item.id}
            estimatedItemSize={76}
            contentContainerStyle={{ paddingBottom: 100 + insets.bottom }}
            refreshControl={
              <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
            }
          />
        )}

        {/* Pill FAB: "+ ADD CUSTOMER" - bottom right aligned */}
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={() => router.push(`/customers/add?groupId=${id === 'uncategorized' ? '' : id}`)}
          style={[
            styles.addFab,
            { 
              bottom: Math.max(insets.bottom, 16) + 10,
              backgroundColor: theme.colors.primary,
            }
          ]}
        >
          <IconButton icon="account-plus" iconColor="#ffffff" size={20} style={{ margin: 0, marginRight: -4 }} />
          <Text variant="titleSmall" style={styles.addFabText}>
            ADD CUSTOMER
          </Text>
        </TouchableOpacity>

        {/* Filter & Sort Bottom Sheet Modal (Image 4) */}
        <CustomerFilterModal
          visible={filterModalVisible}
          onDismiss={() => setFilterModalVisible(false)}
          activeFilter={currentFilter}
          activeSort={currentSort}
          onApply={(filter, sort) => {
            setCurrentFilter(filter);
            setCurrentSort(sort);
          }}
        />

        {/* Rename Dialog */}
        <Portal>
          <Dialog visible={editDialogVisible} onDismiss={() => setEditDialogVisible(false)}>
            <Dialog.Title>Rename Folder</Dialog.Title>
            <Dialog.Content>
              <TextInput
                label="Folder Name"
                mode="outlined"
                value={renameValue}
                onChangeText={setRenameValue}
                autoFocus
              />
            </Dialog.Content>
            <Dialog.Actions>
              <Button onPress={() => setEditDialogVisible(false)}>Cancel</Button>
              <Button onPress={handleRename}>Save</Button>
            </Dialog.Actions>
          </Dialog>
        </Portal>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  tabsRow: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(0, 0, 0, 0.05)',
  },
  tabButton: {
    paddingVertical: 12,
    marginRight: 24,
    position: 'relative',
  },
  activeTabButton: {},
  tabText: {
    letterSpacing: 0.8,
  },
  tabIndicator: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 3,
    borderRadius: 2,
  },
  summaryCardWrapper: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  summaryCard: {
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  summaryTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  summaryColumn: {
    flex: 1,
    alignItems: 'center',
  },
  verticalDivider: {
    width: 1,
    height: 36,
  },
  viewReportsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 2,
  },
  filterBarRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingRight: 6,
    height: 44,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    paddingVertical: 6,
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 10,
    paddingRight: 10,
    paddingLeft: 2,
    height: 44,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  addFab: {
    position: 'absolute',
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 28,
    elevation: 4,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
  },
  addFabText: {
    color: '#ffffff',
    fontWeight: '800',
    fontSize: 14,
    letterSpacing: 0.8,
  },
});
