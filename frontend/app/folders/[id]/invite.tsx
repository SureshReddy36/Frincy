import React, { useState, useEffect, useRef } from 'react';
import { View, StyleSheet, Share, ScrollView } from 'react-native';
import { Text, useTheme, Appbar, Button, Surface, ActivityIndicator, IconButton, Badge, Chip, Avatar } from 'react-native-paper';
import { useLocalSearchParams, useRouter } from 'expo-router';
import QRCode from 'react-native-qrcode-svg';
import { folderInviteService } from '../../../src/services/folderInvite.service';
import { useBusinessStore } from '../../../src/store/businessStore';
import * as Clipboard from 'expo-clipboard';
import { CustomAlert } from '../../../src/providers/AlertProvider';
import Constants from 'expo-constants';
import { onAccessRequestChanged } from '../../../src/sync/socket.client';

export default function FolderInviteScreen() {
  const { id } = useLocalSearchParams();
  const theme = useTheme();
  const router = useRouter();
  const { activeBusinessId, activeBusinessRole } = useBusinessStore();

  const [token, setToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [selectedRoles, setSelectedRoles] = useState<Record<string, string>>({});
  const [approving, setApproving] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const pollIntervalRef = useRef<any>(null);

  const ROLE_OPTIONS = ['STAFF', 'MANAGER', 'WORKER'] as const;

  useEffect(() => {
    if (activeBusinessRole !== 'OWNER') {
      CustomAlert.alert('Permission Denied', 'Only the business owner can share folder QR and invite codes.');
      router.back();
      return;
    }
    generateToken();
  }, [activeBusinessRole]);

  // Live polling for join requests while the owner is on this screen (across all tokens for this owner)
  useEffect(() => {
    if (activeBusinessRole !== 'OWNER') return;

    const checkPending = async () => {
      try {
        const requests = await folderInviteService.getPendingRequests();
        setPendingRequests(requests);
      } catch {}
    };

    checkPending();
    pollIntervalRef.current = setInterval(checkPending, 3500);
    const unsub = onAccessRequestChanged(() => {
      checkPending();
    });

    return () => {
      unsub();
      if (pollIntervalRef.current) clearInterval(pollIntervalRef.current);
    };
  }, [activeBusinessRole]);

  const generateToken = async () => {
    if (!activeBusinessId || !id) return;
    setLoading(true);
    try {
      const invite = await folderInviteService.generateInvite(activeBusinessId, id as string, 5);
      setToken(invite.token);
    } catch (e: any) {
      CustomAlert.alert('Error', e.message);
      router.back();
    } finally {
      setLoading(false);
    }
  };

  const handleApprove = async (request: any) => {
    const reqToken = request.token || token;
    if (!reqToken) return;
    const key = request.userId || request.id;
    const assignedRole = selectedRoles[key];
    if (!assignedRole) {
      CustomAlert.alert('Select Role', 'Please select a role before approving.');
      return;
    }
    setApproving(key);
    try {
      await folderInviteService.approvePendingRequest(reqToken, request.userId || undefined, assignedRole);
      CustomAlert.alert('Approved!', `${request.requesterName || 'Team member'} has been approved as ${assignedRole}.`);
      setPendingRequests((prev) => prev.filter((r) => (r.userId || r.id) !== key));
    } catch (e: any) {
      CustomAlert.alert('Approval Failed', e.message);
    } finally {
      setApproving(null);
    }
  };

  const handleReject = async (request: any) => {
    const reqToken = request.token || token;
    if (!reqToken) return;
    const key = request.userId || request.id;
    setRejecting(key);
    try {
      await folderInviteService.rejectPendingRequest(reqToken, request.userId || undefined);
      CustomAlert.alert('Rejected', `Access request from ${request.requesterName || 'team member'} was rejected.`);
      setPendingRequests((prev) => prev.filter((r) => (r.userId || r.id) !== key));
    } catch (e: any) {
      CustomAlert.alert('Rejection Failed', e.message);
    } finally {
      setRejecting(null);
    }
  };

  const devHost = Constants.expoConfig?.hostUri?.split(':')[0] || '192.168.31.102';
  const defaultBase = `http://${devHost}:3000`;
  const baseUrl = process.env.EXPO_PUBLIC_API_URL
    ? process.env.EXPO_PUBLIC_API_URL.replace(/\/api\/v1\/?$/, '')
    : defaultBase;
  const webInviteLink = `${baseUrl}/join?token=${token}`;

  const copyToClipboard = async (text: string) => {
    await Clipboard.setStringAsync(text);
    CustomAlert.alert('Copied!', 'Copied to clipboard.');
  };

  const handleShare = async () => {
    try {
      await Share.share({
        message: `Join my business on Frincy!\n\nInvite Code: ${token}\n\nTap to join:\n${webInviteLink}`,
      });
    } catch (error: any) {
      CustomAlert.alert('Error', error.message);
    }
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.background }}>
        <Appbar.BackAction onPress={() => router.back()} />
        <Appbar.Content title="Share Business" />
      </Appbar.Header>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={theme.colors.primary} />
          <Text style={{ marginTop: 16, color: theme.colors.onSurfaceVariant }}>Generating Secure Link...</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          
          {/* Real-time Access Request & Approval Card */}
          {pendingRequests.map((req, idx) => {
            const key = req.userId || req.id;
            const currentRole = selectedRoles[key];
            const reqName = req.requesterName || 'Team Member';
            const reqTime = req.createdAt ? new Date(req.createdAt).toLocaleString() : 'Just now';
            const isBusy = approving === key || rejecting === key;

            return (
              <Surface
                key={key + idx}
                style={[
                  styles.pendingCard,
                  {
                    backgroundColor: theme.colors.surface,
                    borderColor: theme.colors.primary,
                    borderWidth: 1.5,
                  },
                ]}
                elevation={2}
              >
                <View style={styles.pendingHeaderRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }}>
                    {req.requesterAvatarUrl ? (
                      <Avatar.Image size={40} source={{ uri: req.requesterAvatarUrl }} />
                    ) : (
                      <Avatar.Text
                        size={40}
                        label={reqName.slice(0, 2).toUpperCase()}
                        style={{ backgroundColor: theme.colors.primary }}
                        color="#000000"
                      />
                    )}
                    <View style={{ flex: 1 }}>
                      <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.onSurface }}>
                        {reqName}
                      </Text>
                      <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
                        {reqTime}
                      </Text>
                    </View>
                  </View>
                  <Badge size={22} style={{ backgroundColor: theme.colors.secondaryContainer, color: theme.colors.onSecondaryContainer }}>
                    PENDING
                  </Badge>
                </View>

                <Text variant="labelMedium" style={{ marginTop: 14, marginBottom: 8, color: theme.colors.onSurfaceVariant }}>
                  Assign Role
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 14 }}>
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
                          fontSize: 13,
                          textAlign: 'center',
                        }}
                      >
                        {label}
                      </Chip>
                    );
                  })}
                </View>

                <View style={styles.pendingActionRow}>
                  <Button
                    mode="contained"
                    icon="check"
                    buttonColor={theme.colors.primary}
                    textColor="#000000"
                    loading={approving === key}
                    disabled={!currentRole || isBusy}
                    onPress={() => handleApprove(req)}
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
                    onPress={() => handleReject(req)}
                    style={{ flex: 1, borderRadius: 10, borderColor: theme.colors.error }}
                  >
                    Reject
                  </Button>
                </View>
              </Surface>
            );
          })}

          <Surface
            style={[
              styles.qrCard,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                borderWidth: 1,
              },
            ]}
            elevation={1}
          >
            <Text variant="titleLarge" style={[styles.title, { color: theme.colors.onSurface }]}>
              Scan to Join
            </Text>
            
            <View
              style={[
                styles.qrContainer,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.primary,
                  borderWidth: 2,
                },
              ]}
            >
              <QRCode
                value={webInviteLink}
                size={220}
                color={theme.colors.primary}
                backgroundColor={theme.colors.surface}
                quietZone={6}
              />
            </View>

            <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>
              Ask your team member to scan this QR code or enter the invite code below.
            </Text>

            <View
              style={[
                styles.codeBox,
                {
                  backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.06)' : 'rgba(0, 0, 0, 0.04)',
                  borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                  borderWidth: 1,
                },
              ]}
            >
              <Text variant="headlineMedium" style={{ letterSpacing: 4, fontWeight: 'bold', color: theme.colors.primary }}>
                {token}
              </Text>
              <IconButton
                icon="content-copy"
                iconColor={theme.colors.primary}
                onPress={() => copyToClipboard(token!)}
              />
            </View>
          </Surface>

          <Button 
            mode="contained" 
            icon="share-variant" 
            style={styles.shareButton} 
            buttonColor={theme.colors.primary}
            textColor={theme.colors.onPrimary}
            onPress={handleShare}
          >
            Share Link
          </Button>
          
          <Button 
            mode="text" 
            icon="refresh" 
            textColor={theme.colors.primary}
            onPress={() => generateToken()}
          >
            Generate New Code
          </Button>
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  content: { padding: 16, alignItems: 'center' },
  pendingCard: {
    width: '100%',
    padding: 18,
    borderRadius: 16,
    marginBottom: 16,
  },
  pendingHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  otpDisplayBox: {
    marginTop: 12,
    marginBottom: 14,
    padding: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  pendingActionRow: {
    flexDirection: 'row',
    gap: 8,
  },
  qrCard: {
    padding: 24,
    borderRadius: 20,
    alignItems: 'center',
    width: '100%',
    marginBottom: 20,
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 20,
  },
  qrContainer: {
    padding: 16,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  subtitle: {
    textAlign: 'center',
    marginTop: 20,
    marginBottom: 16,
    lineHeight: 20,
  },
  codeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 12,
  },
  shareButton: {
    width: '100%',
    paddingVertical: 6,
    marginBottom: 10,
    borderRadius: 12,
  }
});
