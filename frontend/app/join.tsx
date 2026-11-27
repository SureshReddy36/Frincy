import React, { useState, useEffect } from 'react';
import { View, StyleSheet, ScrollView } from 'react-native';
import { Text, useTheme, Appbar, TextInput, Button, Surface, IconButton } from 'react-native-paper';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { folderInviteService } from '../src/services/folderInvite.service';
import { useAuthStore } from '../src/store/authStore';
import * as Linking from 'expo-linking';
import * as Clipboard from 'expo-clipboard';
import { CustomAlert } from '../src/providers/AlertProvider';
import { onAccessRequestChanged } from '../src/sync/socket.client';


export default function JoinFolderScreen() {
  const theme = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ token?: string }>();
  const { user } = useAuthStore();

  const formatInviteCode = (text: string) => {
    const cleaned = text.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
    if (cleaned.length > 4) {
      return `${cleaned.slice(0, 4)}-${cleaned.slice(4)}`;
    }
    return cleaned;
  };

  const [token, setToken] = useState(params.token ? formatInviteCode(params.token) : '');
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<'CODE' | 'PREVIEW' | 'PENDING'>('CODE');
  const [previewInfo, setPreviewInfo] = useState<{
    token: string;
    businessId: string;
    businessName: string;
    ownerName: string;
  } | null>(null);
  const [pendingInfo, setPendingInfo] = useState<{
    folderName?: string;
    businessName?: string;
    ownerName?: string;
    token: string;
  } | null>(null);

  // Restore persisted PENDING access request on app reopen / login / device change
  useEffect(() => {
    if (!user) return;
    let active = true;
    folderInviteService.getMyPendingRequests().then((list) => {
      if (!active || list.length === 0) return;
      const latest = list[0];
      setToken(formatInviteCode(latest.token));
      setPendingInfo({
        businessName: latest.businessName,
        ownerName: latest.ownerName,
        token: latest.token,
      });
      setStep('PENDING');
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [user?.id]);

  // Listen for real-time approval/rejection + fallback poll while on the Pending Approval screen
  useEffect(() => {
    if (step !== 'PENDING' || !token.trim() || !user) return;

    let isMounted = true;
    const handleApproved = async (data: any) => {
      if (!isMounted) return;
      import('../src/sync/socket.client').then(({ socketClient }) => socketClient.refreshRooms()).catch(() => {});
      if (data?.businessId) {
        const { useBusinessStore } = await import('../src/store/businessStore');
        await useBusinessStore.getState().loadBusinesses(user.id);
        await useBusinessStore.getState().setActiveBusiness(data.businessId);
      }
      CustomAlert.alert(
        'Access Approved!',
        `Owner approved your request as ${data?.role || 'member'}. You now have access to the business.`
      );
      router.replace('/(tabs)');
    };

    const unsubRealtime = onAccessRequestChanged((evt) => {
      if (evt?.eventType === 'ACCESS_REQUEST_APPROVED') {
        handleApproved(evt.data);
      } else if (evt?.eventType === 'ACCESS_REQUEST_REJECTED' && isMounted) {
        setStep('CODE');
        CustomAlert.alert('Request Rejected', 'Your access request was declined by the business owner.');
      }
    });

    const interval = setInterval(async () => {
      try {
        const result = await folderInviteService.checkJoinStatus(token.trim(), user.id);
        if ((result as any).rejected && isMounted) {
          clearInterval(interval);
          setStep('CODE');
          CustomAlert.alert('Request Rejected', 'Your access request was declined by the business owner.');
          return;
        }
        if (result.approved && isMounted) {
          clearInterval(interval);
          await handleApproved(result.data);
        }
      } catch {}
    }, 3000);

    return () => {
      isMounted = false;
      unsubRealtime();
      clearInterval(interval);
    };
  }, [step, token, user]);

  useEffect(() => {
    if (!user && params.token) {
      router.replace('/auth/login');
      return;
    }
    if (params.token && user) {
      const formatted = formatInviteCode(params.token);
      setToken(formatted);
      if (formatted.length >= 4 && step === 'CODE') {
        handleValidateCode(formatted);
      }
    }
  }, [params.token, user]);

  const handleValidateCode = async (codeToCheck: string) => {
    if (!codeToCheck.trim() || !user) return;
    setLoading(true);
    try {
      const info = await folderInviteService.validateToken(codeToCheck.trim());
      if (info.isAlreadyMember) {
        const { useBusinessStore } = await import('../src/store/businessStore');
        await useBusinessStore.getState().loadBusinesses(user.id);
        await useBusinessStore.getState().setActiveBusiness(info.businessId);
        router.replace('/(tabs)');
        return;
      }
      if (info.hasPendingRequest) {
        setPendingInfo({ businessName: info.businessName, ownerName: info.ownerName, token: info.token });
        setStep('PENDING');
        return;
      }
      setPreviewInfo({
        token: info.token,
        businessId: info.businessId,
        businessName: info.businessName,
        ownerName: info.ownerName,
      });
      setStep('PREVIEW');
    } catch (e: any) {
      CustomAlert.alert('Invalid Invite', e.message);
    } finally {
      setLoading(false);
    }
  };

  const handleJoinCode = async (codeToJoin: string) => {
    if (!codeToJoin.trim() || !user) return;
    setLoading(true);
    try {
      const result = await folderInviteService.requestJoin(codeToJoin.trim(), user.id);
      if (result.requireOtp) {
        setPendingInfo(result);
        setStep('PENDING');
      } else {
        router.replace('/(tabs)');
      }
    } catch (e: any) {
      CustomAlert.alert('Request Failed', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // Check if we were launched with a deep link
    const checkInitialUrl = async () => {
      const url = await Linking.getInitialURL();
      if (url) {
        handleDeepLink(url);
      }
    };
    checkInitialUrl();

    // Listen for deep links while app is open
    const subscription = Linking.addEventListener('url', (event) => {
      handleDeepLink(event.url);
    });

    return () => {
      subscription.remove();
    };
  }, []);

  const handleDeepLink = (url: string) => {
    const parsed = Linking.parse(url);
    if (parsed.queryParams?.token) {
      setToken(formatInviteCode(parsed.queryParams.token as string));
    } else if (url.includes('token=')) {
      const match = url.match(/token=([A-Za-z0-9_-]+)/);
      if (match && match[1]) {
        setToken(formatInviteCode(match[1]));
      }
    }
  };

  const handlePaste = async () => {
    try {
      const text = await Clipboard.getStringAsync();
      if (!text) {
        CustomAlert.alert('Clipboard Empty', 'No invite code found in clipboard.');
        return;
      }
      // Check if text is a link with token parameter
      if (text.includes('token=')) {
        const match = text.match(/token=([A-Za-z0-9_-]+)/);
        if (match && match[1]) {
          setToken(formatInviteCode(match[1]));
          return;
        }
      }
      // Or if text looks like a clean code
      const clean = text.trim();
      if (clean) {
        setToken(formatInviteCode(clean));
      }
    } catch {
      CustomAlert.alert('Error', 'Failed to paste from clipboard.');
    }
  };

  const handleJoin = async () => {
    await handleValidateCode(token);
  };

  return (
    <View style={[styles.container, { backgroundColor: theme.colors.background }]}>
      <Appbar.Header style={{ backgroundColor: theme.colors.background }}>
        <Appbar.BackAction onPress={() => {
          if (step === 'PENDING') {
            setStep('CODE');
          } else {
            router.back();
          }
        }} />
        <Appbar.Content title={step === 'PENDING' ? 'Request Sent' : 'Join Business'} />
      </Appbar.Header>

      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {step === 'PREVIEW' ? (
          <Surface
            style={[
              styles.card,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                borderWidth: 1,
              },
            ]}
            elevation={2}
          >
            <Text style={{ fontSize: 44, marginBottom: 12 }}>🏢</Text>
            <Text variant="titleLarge" style={[styles.title, { color: theme.colors.onSurface }]}>
              {previewInfo?.businessName || 'Business Invite'}
            </Text>
            <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>
              Owner: {previewInfo?.ownerName || 'Business Owner'}
            </Text>
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, textAlign: 'center', marginBottom: 20 }}>
              Tap Request Access below. The business owner will review your request and assign your role.
            </Text>
            <Button
              mode="contained"
              onPress={() => previewInfo && handleJoinCode(previewInfo.token)}
              loading={loading}
              disabled={loading}
              buttonColor={theme.colors.primary}
              textColor="#000000"
              style={{ width: '100%', borderRadius: 10 }}
            >
              Request Access
            </Button>
          </Surface>
        ) : step === 'CODE' ? (
          <>
            <Surface 
              style={[
                styles.card, 
                { 
                  backgroundColor: theme.colors.surface, 
                  borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)', 
                  borderWidth: 1 
                }
              ]} 
              elevation={1}
            >
              <Text variant="titleLarge" style={[styles.title, { color: theme.colors.onSurface }]}>Have an Invite Code?</Text>
              <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>
                Enter the 8-character code or scan the QR code to join.
              </Text>

              <View style={styles.inputRow}>
                <TextInput
                  label="Invite Code (e.g. ABCD-1234)"
                  mode="outlined"
                  value={token}
                  onChangeText={(val) => setToken(formatInviteCode(val))}
                  style={styles.input}
                  autoCapitalize="characters"
                  maxLength={9}
                  right={
                    token ? (
                      <TextInput.Icon icon="close-circle" onPress={() => setToken('')} />
                    ) : (
                      <TextInput.Icon icon="content-paste" onPress={handlePaste} />
                    )
                  }
                />
              </View>

              <View style={styles.buttonRow}>
                <Button
                  mode="outlined"
                  icon="qrcode-scan"
                  onPress={() => router.push('/scanner/qr')}
                  style={{ flex: 1, borderColor: theme.dark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(0, 0, 0, 0.15)' }}
                  textColor={theme.colors.onSurface}
                >
                  Scan QR
                </Button>
                <Button
                  mode="outlined"
                  icon="content-paste"
                  onPress={handlePaste}
                  style={{ flex: 1, borderColor: theme.dark ? 'rgba(255, 255, 255, 0.2)' : 'rgba(0, 0, 0, 0.15)' }}
                  textColor={theme.colors.onSurface}
                >
                  Paste Code
                </Button>
              </View>

              <Button 
                mode="contained" 
                onPress={handleJoin} 
                loading={loading}
                disabled={token.trim().length < 4}
                style={{ width: '100%', marginTop: 12 }}
              >
                Continue
              </Button>
            </Surface>

            {/* How to get invite code guide */}
            <Surface 
              style={[
                styles.guideCard, 
                { 
                  backgroundColor: theme.colors.surface, 
                  borderColor: theme.dark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.06)',
                  borderWidth: 1
                }
              ]} 
              elevation={0}
            >
              <Text variant="titleSmall" style={{ fontWeight: '700', marginBottom: 8, color: theme.colors.primary }}>
                💡 Where to find the Invite Code / QR?
              </Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, lineHeight: 20 }}>
                1. Open the folder you want to share in <Text style={{ fontWeight: 'bold' }}>Customers</Text>.{'\n'}
                2. The folder owner taps the <Text style={{ fontWeight: 'bold' }}>QR Code</Text> icon at the top header.{'\n'}
                3. The 8-character code and QR will appear on screen.{'\n'}
                4. Enter or scan it here to request access!
              </Text>
            </Surface>
          </>
        ) : (
          <Surface 
            style={[
              styles.card, 
              { 
                backgroundColor: theme.colors.surface,
                borderColor: theme.dark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                borderWidth: 1
              }
            ]} 
            elevation={2}
          >
            <Text style={{ fontSize: 48, marginBottom: 12 }}>⏳</Text>
            <View style={{ backgroundColor: theme.colors.secondaryContainer, paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, marginBottom: 12 }}>
              <Text variant="labelMedium" style={{ color: theme.colors.onSecondaryContainer, fontWeight: '700' }}>
                Status: PENDING
              </Text>
            </View>
            <Text variant="titleLarge" style={[styles.title, { color: theme.colors.onSurface }]}>
              Access Request Pending
            </Text>
            <Text variant="bodyMedium" style={[styles.subtitle, { color: theme.colors.onSurfaceVariant }]}>
              Your request has been sent to {pendingInfo?.ownerName || 'the business owner'}. Once the owner assigns your role and approves your request, you will get access automatically.
            </Text>

            <View style={[styles.folderBanner, { backgroundColor: theme.dark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)' }]}>
              <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant }}>Business</Text>
              <Text variant="titleMedium" style={{ fontWeight: 'bold', color: theme.colors.primary }}>
                {pendingInfo?.businessName || pendingInfo?.folderName || 'Shared Business'}
              </Text>
            </View>

            <Button 
              mode="contained" 
              onPress={async () => {
                if (!user || !token.trim()) return;
                setLoading(true);
                try {
                  const result = await folderInviteService.checkJoinStatus(token.trim(), user.id);
                  if ((result as any).rejected) {
                    setStep('CODE');
                    CustomAlert.alert('Request Rejected', 'Your access request was declined by the business owner.');
                  } else if (result.approved && result.data) {
                    const { useBusinessStore } = await import('../src/store/businessStore');
                    await useBusinessStore.getState().loadBusinesses(user.id);
                    await useBusinessStore.getState().setActiveBusiness(result.data.businessId);
                    CustomAlert.alert('Access Approved!', `Owner approved your request as ${result.data.role || 'member'}.`);
                    router.replace('/(tabs)');
                  } else {
                    CustomAlert.alert('Still Pending', 'Waiting for the business owner to assign your role and approve.');
                  }
                } catch (e: any) {
                  CustomAlert.alert('Status Check Failed', e.message);
                } finally {
                  setLoading(false);
                }
              }}
              loading={loading}
              style={{ width: '100%', marginTop: 8 }}
            >
              Check Approval Status
            </Button>

            <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%', marginTop: 12 }}>
              <Button 
                mode="text" 
                textColor={theme.colors.onSurfaceVariant}
                onPress={() => setStep('CODE')}
              >
                Change Code
              </Button>
              <Button 
                mode="text" 
                textColor={theme.colors.primary}
                onPress={() => router.replace('/(tabs)')}
              >
                Back to Home
              </Button>
            </View>
          </Surface>
        )}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: 16, alignItems: 'center' },
  card: {
    padding: 20,
    borderRadius: 16,
    width: '100%',
    alignItems: 'center',
    marginBottom: 16,
  },
  title: {
    fontWeight: 'bold',
    marginBottom: 8,
  },
  subtitle: {
    textAlign: 'center',
    marginBottom: 20,
  },
  inputRow: {
    width: '100%',
    marginBottom: 16,
  },
  input: {
    width: '100%',
  },
  buttonRow: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
  },
  guideCard: {
    padding: 16,
    borderRadius: 12,
    width: '100%',
  },
  folderBanner: {
    padding: 12,
    borderRadius: 12,
    width: '100%',
    alignItems: 'center',
    marginBottom: 16,
  },
});
