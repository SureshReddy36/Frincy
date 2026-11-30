import { useEffect, useRef } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { AppState, AppStateStatus } from 'react-native';
import { SyncService } from './sync.service';
import { socketClient } from './socket.client';
import { useSyncStore } from '../store/syncStore';
import { useAuthStore } from '../store/authStore';
import { backendConfigService } from '../config/backendConfig.service';

const FALLBACK_SYNC_INTERVAL_MS = 60 * 1000; // Fallback only when Socket.IO is disconnected

// ─── Retry with Exponential Backoff ─────────────────────────────────────────

let retryCount = 0;
const MAX_RETRIES = 5;
const BASE_DELAY_MS = 2000;

async function syncWithRetry(forceFull = false): Promise<void> {
  try {
    await SyncService.runSync({ forceFullSync: forceFull });
    retryCount = 0; // reset on success
  } catch (error) {
    if (retryCount < MAX_RETRIES) {
      const delay = BASE_DELAY_MS * Math.pow(2, retryCount);
      retryCount++;

      useSyncStore.getState().addLog({
        timestamp: Date.now(),
        event: 'RETRY_ATTEMPTED',
        message: `Retry attempt ${retryCount}/${MAX_RETRIES} in ${delay / 1000}s`,
      });

      setTimeout(() => syncWithRetry(forceFull), delay);
    } else {
      retryCount = 0; // reset so user can try manually
    }
  }
}

// ─── Network Monitor ─────────────────────────────────────────────────────────

function startNetworkMonitor(onConnected: () => void): () => void {
  const unsubscribe = NetInfo.addEventListener((state) => {
    const online = !!(state.isConnected && state.isInternetReachable);
    useSyncStore.getState().setOnline(online);
    if (online) {
      onConnected();
    }
  });
  return unsubscribe;
}

// ─── App State Monitor ────────────────────────────────────────────────────────

function startAppStateMonitor(onForeground: () => void): () => void {
  const subscription = AppState.addEventListener('change', (nextState: AppStateStatus) => {
    if (nextState === 'active') {
      onForeground();
    }
  });
  return () => subscription.remove();
}

// ─── SyncManager Hook ─────────────────────────────────────────────────────────
/**
 * Call this once at the root layout. It wires up:
 * - Session restore → load last sync timestamp
 * - Network reconnect → auto sync
 * - App foreground → auto sync
 * - Periodic background sync
 */
export function useSyncManager() {
  const { user } = useAuthStore();
  const { loadLastSyncedAt } = useSyncStore();
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    loadLastSyncedAt();
  }, []);

  useEffect(() => {
    if (!user) {
      // Disconnect Socket.IO & clear interval when logged out
      socketClient.disconnect();
      if (intervalRef.current) clearInterval(intervalRef.current);
      return;
    }

    // Initialize remote backend config before connecting Socket.IO & running initial sync
    let cancelled = false;
    (async () => {
      await backendConfigService.initialize();
      if (cancelled) return;

      // Connect Socket.IO for real-time change notifications
      socketClient.connect();

      // Initial sync on login / session restore
      const state = await NetInfo.fetch();
      if (cancelled) return;
      const online = !!(state.isConnected && state.isInternetReachable);
      useSyncStore.getState().setOnline(online);
      if (online) {
        syncWithRetry();
      }
    })();

    // Re-sync & reconnect Socket.IO when internet comes back
    const stopNetwork = startNetworkMonitor(async () => {
      await backendConfigService.refresh({ reason: 'foreground' });
      socketClient.connect();
      syncWithRetry();
    });

    // Re-sync & ensure Socket.IO connected when app returns to foreground
    const stopAppState = startAppStateMonitor(async () => {
      await backendConfigService.refresh({ reason: 'foreground' });
      socketClient.connect();
      syncWithRetry();
    });

    // Gentle fallback sync ONLY if Socket.IO is disconnected (no aggressive polling)
    intervalRef.current = setInterval(() => {
      const { isOnline, status } = useSyncStore.getState();
      if (isOnline && status !== 'Syncing' && !socketClient.isConnected()) {
        syncWithRetry();
      }
    }, FALLBACK_SYNC_INTERVAL_MS);

    return () => {
      cancelled = true;
      stopNetwork();
      stopAppState();
      socketClient.disconnect();
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [user]);
}

// ─── Manual / Force sync ─────────────────────────────────────────────────────

export const manualSync = () => syncWithRetry(false);
export const forceFullSync = () => syncWithRetry(true);
