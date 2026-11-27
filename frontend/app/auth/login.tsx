import React, { useState } from 'react';
import { View, StyleSheet, KeyboardAvoidingView, Platform, ScrollView, Image } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TextInput, Button, Text, useTheme, Checkbox, Portal, Dialog } from 'react-native-paper';
import { useRouter } from 'expo-router';
import { useAuthStore } from '../../src/store/authStore';
import { apiClient } from '../../src/api/client';
import * as Device from 'expo-device';
import { getUniqueDeviceId } from '../../src/utils/device.util';
import { useTranslation } from '../../src/i18n/useTranslation';

export default function LoginScreen() {
  const theme = useTheme();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();
  const { user, setAuth } = useAuthStore();

  React.useEffect(() => {
    if (user) {
      router.replace('/(tabs)');
    }
  }, [user]);
  
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [recoveryPromptVisible, setRecoveryPromptVisible] = useState(false);
  
  // Dialog State
  const [dialogVisible, setDialogVisible] = useState(false);
  const [dialogMessage, setDialogMessage] = useState('');
  const [dialogTitle, setDialogTitle] = useState('');

  const togglePassword = React.useCallback(() => setShowPassword(p => !p), []);
  const passwordIcon = React.useMemo(() => (
    <TextInput.Icon icon={showPassword ? "eye-off" : "eye"} onPress={togglePassword} />
  ), [showPassword, togglePassword]);

  const showError = (title: string, message: string) => {
    setDialogTitle(title);
    setDialogMessage(message);
    setDialogVisible(true);
  };

  const handleLogin = async () => {
    if (!email || !password) return;
    setLoading(true);
    try {
      const deviceId = await getUniqueDeviceId();
      const response = await apiClient.post('/auth/login', {
        email,
        password,
        rememberMe,
        device: {
          deviceId,
          deviceName: Device.deviceName || 'Mobile Device',
          platform: Device.osName || Platform.OS,
        }
      });
      
      const { user, accessToken, refreshToken, hasRecoveryCode } = response.data.data;
      await setAuth(user, accessToken, refreshToken, rememberMe);

      // Immediately pull existing cloud businesses & data for this account
      try {
        const { SyncService } = await import('../../src/sync/sync.service');
        await SyncService.runSync({ forceFullSync: true });
        const { useBusinessStore } = await import('../../src/store/businessStore');
        await useBusinessStore.getState().loadBusinesses(user.id);
      } catch (syncErr) {
        console.warn('[Login] Initial sync pull failed:', syncErr);
      }

      if (hasRecoveryCode === false) {
        // Old user – prompt them to set up a recovery code before entering the app
        setRecoveryPromptVisible(true);
      } else {
        router.replace('/(tabs)');
      }
    } catch (error: any) {
      const data = error.response?.data;
      const detail =
        data?.errors?.[0]?.message ||
        data?.message ||
        'An error occurred during login. Please try again.';
      showError('Login Failed', detail);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView 
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'} 
      style={[styles.container, { backgroundColor: theme.colors.background }]}
    >
      <ScrollView contentContainerStyle={[styles.scrollContent, { paddingTop: insets.top + 20 }]} keyboardShouldPersistTaps="handled">
      <Image source={require('../../assets/icon.png')} style={styles.logo} />
      <Text variant="headlineLarge" style={styles.title}>{t('welcome_to_frincy')}</Text>
      
      <TextInput
        label={t('email_or_phone')}
        value={email}
        onChangeText={setEmail}
        autoCapitalize="none"
        mode="flat"
        style={[styles.input, { backgroundColor: 'transparent' }]}
      />
      
      <TextInput
        label={t('password')}
        value={password}
        onChangeText={setPassword}
        secureTextEntry={!showPassword}
        mode="flat"
        theme={{ colors: { background: theme.colors.background, surface: theme.colors.background } }}
        right={passwordIcon}
        style={[styles.input, { backgroundColor: 'transparent' }]}
      />

      <View style={styles.rememberRow}>
        <Checkbox.Android
          status={rememberMe ? 'checked' : 'unchecked'}
          onPress={() => setRememberMe(!rememberMe)}
        />
        <Text onPress={() => setRememberMe(!rememberMe)}>{t('remember_me')}</Text>
      </View>
      
      <Button mode="contained" onPress={handleLogin} loading={loading} style={styles.button}>
        {t('sign_in')}
      </Button>

      <Button mode="text" onPress={() => router.push('/auth/forgot')}>
        {t('forgot_password')}
      </Button>
      
      <View style={styles.footer}>
        <Text>{t('no_account')} </Text>
        <Button mode="text" compact onPress={() => router.push('/auth/register')}>
          {t('register')}
        </Button>
      </View>
      </ScrollView>
      
      <Portal>
        <Dialog visible={dialogVisible} onDismiss={() => setDialogVisible(false)}>
          <Dialog.Title>{dialogTitle}</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium">{dialogMessage}</Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => setDialogVisible(false)}>OK</Button>
          </Dialog.Actions>
        </Dialog>

        <Dialog visible={recoveryPromptVisible} dismissable={false}>
          <Dialog.Icon icon="shield-alert" />
          <Dialog.Title>Set Up Recovery Code</Dialog.Title>
          <Dialog.Content>
            <Text variant="bodyMedium" style={{ marginBottom: 8 }}>
              Your account does not have a recovery code yet.
            </Text>
            <Text variant="bodySmall" style={{ opacity: 0.7 }}>
              A recovery code is the only way to reset your password if you forget it. 
              We strongly recommend setting one up now. It only takes a few seconds.
            </Text>
          </Dialog.Content>
          <Dialog.Actions>
            <Button onPress={() => { setRecoveryPromptVisible(false); router.replace('/(tabs)'); }}>
              Skip for Now
            </Button>
            <Button mode="contained" onPress={() => { setRecoveryPromptVisible(false); router.replace('/(tabs)'); setTimeout(() => router.push('/settings/security'), 300); }}>
              Set Up Now
            </Button>
          </Dialog.Actions>
        </Dialog>
      </Portal>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { flexGrow: 1, padding: 24, justifyContent: 'center' },
  logo: { width: 100, height: 100, alignSelf: 'center', marginBottom: 24, borderRadius: 20 },
  title: { marginBottom: 32, textAlign: 'center', fontWeight: 'bold' },
  input: { marginBottom: 16 },
  rememberRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  button: { marginTop: 8, marginBottom: 16 },
  footer: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 32 }
});
