import React, { useState, useCallback } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl } from 'react-native';
import { Text, useTheme, Appbar, List, Surface, IconButton } from 'react-native-paper';
import { useRouter, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { database } from '../../../src/database';
import { activityLogs, customers, ledgers, transactions, users } from '../../../src/database/schema';
import { eq, desc, inArray, and, sql } from 'drizzle-orm';
import { useBusinessStore } from '../../../src/store/businessStore';
import { CustomAlert } from '../../../src/providers/AlertProvider';
import { onDataChanged } from '../../../src/sync/socket.client';

interface ActivityDisplayItem {
  id: string;
  logId?: string;
  user: string;
  action: string;
  time: string;
  timestamp: number;
  icon: string;
  color: string;
}

function formatTimeAgo(ts: number): string {
  const ms = ts > 1e11 ? ts : ts * 1000;
  const diffSec = Math.floor((Date.now() - ms) / 1000);
  if (diffSec < 60) return 'Just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  return new Date(ms).toLocaleString();
}

export default function FolderActivityScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id, customerId } = useLocalSearchParams<{ id: string; customerId?: string }>();
  const { activeBusinessId, activeBusinessRole } = useBusinessStore();

  const [items, setItems] = useState<ActivityDisplayItem[]>([]);
  const [refreshing, setRefreshing] = useState(false);

  const isOwner = activeBusinessRole === 'OWNER';

  const loadActivity = useCallback(async () => {
    if (!activeBusinessId) return;
    try {
      // Load ALL lifetime activity logs (no limit) until Owner explicitly deletes them
      const logs = await database
        .select()
        .from(activityLogs)
        .where(and(eq(activityLogs.businessId, activeBusinessId), sql`${activityLogs.deletedAt} IS NULL`))
        .orderBy(desc(activityLogs.createdAt));

      const folderCusts = await database
        .select()
        .from(customers)
        .where(
          customerId
            ? eq(customers.id, customerId)
            : and(eq(customers.businessId, activeBusinessId), eq(customers.groupId, id as string))
        );
      const folderCustIds = new Set(folderCusts.map(c => c.id));

      const userIds = new Set<string>();
      logs.forEach(l => { if (l.userId) userIds.add(l.userId); });
      folderCusts.forEach(c => { if (c.updatedBy) userIds.add(c.updatedBy); });

      const userMap: Record<string, string> = {};
      if (userIds.size > 0) {
        const userRows = await database
          .select({ id: users.id, name: users.name, email: users.email })
          .from(users)
          .where(inArray(users.id, Array.from(userIds)));
        userRows.forEach(u => {
          userMap[u.id] = u.name || u.email || 'Team Member';
        });
      }

      const displayList: ActivityDisplayItem[] = [];

      for (const log of logs) {
        // Role-based filtering: STAFF only sees added (CREATE); OWNER sees added, edited, and deleted
        if (!isOwner && log.action !== 'CREATE') {
          continue;
        }

        let meta: any = {};
        if (log.metadata) {
          try {
            meta = typeof log.metadata === 'string' ? JSON.parse(log.metadata) : log.metadata;
          } catch {}
        }

        if (customerId) {
          // Customer Activity: only activities for this specific customer
          const isThisCustomer =
            meta.customerId === customerId ||
            (log.entityType === 'CUSTOMER' && log.entityId === customerId);
          if (!isThisCustomer) continue;
        } else {
          // Folder Activity: strictly folder & customer-level activities (separate from customer transactions)
          if (log.entityType === 'TRANSACTION') continue;
          const matchesGroup = meta.groupId === id;
          const matchesCustomer = meta.customerId && folderCustIds.has(meta.customerId);
          const matchesEntity = log.entityType === 'CUSTOMER' && folderCustIds.has(log.entityId);
          if (id !== 'uncategorized' && !matchesGroup && !matchesCustomer && !matchesEntity) {
            continue;
          }
        }

        const actor = userMap[log.userId] || meta.userName || 'Team Member';
        const custLabel = meta.customerName ? ` "${meta.customerName}"` : '';
        const amtLabel = meta.amount !== undefined ? ` ₹${Number(meta.amount).toLocaleString('en-IN')}` : '';
        const txTypeLabel = meta.txType ? (['INCOME', 'GOT'].includes(meta.txType) ? ' (YOU GOT)' : ' (YOU GAVE)') : '';

        let actionTitle = `${actor} ${log.action.toLowerCase()} ${log.entityType.toLowerCase()}`;
        let icon = 'history';
        let color = theme.colors.primary;

        if (log.entityType === 'CUSTOMER') {
          if (log.action === 'CREATE') {
            actionTitle = `${actor} added new customer${custLabel}`;
            icon = 'account-plus';
            color = '#16a34a';
          } else if (log.action === 'UPDATE') {
            const changes = Array.isArray(meta.changes) ? meta.changes : [];
            if (changes.length > 0) {
              const parts = changes.map((ch: any) => {
                if (ch.from !== undefined && ch.to !== undefined) {
                  return `Updated ${ch.label} from "${ch.from}" to "${ch.to}"`;
                }
                return `Updated ${ch.label}`;
              });
              actionTitle = `${actor}: ${parts.join(', ')}`;
            } else {
              actionTitle = `${actor} edited customer${custLabel}`;
            }
            icon = 'account-edit';
            color = '#0284c7';
          } else if (log.action === 'DELETE') {
            actionTitle = `${actor} deleted customer${custLabel}`;
            icon = 'account-remove';
            color = '#dc2626';
          }
        } else if (log.entityType === 'TRANSACTION') {
          if (log.action === 'CREATE') {
            actionTitle = `${actor} added${amtLabel}${txTypeLabel}${custLabel ? ` for${custLabel}` : ''}`;
            icon = 'cash-plus';
            color = '#16a34a';
          } else if (log.action === 'UPDATE') {
            const changes = Array.isArray(meta.changes) ? meta.changes : [];
            if (changes.length > 0) {
              const parts = changes.map((ch: any) => {
                if (ch.field === 'amount') {
                  return `Changed transaction amount from ₹${Number(ch.from).toLocaleString('en-IN')} to ₹${Number(ch.to).toLocaleString('en-IN')}`;
                }
                if (ch.from !== undefined && ch.to !== undefined) {
                  return `Changed ${ch.label} from "${ch.from}" to "${ch.to}"`;
                }
                return `Updated ${ch.label}`;
              });
              actionTitle = `${actor}: ${parts.join(', ')}${custLabel ? ` (${custLabel.trim()})` : ''}`;
            } else {
              actionTitle = `${actor} edited transaction${amtLabel}${txTypeLabel}${custLabel ? ` for${custLabel}` : ''}`;
            }
            icon = 'pencil';
            color = '#0284c7';
          } else if (log.action === 'DELETE') {
            actionTitle = `${actor} deleted transaction${amtLabel}${txTypeLabel}${custLabel ? ` for${custLabel}` : ''}`;
            icon = 'delete';
            color = '#dc2626';
          }
        }

        displayList.push({
          id: log.id,
          logId: log.id,
          user: actor,
          action: actionTitle,
          time: formatTimeAgo(log.createdAt),
          timestamp: log.createdAt,
          icon,
          color,
        });
      }

      // Fallback synthesis for older records created before activity_logs tracking
      if (displayList.length === 0) {
        if (customerId && folderCusts.length > 0) {
          const cust = folderCusts[0];
          const custLedgers = await database.select().from(ledgers).where(eq(ledgers.customerId, customerId));
          const ledgerIds = custLedgers.map(l => l.id);
          if (ledgerIds.length > 0) {
            const txRows = await database
              .select()
              .from(transactions)
              .where(inArray(transactions.ledgerId, ledgerIds))
              .orderBy(desc(transactions.createdAt));

            const txUserIds = new Set<string>();
            txRows.forEach(t => { if (t.updatedBy) txUserIds.add(t.updatedBy); });
            if (txUserIds.size > 0) {
              const extraUsers = await database
                .select({ id: users.id, name: users.name, email: users.email })
                .from(users)
                .where(inArray(users.id, Array.from(txUserIds)));
              extraUsers.forEach(u => {
                userMap[u.id] = u.name || u.email || 'Team Member';
              });
            }

            for (const t of txRows) {
              const isDeleted = !!t.deletedAt;
              if (!isOwner && isDeleted) continue;
              const actor = (t.updatedBy && userMap[t.updatedBy]) || 'Owner';
              const txLabel = ['INCOME', 'GOT'].includes(t.type) ? '(YOU GOT)' : '(YOU GAVE)';
              displayList.push({
                id: `tx_${t.id}`,
                user: actor,
                action: isDeleted
                  ? `${actor} deleted ₹${t.amount.toLocaleString('en-IN')} ${txLabel} for "${cust.name}"`
                  : `${actor} added ₹${t.amount.toLocaleString('en-IN')} ${txLabel} for "${cust.name}"`,
                time: formatTimeAgo(t.updatedAt || t.createdAt),
                timestamp: t.updatedAt || t.createdAt,
                icon: isDeleted ? 'delete' : 'cash-plus',
                color: isDeleted ? '#dc2626' : '#16a34a',
              });
            }
          }
        } else if (!customerId && folderCusts.length > 0) {
          for (const c of folderCusts) {
            const isDeleted = !!c.deletedAt;
            if (!isOwner && isDeleted) continue;
            const actor = (c.updatedBy && userMap[c.updatedBy]) || 'Owner';
            displayList.push({
              id: `cust_${c.id}`,
              user: actor,
              action: isDeleted ? `${actor} deleted customer "${c.name}"` : `${actor} added customer "${c.name}"`,
              time: formatTimeAgo(c.updatedAt || c.createdAt),
              timestamp: c.updatedAt || c.createdAt,
              icon: isDeleted ? 'account-remove' : 'account-plus',
              color: isDeleted ? '#dc2626' : '#16a34a',
            });
          }
        }
        displayList.sort((a, b) => b.timestamp - a.timestamp);
      }

      setItems(displayList);
    } catch (e) {
      console.error('Failed to load folder activity:', e);
    }
  }, [activeBusinessId, id, customerId, isOwner, theme.colors.primary]);

  useFocusEffect(
    useCallback(() => {
      loadActivity();
      const unsubscribe = onDataChanged(() => {
        loadActivity();
      });
      import('../../../src/sync/sync.service').then(({ SyncService }) => {
        SyncService.runSync().catch(() => {});
      }).catch(() => {});
      return () => {
        unsubscribe();
      };
    }, [loadActivity])
  );

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      const { SyncService } = await import('../../../src/sync/sync.service');
      await SyncService.runSync();
    } catch {}
    await loadActivity();
    setRefreshing(false);
  };

  const handleDeleteSingleLog = (logId: string) => {
    if (!isOwner) return;
    CustomAlert.alert('Delete Activity', 'Remove this activity log entry permanently?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const now = Math.floor(Date.now() / 1000);
          await database
            .update(activityLogs)
            .set({ deletedAt: now, updatedAt: now, syncStatus: 0 })
            .where(eq(activityLogs.id, logId));
          setItems(prev => prev.filter(item => item.logId !== logId));
          import('../../../src/sync/sync.service').then(({ SyncService }) => SyncService.runSync().catch(() => {})).catch(() => {});
        },
      },
    ]);
  };

  const handleClearAllLogs = () => {
    if (!isOwner || items.length === 0) return;
    const logIds = items.map(i => i.logId).filter(Boolean) as string[];
    if (logIds.length === 0) return;

    CustomAlert.alert(
      customerId ? 'Clear Customer Activity' : 'Clear Folder Activity',
      `Delete all ${logIds.length} activity entries? Only the Owner can do this.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear All',
          style: 'destructive',
          onPress: async () => {
            const now = Math.floor(Date.now() / 1000);
            await database
              .update(activityLogs)
              .set({ deletedAt: now, updatedAt: now, syncStatus: 0 })
              .where(inArray(activityLogs.id, logIds));
            setItems([]);
            import('../../../src/sync/sync.service').then(({ SyncService }) => SyncService.runSync().catch(() => {})).catch(() => {});
          },
        },
      ]
    );
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title={customerId ? 'Customer Activity' : 'Folder Activity'} />
        {isOwner && items.some(i => i.logId) && (
          <Appbar.Action icon="delete-sweep" color={theme.colors.error} onPress={handleClearAllLogs} />
        )}
      </Appbar.Header>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {items.length === 0 ? (
          <View style={styles.empty}>
            <Text variant="bodyLarge" style={{ color: theme.colors.onSurfaceVariant }}>
              {customerId ? 'No customer activity recorded yet.' : 'No folder activity recorded yet.'}
            </Text>
          </View>
        ) : (
          <Surface style={[styles.surface, { backgroundColor: theme.colors.surface }]} elevation={1}>
            {items.map((log, i) => (
              <List.Item
                key={log.id}
                title={log.action}
                titleNumberOfLines={2}
                description={`${log.time}`}
                left={props => <List.Icon {...props} icon={log.icon} color={log.color} />}
                right={props =>
                  isOwner && log.logId ? (
                    <IconButton
                      {...props}
                      icon="delete-outline"
                      size={18}
                      iconColor={theme.colors.error}
                      onPress={() => handleDeleteSingleLog(log.logId!)}
                    />
                  ) : null
                }
                style={i < items.length - 1 ? [styles.divider, { borderBottomColor: theme.dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.06)' }] : undefined}
              />
            ))}
          </Surface>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, paddingBottom: 40 },
  surface: { borderRadius: 12, overflow: 'hidden' },
  divider: { borderBottomWidth: 1 },
  empty: { padding: 48, alignItems: 'center' },
});
