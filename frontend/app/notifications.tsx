import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView, RefreshControl, TouchableOpacity } from 'react-native';
import { Appbar, useTheme, Surface, Text, IconButton, Divider, SegmentedButtons, FAB, Button, Chip, Badge, Avatar } from 'react-native-paper';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '../src/store/authStore';
import { useBusinessStore } from '../src/store/businessStore';
import { useNotifications } from '../src/notifications/useNotifications';
import { notificationService } from '../src/services/notification.service';
import { folderInviteService } from '../src/services/folderInvite.service';
import { onAccessRequestChanged } from '../src/sync/socket.client';
import { CustomAlert } from '../src/providers/AlertProvider';
import { useRouter } from 'expo-router';

const formatSafeTimestamp = (ts?: number | null): string => {
  if (!ts) return '';
  // If ts is > 1e11, it is already in milliseconds; otherwise it is in seconds
  const ms = ts > 1e11 ? ts : ts * 1000;
  return new Date(ms).toLocaleString();
};

export default function NotificationsScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  
  const { user } = useAuthStore();
  const { activeBusinessId } = useBusinessStore();
  
  const { 
    notifications, 
    reminders, 
    loading, 
    refresh, 
    markAllRead, 
    markNotificationRead,
    updateReminderStatus,
    deleteReminder
  } = useNotifications(activeBusinessId, user?.id ?? null);
  
  const [tab, setTab] = useState('notifications');
  const [refreshing, setRefreshing] = useState(false);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [selectedRoles, setSelectedRoles] = useState<Record<string, string>>({});
  const [approving, setApproving] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);

  const ROLE_OPTIONS = ['STAFF', 'MANAGER', 'WORKER'] as const;

  const loadPendingRequests = async () => {
    try {
      const list = await folderInviteService.getPendingRequests();
      setPendingRequests(list);
    } catch {}
  };

  useEffect(() => {
    notificationService.fetchServerNotifications(user?.id ?? undefined).then(() => {
      refresh();
    });
    loadPendingRequests();
    const unsub = onAccessRequestChanged(() => {
      loadPendingRequests();
    });
    return () => unsub();
  }, []);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        notificationService.fetchServerNotifications(user?.id ?? undefined),
        loadPendingRequests(),
      ]);
    } catch {}
    await refresh();
    setRefreshing(false);
  };

  const handleApproveRequest = async (request: any) => {
    const key = request.userId || request.id;
    const assignedRole = selectedRoles[key];
    if (!assignedRole) {
      CustomAlert.alert('Select Role', 'Please select a role before approving.');
      return;
    }
    setApproving(key);
    try {
      await folderInviteService.approvePendingRequest(request.token, request.userId, assignedRole);
      CustomAlert.alert('Approved!', `${request.requesterName || 'Team member'} has been approved as ${assignedRole}.`);
      setPendingRequests((prev) => prev.filter((r) => (r.userId || r.id) !== key));
    } catch (e: any) {
      CustomAlert.alert('Approval Failed', e.message);
    } finally {
      setApproving(null);
    }
  };

  const handleRejectRequest = async (request: any) => {
    const key = request.userId || request.id;
    setRejecting(key);
    try {
      await folderInviteService.rejectPendingRequest(request.token, request.userId);
      CustomAlert.alert('Rejected', `Access request from ${request.requesterName || 'team member'} was rejected.`);
      setPendingRequests((prev) => prev.filter((r) => (r.userId || r.id) !== key));
    } catch (e: any) {
      CustomAlert.alert('Rejection Failed', e.message);
    } finally {
      setRejecting(null);
    }
  };

  const renderPendingRequests = () => {
    if (pendingRequests.length === 0) return null;
    return (
      <View style={{ paddingHorizontal: 16, paddingBottom: 12 }}>
        <Text variant="labelLarge" style={{ color: theme.colors.primary, marginBottom: 8, fontWeight: '700' }}>
          Pending Access Requests ({pendingRequests.length})
        </Text>
        {pendingRequests.map((req, idx) => {
          const key = req.userId || req.id || String(idx);
          const currentRole = selectedRoles[key];
          const reqName = req.requesterName || 'Team Member';
          const isBusy = approving === key || rejecting === key;

          return (
            <Surface
              key={key}
              style={{
                padding: 14,
                borderRadius: 12,
                marginBottom: 10,
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.primary,
                borderWidth: 1.5,
              }}
              elevation={2}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                  <Avatar.Text
                    size={36}
                    label={reqName.slice(0, 2).toUpperCase()}
                    style={{ backgroundColor: theme.colors.primary }}
                    color="#000000"
                  />
                  <View style={{ flex: 1 }}>
                    <Text variant="titleSmall" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
                      {reqName}
                    </Text>
                    <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
                      {req.businessName || 'Business'}
                    </Text>
                  </View>
                </View>
                <Badge size={22} style={{ backgroundColor: theme.colors.secondaryContainer, color: theme.colors.onSecondaryContainer }}>
                  PENDING
                </Badge>
              </View>

              <Text variant="labelMedium" style={{ marginTop: 12, marginBottom: 6, color: theme.colors.onSurfaceVariant }}>
                Assign Role
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                {ROLE_OPTIONS.map((roleOpt) => {
                  const isSelected = currentRole === roleOpt;
                  const label = roleOpt.charAt(0) + roleOpt.slice(1).toLowerCase();
                  return (
                    <Chip
                      key={roleOpt}
                      selected={isSelected}
                      onPress={() => setSelectedRoles((prev) => ({ ...prev, [key]: roleOpt }))}
                      style={{
                        flex: 1,
                        justifyContent: 'center',
                        backgroundColor: isSelected ? theme.colors.primary : theme.colors.surfaceVariant,
                      }}
                      textStyle={{
                        color: isSelected ? '#000000' : theme.colors.onSurfaceVariant,
                        fontWeight: isSelected ? '700' : '500',
                        fontSize: 12,
                        textAlign: 'center',
                      }}
                    >
                      {label}
                    </Chip>
                  );
                })}
              </View>

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Button
                  mode="contained"
                  icon="check"
                  buttonColor={theme.colors.primary}
                  textColor="#000000"
                  loading={approving === key}
                  disabled={!currentRole || isBusy}
                  onPress={() => handleApproveRequest(req)}
                  style={{ flex: 1, borderRadius: 10 }}
                >
                  Approve
                </Button>
                <Button
                  mode="outlined"
                  icon="close"
                  textColor={theme.colors.error}
                  loading={rejecting === key}
                  disabled={isBusy}
                  onPress={() => handleRejectRequest(req)}
                  style={{ flex: 1, borderRadius: 10, borderColor: theme.colors.error }}
                >
                  Reject
                </Button>
              </View>
            </Surface>
          );
        })}
      </View>
    );
  };

  const renderNotifications = () => {
    if (notifications.length === 0 && pendingRequests.length === 0) {
      return (
        <View style={styles.empty}>
          <Text style={{ fontSize: 40, marginBottom: 16 }}>📭</Text>
          <Text variant="titleMedium" style={{ color: theme.colors.onSurface }}>No Notifications</Text>
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>You're all caught up!</Text>
        </View>
      );
    }
    
    return notifications.map((n, i) => (
      <View key={n.id}>
        <TouchableOpacity
          activeOpacity={0.75}
          onPress={() => {
            if (!n.isRead) markNotificationRead(n.id);
          }}
        >
          <Surface 
            style={[styles.item, { backgroundColor: n.isRead ? theme.colors.surface : theme.colors.primaryContainer }]} 
            elevation={0}
          >
            <View style={{ flex: 1 }}>
              <Text variant="titleSmall" style={{ color: n.isRead ? theme.colors.onSurface : theme.colors.onPrimaryContainer, fontWeight: n.isRead ? '400' : '700' }}>
                {n.title}
              </Text>
              <Text variant="bodyMedium" style={{ color: n.isRead ? theme.colors.onSurfaceVariant : theme.colors.onPrimaryContainer, marginTop: 4 }}>
                {n.body}
              </Text>
              <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant, marginTop: 8 }}>
                {formatSafeTimestamp(n.createdAt)}
              </Text>
            </View>
            {!n.isRead && (
              <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 8 }}>
                <IconButton
                  icon="check"
                  size={20}
                  iconColor={theme.colors.primary}
                  onPress={() => markNotificationRead(n.id)}
                  style={{ margin: 0 }}
                />
                <View style={[styles.unreadDot, { backgroundColor: theme.colors.primary, marginLeft: 4 }]} />
              </View>
            )}
          </Surface>
        </TouchableOpacity>
        {i < notifications.length - 1 && <Divider />}
      </View>
    ));
  };

  const renderReminders = () => {
    if (reminders.length === 0) {
      return (
        <View style={styles.empty}>
          <Text style={{ fontSize: 40, marginBottom: 16 }}>🔔</Text>
          <Text variant="titleMedium" style={{ color: theme.colors.onSurface }}>No Reminders</Text>
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>Add a reminder to track payments or tasks.</Text>
        </View>
      );
    }

    return reminders.map((r, i) => {
      const isOverdue = (r.dueDate * 1000) < Date.now() && r.status === 'PENDING';
      const isCompleted = r.status === 'COMPLETED';

      return (
        <View key={r.id}>
          <Surface style={[styles.item, { backgroundColor: theme.colors.surface }]} elevation={0}>
            <View style={{ flex: 1 }}>
              <Text variant="titleSmall" style={{ 
                color: isCompleted ? theme.colors.onSurfaceVariant : (isOverdue ? theme.colors.error : theme.colors.onSurface),
                textDecorationLine: isCompleted ? 'line-through' : 'none'
              }}>
                {r.title}
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                <Text style={{ fontSize: 12 }}>{isOverdue ? '⚠️ ' : '⏳ '}</Text>
                <Text variant="bodySmall" style={{ color: isOverdue ? theme.colors.error : theme.colors.onSurfaceVariant }}>
                  Due: {formatSafeTimestamp(r.dueDate)}
                </Text>
                {r.status === 'SNOOZED' && <Text variant="labelSmall" style={{ marginLeft: 8, color: theme.colors.primary }}>(Snoozed)</Text>}
              </View>
            </View>
            
            <View style={{ flexDirection: 'row' }}>
              {!isCompleted && (
                <IconButton 
                  icon="check-circle-outline" 
                  iconColor={theme.colors.primary}
                  size={20}
                  onPress={() => updateReminderStatus(r.id, 'COMPLETED')}
                />
              )}
              {!isCompleted && (
                <IconButton 
                  icon="alarm-snooze" 
                  iconColor={theme.colors.onSurfaceVariant}
                  size={20}
                  onPress={() => {
                    const newDate = new Date(Date.now() + 24 * 60 * 60 * 1000); // Snooze 1 day
                    updateReminderStatus(r.id, 'SNOOZED', newDate);
                  }}
                />
              )}
              <IconButton 
                icon="delete-outline" 
                iconColor={theme.colors.error}
                size={20}
                onPress={() => deleteReminder(r.id)}
              />
            </View>
          </Surface>
          {i < reminders.length - 1 && <Divider />}
        </View>
      );
    });
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.surface }} statusBarHeight={insets.top}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title="Notification Center" />
        <Appbar.Action icon="cog" onPress={() => (router as any).push('/settings/notifications')} />
        {tab === 'notifications' && <Appbar.Action icon="check-all" onPress={markAllRead} />}
      </Appbar.Header>

      <View style={styles.segmentContainer}>
        <SegmentedButtons
          value={tab}
          onValueChange={setTab}
          buttons={[
            { value: 'notifications', label: 'Alerts' },
            { value: 'reminders', label: 'Reminders' },
          ]}
        />
      </View>

      <ScrollView 
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {tab === 'notifications' ? (
          <>
            {renderPendingRequests()}
            {renderNotifications()}
          </>
        ) : (
          renderReminders()
        )}
        <View style={{ height: 80 }} />
      </ScrollView>

      {tab === 'reminders' && (
        <FAB
          icon="plus"
          style={[styles.fab, { backgroundColor: theme.colors.primary }]}
          color={theme.colors.onPrimary}
          onPress={() => (router as any).push('/reminders/new')}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  segmentContainer: { paddingHorizontal: 16, paddingVertical: 12 },
  item: { flexDirection: 'row', padding: 16, alignItems: 'center' },
  unreadDot: { width: 10, height: 10, borderRadius: 5, marginLeft: 16 },
  empty: { padding: 40, alignItems: 'center', marginTop: 40 },
  fab: { position: 'absolute', margin: 16, right: 0, bottom: 0 },
});
