import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { View, StyleSheet, Alert, RefreshControl, TouchableOpacity, ScrollView, Linking } from 'react-native';
import { Text, useTheme, Appbar, Surface, IconButton, Button, Menu } from 'react-native-paper';
import { FlashList } from '@shopify/flash-list';
import { useLocalSearchParams, useRouter, Stack, useFocusEffect } from 'expo-router';
import { customerService } from '../../src/services/customer.service';
import { transactionService } from '../../src/services/transaction.service';
import { ledgerRepository } from '../../src/repository/ledger.repository';
import { Customer, Ledger, Transaction } from '../../src/database/models';
import { AddTransactionDialog } from '../../src/components/AddTransactionDialog';
import { generateLedgerPDF } from '../../src/utils/pdfGenerator';
import { Avatar } from 'react-native-paper';
import { database } from '../../src/database';
import { reminders, users } from '../../src/database/schema';
import { eq, and, inArray } from 'drizzle-orm';
import { Image } from 'expo-image';
import { useBusinessStore } from '../../src/store/businessStore';
import { useTranslation } from '../../src/i18n/useTranslation';
import { CustomAlert } from '../../src/providers/AlertProvider';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { businessRepository } from '../../src/repository/business.repository';
import { formatDialNumber } from '../../src/utils/currency';
import { onDataChanged } from '../../src/sync/socket.client';

const AnyFlashList = FlashList as any;

interface AugmentedTransaction extends Transaction {
  rowBalance: number;
}

export default function CustomerDetailsScreen() {
  const { id } = useLocalSearchParams();
  const theme = useTheme();
  const router = useRouter();
  const { activeBusinessId, activeBusinessRole } = useBusinessStore();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [ledger, setLedger] = useState<Ledger | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [selectedTransactions, setSelectedTransactions] = useState<string[]>([]);
  const [runningBalance, setRunningBalance] = useState(0);
  const [upcomingReminder, setUpcomingReminder] = useState<any>(null);
  const [userMap, setUserMap] = useState<Record<string, string>>({});
  const [refreshing, setRefreshing] = useState(false);

  const [addTxVisible, setAddTxVisible] = useState(false);
  const [addTxType, setAddTxType] = useState<'INCOME' | 'EXPENSE'>('INCOME');
  const [isReady, setIsReady] = useState(false);
  const [businessCurrency, setBusinessCurrency] = useState('INR');
  const [menuVisible, setMenuVisible] = useState(false);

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
    if (!ledger || !activeBusinessId || !customer) return;
    try {
      const data = await transactionService.getTransactions(ledger.businessId, customer.groupId || '', ledger.id);
      const balance = await transactionService.getRunningBalance(ledger.businessId, customer.groupId || '', ledger.id);

      const reminderRes = await database.select().from(reminders)
        .where(and(eq(reminders.relatedId, customer.id), eq(reminders.status, 'PENDING')))
        .limit(1);

      setTransactions(data);
      setRunningBalance(balance);
      if (reminderRes.length > 0) setUpcomingReminder(reminderRes[0]);

      // Fetch user names for updatedBy
      const userIds = new Set<string>();
      if (customer?.updatedBy) userIds.add(customer.updatedBy);
      data.forEach(t => { if (t.updatedBy) userIds.add(t.updatedBy); });

      if (userIds.size > 0) {
        const usersData = await database.select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, Array.from(userIds)));
        const map: Record<string, string> = {};
        usersData.forEach(u => {
          map[u.id] = u.name || u.email || 'Unknown User';
        });
        setUserMap(map);
      }
    } catch (e) {
      console.error('Error loading customer details data', e);
    }
  }, [ledger, activeBusinessId, customer]);

  useEffect(() => {
    const loadCustomer = async () => {
      try {
        const cust = await customerService.getById(id as string);
        if (!cust) throw new Error('Not found');
        setCustomer(cust);

        // Find ledger for customer
        const allLedgers = await ledgerRepository.getActiveLedgers(cust.businessId, cust.groupId || '');
        const custLedger = allLedgers.find(l => l.customerId === cust.id);
        if (custLedger) {
          setLedger(custLedger);
        }
      } catch (error) {
        CustomAlert.alert('Error', 'Customer not found.');
        router.back();
      }
    };
    loadCustomer();
  }, [id]);

  useFocusEffect(
    useCallback(() => {
      if (!ledger) return;
      loadData();

      // Refresh immediately whenever real-time Socket.IO sync updates SQLite
      const unsubscribe = onDataChanged(() => {
        loadData();
      });

      // Catch-up sync on focus (no 3s polling loop)
      import('../../src/sync/sync.service').then(({ SyncService }) => {
        SyncService.runSync().catch(() => {});
      }).catch(() => {});

      return () => {
        unsubscribe();
      };
    }, [ledger, loadData])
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

  const handleDelete = () => {
    CustomAlert.alert('Delete Customer', 'Are you sure you want to delete this customer? All their transactions will be soft-deleted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          if (!customer || !activeBusinessId) return;
          try {
            await customerService.deleteCustomer(activeBusinessId, customer.id);
            router.back();
          } catch (e: any) {
            CustomAlert.alert('Error', e.message || 'Failed to delete customer');
          }
        }
      }
    ]);
  };

  const toggleSelection = (transactionId: string) => {
    setSelectedTransactions(prev =>
      prev.includes(transactionId) ? prev.filter(id => id !== transactionId) : [...prev, transactionId]
    );
  };

  const handleTransactionPress = (transaction: Transaction) => {
    if (selectedTransactions.length > 0) {
      toggleSelection(transaction.id);
    } else {
      router.push(`/transactions/${transaction.id}?ledgerId=${ledger?.id}`);
    }
  };

  const handleTransactionLongPress = (transaction: Transaction) => {
    if (activeBusinessRole) {
      toggleSelection(transaction.id);
    }
  };

  const handleDeleteSelected = () => {
    CustomAlert.alert('Delete Transactions', `Are you sure you want to delete ${selectedTransactions.length} transactions?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          try {
            await Promise.all(selectedTransactions.map(id => transactionService.deleteTransaction(id)));
            setTransactions(prev => prev.filter(t => !selectedTransactions.includes(t.id)));
            setSelectedTransactions([]);
            if (ledger && customer) {
              const balance = await transactionService.getRunningBalance(ledger.businessId, customer.groupId || '', ledger.id);
              setRunningBalance(balance);
            }
          } catch (e: any) {
            CustomAlert.alert('Error', e.message || 'Failed to delete transactions');
          }
        }
      }
    ]);
  };

  const handleExportPDF = () => {
    if (customer && transactions) {
      generateLedgerPDF(customer, transactions, runningBalance);
    }
  };

  // Calculate chronological running balance for each transaction
  // Chronological order: oldest to newest
  const augmentedTransactions: AugmentedTransaction[] = useMemo(() => {
    const sortedAsc = [...transactions].sort((a, b) => a.date - b.date || a.createdAt - b.createdAt);
    let bal = 0;
    const balMap = new Map<string, number>();

    for (const t of sortedAsc) {
      if (['INCOME', 'GOT'].includes(t.type)) {
        bal += t.amount;
      } else if (['EXPENSE', 'GAVE'].includes(t.type)) {
        bal -= t.amount;
      }
      balMap.set(t.id, bal);
    }

    // Return in reverse chronological order (newest first)
    return transactions.map(t => ({
      ...t,
      rowBalance: balMap.get(t.id) ?? 0,
    }));
  }, [transactions]);

  // Date formatting helpers
  const formatDateHeader = (timestamp: number) => {
    const d = new Date(timestamp * 1000);
    const now = new Date();
    const isToday = d.toDateString() === now.toDateString();
    const yesterday = new Date(now);
    yesterday.setDate(now.getDate() - 1);
    const isYesterday = d.toDateString() === yesterday.toDateString();

    const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
    if (isToday) return `${dateStr} • Today`;
    if (isYesterday) return `${dateStr} • Yesterday`;
    return dateStr;
  };

  const formatTransactionTime = (timestamp: number) => {
    const d = new Date(timestamp * 1000);
    const dateStr = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: '2-digit' });
    const timeStr = d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
    return `${dateStr} • ${timeStr}`;
  };

  if (!isReady || !customer) {
    return (
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        <Stack.Screen options={{ headerShown: false }} />
      </View>
    );
  }

  // runningBalance < 0: customer owes us money ("You will get")
  // runningBalance > 0: advance received ("You will give")
  const absBalance = Math.abs(runningBalance);
  const balanceLabel = runningBalance < 0 ? 'You will get' : runningBalance > 0 ? 'You will give' : 'Settled';
  const balanceColor = runningBalance < 0 ? '#D32F2F' : runningBalance > 0 ? '#1B8755' : theme.colors.onSurface;

  const cardBorderColor = theme.dark ? 'rgba(255,255,255,0.1)' : '#E0E0E0';
  const tableHeaderBg = theme.dark ? '#1E1E1E' : '#F5F5F7';
  const headerBg = theme.dark ? theme.colors.surface : theme.colors.primary;
  const headerContentColor = theme.dark ? theme.colors.onSurface : '#FFFFFF';
  const headerSubColor = theme.dark ? theme.colors.onSurfaceVariant : 'rgba(255,255,255,0.75)';

  return (
    <>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
        {selectedTransactions.length > 0 ? (
          <Appbar.Header style={{ backgroundColor: theme.colors.primaryContainer }} statusBarHeight={insets.top}>
            <Appbar.Action icon="close" iconColor={theme.colors.onPrimaryContainer} onPress={() => setSelectedTransactions([])} />
            <Appbar.Content title={`${selectedTransactions.length} selected`} titleStyle={{ color: theme.colors.onPrimaryContainer }} />
            <Appbar.Action icon="delete" iconColor={theme.colors.onPrimaryContainer} onPress={handleDeleteSelected} />
          </Appbar.Header>
        ) : (
          <Appbar.Header style={{ backgroundColor: headerBg }} statusBarHeight={insets.top}>
            <Appbar.BackAction color={headerContentColor} onPress={() => router.back()} />
            <Appbar.Content
              title={customer.name}
              titleStyle={{ color: headerContentColor, fontWeight: '700', fontSize: 18 }}
              subtitle={customer.updatedBy && userMap[customer.updatedBy] ? `Updated by ${userMap[customer.updatedBy]}` : undefined}
              subtitleStyle={{ color: headerSubColor, fontSize: 12 }}
            />

            {/* Quick PDF export (available to OWNER and STAFF) */}
            <Appbar.Action icon="file-pdf-box" color={headerContentColor} onPress={handleExportPDF} />

            {/* Call icon in place of Edit */}
            <Appbar.Action
              icon="phone"
              color={headerContentColor}
              onPress={() => {
                if (customer.phone) {
                  Linking.openURL(`tel:${formatDialNumber(customer.phone, businessCurrency)}`);
                } else {
                  CustomAlert.alert('No Phone Number', 'This customer does not have a phone number saved. Tap the menu to edit.');
                }
              }}
            />

            {/* Three-dots menu in place of Delete (contains Edit & Delete) */}
            {activeBusinessRole && (
              <Menu
                visible={menuVisible}
                onDismiss={() => setMenuVisible(false)}
                contentStyle={{ backgroundColor: theme.colors.surface }}
                anchor={
                  <Appbar.Action
                    icon="dots-vertical"
                    color={headerContentColor}
                    onPress={() => setMenuVisible(true)}
                  />
                }
              >
                <Menu.Item
                  leadingIcon="pencil"
                  title={t('edit_customer')}
                  onPress={() => {
                    setMenuVisible(false);
                    router.push(`/customers/edit?id=${customer.id}`);
                  }}
                />
                <Menu.Item
                  leadingIcon="history"
                  title={t('activity_log')}
                  onPress={() => {
                    setMenuVisible(false);
                    router.push(`/folders/${customer.groupId || 'uncategorized'}/activity?customerId=${customer.id}`);
                  }}
                />
                {activeBusinessRole === 'OWNER' && (
                  <Menu.Item
                    leadingIcon="delete"
                    title={t('delete_customer')}
                    titleStyle={{ color: theme.colors.error }}
                    onPress={() => {
                      setMenuVisible(false);
                      handleDelete();
                    }}
                  />
                )}
              </Menu>
            )}
          </Appbar.Header>
        )}

        {/* Top Customer Summary Card - Kept intact as requested */}
        <Surface style={[styles.topSummaryCard, { backgroundColor: theme.colors.surface, borderColor: cardBorderColor }]} elevation={1}>
          <View style={styles.topSummaryRow}>
            <View>
              <Text style={[styles.topSummaryLabel, { color: theme.colors.onSurfaceVariant }]}>{balanceLabel}</Text>
              <Text style={[styles.topSummaryAmount, { color: balanceColor }]}>
                ₹ {absBalance.toLocaleString('en-IN')}
              </Text>
            </View>

            <TouchableOpacity
              style={[styles.reminderBtn, { borderColor: cardBorderColor }]}
              onPress={() => router.push(`/customers/reminder?customerId=${customer.id}`)}
              activeOpacity={0.7}
            >
              <IconButton icon="bell-outline" size={16} iconColor={theme.colors.primary} style={{ margin: 0 }} />
              <Text style={[styles.reminderBtnText, { color: theme.colors.primary }]}>
                {upcomingReminder ? t('reminder_set') : t('set_reminder')}
              </Text>
            </TouchableOpacity>
          </View>

          {upcomingReminder && (
            <View style={[styles.reminderBanner, { backgroundColor: theme.dark ? 'rgba(255,255,255,0.05)' : '#F0F4FF' }]}>
              <Text style={[styles.reminderBannerText, { color: theme.colors.onSurfaceVariant }]}>
                Due: {new Date(upcomingReminder.dueDate * 1000).toLocaleDateString()} ({upcomingReminder.title})
              </Text>
            </View>
          )}
        </Surface>

        {/* Table Column Subheaders matching Image 5: ENTRIES | YOU GAVE | YOU GOT */}
        <View style={[styles.tableHeaderRow, { backgroundColor: tableHeaderBg, borderBottomColor: cardBorderColor }]}>
          <View style={styles.entriesHeaderCol}>
            <Text style={[styles.tableHeaderText, { color: theme.colors.onSurfaceVariant }]}>ENTRIES</Text>
          </View>
          <View style={styles.amountHeaderWrapper}>
            <View style={styles.amountHeaderCell}>
              <Text style={[styles.tableHeaderText, { color: '#D32F2F', fontWeight: '700' }]}>YOU GAVE</Text>
            </View>
            <View style={styles.amountHeaderCell}>
              <Text style={[styles.tableHeaderText, { color: '#1B8755', fontWeight: '700' }]}>YOU GOT</Text>
            </View>
          </View>
        </View>

        {/* Transaction Entries List matching Image 5 */}
        {augmentedTransactions.length === 0 ? (
          <ScrollView
            contentContainerStyle={styles.emptyContainer}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
          >
            <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant }}>
              No entries found.
            </Text>
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 4 }}>
              Use the buttons below to record transactions.
            </Text>
          </ScrollView>
        ) : (
          <AnyFlashList
            data={augmentedTransactions}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
            renderItem={({ item, index }: { item: AugmentedTransaction; index: number }) => {
              const isGave = ['EXPENSE', 'GAVE'].includes(item.type);
              const isGot = ['INCOME', 'GOT'].includes(item.type);
              const isSelected = selectedTransactions.includes(item.id);

              // Show date header if it's the first item or date changed from previous item
              const prevItem = index > 0 ? augmentedTransactions[index - 1] : null;
              const showDateHeader =
                !prevItem ||
                new Date(item.date * 1000).toDateString() !== new Date(prevItem.date * 1000).toDateString();

              return (
                <View>
                  {showDateHeader && (
                    <View style={styles.dateHeaderContainer}>
                      <Text style={[styles.dateHeaderText, { color: theme.colors.onSurfaceVariant }]}>
                        {formatDateHeader(item.date)}
                      </Text>
                    </View>
                  )}

                  <TouchableOpacity
                    style={[
                      styles.txRow,
                      {
                        backgroundColor: isSelected
                          ? theme.colors.primaryContainer
                          : theme.colors.surface,
                        borderColor: cardBorderColor,
                      },
                    ]}
                    onPress={() => handleTransactionPress(item)}
                    onLongPress={() => handleTransactionLongPress(item)}
                    activeOpacity={0.7}
                  >
                    {/* Left Info Column: Date & Time, Running Balance, Note, Updater */}
                    <View style={styles.txLeftCol}>
                      <Text style={[styles.txDateTime, { color: theme.colors.onSurface }]} numberOfLines={1}>
                        {formatTransactionTime(item.date)}
                      </Text>
                      <Text
                        style={[
                          styles.txBalance,
                          {
                            color:
                              item.rowBalance < 0
                                ? '#D32F2F'
                                : item.rowBalance > 0
                                ? '#1B8755'
                                : theme.colors.onSurfaceVariant,
                          },
                        ]}
                      >
                        Bal. ₹ {Math.abs(item.rowBalance).toLocaleString('en-IN')}
                      </Text>
                      {item.note ? (
                        <Text style={[styles.txNote, { color: theme.colors.onSurfaceVariant }]} numberOfLines={1}>
                          {item.note}
                        </Text>
                      ) : null}
                      {item.updatedBy && userMap[item.updatedBy] ? (
                        <Text style={[styles.txNote, { color: theme.colors.onSurfaceVariant, fontStyle: 'normal', fontSize: 10 }]} numberOfLines={1}>
                          By {userMap[item.updatedBy]}
                        </Text>
                      ) : null}
                    </View>

                    {/* Right Amount Columns: YOU GAVE and YOU GOT matching Image 5 */}
                    <View style={styles.txAmountsRow}>
                      {/* YOU GAVE Cell */}
                      <View style={styles.txAmountCell}>
                        {isGave && (
                          <View
                            style={[
                              styles.amountBadge,
                              {
                                backgroundColor: theme.dark
                                  ? 'rgba(239, 83, 80, 0.15)'
                                  : '#FDEDEC',
                              },
                            ]}
                          >
                            <Text style={[styles.amountText, { color: '#D32F2F' }]}>
                              ₹ {item.amount.toLocaleString('en-IN')}
                            </Text>
                          </View>
                        )}
                      </View>

                      {/* YOU GOT Cell */}
                      <View style={styles.txAmountCell}>
                        {isGot && (
                          <View
                            style={[
                              styles.amountBadge,
                              {
                                backgroundColor: theme.dark
                                  ? 'rgba(76, 175, 80, 0.15)'
                                  : '#E8F5E9',
                              },
                            ]}
                          >
                            <Text style={[styles.amountText, { color: '#1B8755' }]}>
                              ₹ {item.amount.toLocaleString('en-IN')}
                            </Text>
                          </View>
                        )}
                      </View>
                    </View>
                  </TouchableOpacity>
                </View>
              );
            }}
            keyExtractor={(item: any) => item.id}
            estimatedItemSize={75}
            contentContainerStyle={{ paddingBottom: 110 + insets.bottom }}
          />
        )}

        {/* Persistent Bottom Action Bar matching Image 5: YOU GAVE ₹ / YOU GOT ₹ */}
        <View
          style={[
            styles.bottomActionBar,
            {
              backgroundColor: theme.colors.surface,
              borderTopColor: cardBorderColor,
              paddingBottom: Math.max(insets.bottom, 12),
            },
          ]}
        >
          <TouchableOpacity
            style={[styles.bottomActionBtn, { backgroundColor: '#C62828' }]}
            onPress={() => {
              setAddTxType('EXPENSE');
              setAddTxVisible(true);
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.bottomActionBtnText}>YOU GAVE ₹</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.bottomActionBtn, { backgroundColor: '#1B8755' }]}
            onPress={() => {
              setAddTxType('INCOME');
              setAddTxVisible(true);
            }}
            activeOpacity={0.85}
          >
            <Text style={styles.bottomActionBtnText}>YOU GOT ₹</Text>
          </TouchableOpacity>
        </View>

        {ledger && activeBusinessId && (
          <AddTransactionDialog
            visible={addTxVisible}
            onDismiss={() => setAddTxVisible(false)}
            ledgerId={ledger.id}
            initialType={addTxType}
            activeBusinessId={activeBusinessId}
            onSuccess={() => {
              loadData();
            }}
          />
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  topSummaryCard: {
    margin: 12,
    marginBottom: 8,
    padding: 16,
    borderRadius: 12,
    borderWidth: 1,
  },
  topSummaryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  topSummaryLabel: {
    fontSize: 14,
    fontWeight: '500',
  },
  topSummaryAmount: {
    fontSize: 24,
    fontWeight: '700',
    marginTop: 4,
  },
  reminderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
  },
  reminderBtnText: {
    fontSize: 13,
    fontWeight: '600',
  },
  reminderBanner: {
    marginTop: 10,
    padding: 8,
    borderRadius: 6,
  },
  reminderBannerText: {
    fontSize: 12,
  },
  tableHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  entriesHeaderCol: {
    flex: 1.1,
  },
  amountHeaderWrapper: {
    flex: 1.2,
    flexDirection: 'row',
  },
  amountHeaderCell: {
    flex: 1,
    alignItems: 'center',
  },
  tableHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  dateHeaderContainer: {
    alignItems: 'center',
    marginVertical: 10,
  },
  dateHeaderText: {
    fontSize: 12,
    fontWeight: '500',
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
  },
  txLeftCol: {
    flex: 1.1,
    justifyContent: 'center',
  },
  txDateTime: {
    fontSize: 13,
    fontWeight: '500',
  },
  txBalance: {
    fontSize: 12,
    fontWeight: '600',
    marginTop: 3,
  },
  txNote: {
    fontSize: 11,
    marginTop: 2,
    fontStyle: 'italic',
  },
  txAmountsRow: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
  },
  txAmountCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  amountBadge: {
    width: '100%',
    paddingVertical: 12,
    paddingHorizontal: 6,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  amountText: {
    fontSize: 14,
    fontWeight: '700',
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  bottomActionBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    padding: 12,
    gap: 12,
    borderTopWidth: 1,
  },
  bottomActionBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  bottomActionBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
    fontSize: 15,
    letterSpacing: 0.6,
  },
});
