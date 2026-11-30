import 'react-native-gesture-handler';
import 'react-native-reanimated';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import React, { useEffect } from 'react';
import { Appearance } from 'react-native';

import { PaperProvider } from 'react-native-paper';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { themes } from '../src/theme/theme';
import { useAppStore } from '../src/store';
import { useAuthStore } from '../src/store/authStore';
import { useMigrations } from 'drizzle-orm/expo-sqlite/migrator';
import { database } from '../src/database';
import migrations from '../drizzle/migrations';
import { AlertProvider } from '../src/providers/AlertProvider';
import { useBusinessStore } from '../src/store/businessStore';

import { useSyncManager } from '../src/sync/sync.manager';
import { backendConfigService } from '../src/config/backendConfig.service';
import { CustomAlert } from '../src/providers/AlertProvider';
import { useRouter, useSegments, useRootNavigationState } from 'expo-router';

// Prevent the splash screen from auto-hiding before asset loading is complete.
SplashScreen.preventAutoHideAsync();

const queryClient = new QueryClient();

export default function RootLayout() {

  const { isDarkMode, activeTheme, hasUserChosenTheme, syncSystemTheme } = useAppStore();
  const { user, isLoading: isAuthLoading, restoreSession } = useAuthStore();
  const { success: migrationSuccess, error: migrationError } = useMigrations(database, migrations);
  const { loadBusinesses } = useBusinessStore();

  const isLoading = isAuthLoading || !migrationSuccess;
  const segments = useSegments();
  const rootNavigationState = useRootNavigationState();
  const router = useRouter();
  
  // Initialize Background Sync
  useSyncManager();

  const isBootstrapped = React.useRef(false);
  // Guard so we only redirect to /auth/login once — prevents repeated calls
  // from re-triggering while the user is typing on the login screen
  const hasRedirectedToLogin = React.useRef(false);

  useEffect(() => {
    backendConfigService.initialize().catch(() => {});
    restoreSession();
  }, []);

  // Listen to system appearance changes and apply if user hasn't chosen a theme
  useEffect(() => {
    const subscription = Appearance.addChangeListener(({ colorScheme }) => {
      syncSystemTheme(colorScheme ?? null);
    });
    return () => subscription.remove();
  }, [syncSystemTheme]);

  useEffect(() => {
    if (!isLoading && rootNavigationState?.key) {
      const inAuthGroup = segments[0] === 'auth';
      const inBusinessGroup = segments[0] === 'businesses';

      if (!user && !inAuthGroup) {
        isBootstrapped.current = false;
        // Only redirect to login once — further changes (typing, navigating
        // between login/register) must NOT re-fire this, or the form resets.
        if (hasRedirectedToLogin.current) return;
        hasRedirectedToLogin.current = true;
        SplashScreen.hideAsync();
        setTimeout(() => router.replace('/auth/login'), 0);
      } else if (!user) {
        isBootstrapped.current = false;
      } else if (user) {
        // Allow redirect to login again after future logout
        hasRedirectedToLogin.current = false;

        // Bootstrap Flow — initialize remote backend config first, then run once per login session
        const bootstrap = async () => {
          if (isBootstrapped.current) return;
          isBootstrapped.current = true;

          const configState = await backendConfigService.initialize();

          let businessesList = await loadBusinesses(user.id);

          // If still no businesses locally, force a full sync pull from server
          if (businessesList.length === 0) {
            if (!configState.isReachable) {
              CustomAlert.alert(
                'Connection Error',
                configState.lastError || 'Unable to reach Frincy servers. Please check your internet connection and try again.'
              );
            } else {
              try {
                const { SyncService } = await import('../src/sync/sync.service');
                await SyncService.runSync({ forceFullSync: true });
                businessesList = await loadBusinesses(user.id);
              } catch (err) {
                console.warn('[Bootstrap] Cloud pull failed:', err);
              }
            }
          }

          SplashScreen.hideAsync();

          if (businessesList.length === 0 && !inBusinessGroup) {
            setTimeout(() => router.replace('/businesses/create'), 0);
          } else if (inAuthGroup) {
            setTimeout(() => router.replace('/(tabs)'), 0);
          }
        };

        bootstrap();
      }
    }
  // Intentionally exclude `segments` from deps — segment changes (e.g. navigating
  // between login/register) caused re-runs that reset the form while user was typing.
  // We read segments synchronously inside the effect as a snapshot value only.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthLoading, migrationSuccess, user, rootNavigationState?.key]);

  if (migrationError) {
    console.error('Migration failed:', migrationError);
    return null;
  }

  if (isLoading) {
    return null;
  }

  const paperTheme = themes[activeTheme] || themes['classic-light'];
  const baseNavTheme = isDarkMode ? DarkTheme : DefaultTheme;
  const navTheme = {
    ...baseNavTheme,
    colors: {
      ...baseNavTheme.colors,
      background: paperTheme.colors.background,
      card: paperTheme.colors.surface,
      text: paperTheme.colors.onSurface,
      primary: paperTheme.colors.primary,
    },
  };

  return (
    <SafeAreaProvider>
    <QueryClientProvider client={queryClient}>
      <PaperProvider theme={paperTheme}>
        <AlertProvider>
          <ThemeProvider value={navTheme}>
            <Stack screenOptions={{ headerShown: false, animation: 'slide_from_right', animationDuration: 250 }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false, animation: 'fade' }} />
            <Stack.Screen name="auth/login" options={{ headerShown: false }} />
            <Stack.Screen name="auth/register" options={{ headerShown: false }} />
            <Stack.Screen name="auth/recovery" options={{ headerShown: false }} />
            <Stack.Screen name="auth/forgot" options={{ headerShown: false }} />
            <Stack.Screen name="businesses/create" options={{ headerShown: false }} />
            <Stack.Screen name="settings/security" options={{ headerShown: false }} />
            <Stack.Screen name="settings/sessions" options={{ headerShown: false }} />
            <Stack.Screen name="settings/sync" options={{ headerShown: false }} />
            <Stack.Screen name="reports/index" options={{ headerShown: false }} />
            <Stack.Screen name="reports/generate" options={{ headerShown: false }} />
            <Stack.Screen name="+not-found" />
          </Stack>
        </ThemeProvider>
        </AlertProvider>
      </PaperProvider>
    </QueryClientProvider>
    </SafeAreaProvider>
  );
}
