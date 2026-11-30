import AsyncStorage from '@react-native-async-storage/async-storage';
import axios from 'axios';
import Constants from 'expo-constants';

export type ConfigSource = 'github' | 'cache' | 'env';

export interface CachedBackendConfig {
  apiBaseUrl: string; // Origin URL without /api/v1, e.g. https://frincy-cjj2.onrender.com
  configVersion: number;
  lastFetchedAt: number;
}

export interface BackendConfigState {
  activeOrigin: string;
  source: ConfigSource;
  configVersion: number;
  isInitialized: boolean;
  isReachable: boolean;
  lastError: string | null;
}

const STORAGE_KEY = 'frincy_remote_backend_config_v1';
const REMOTE_CONFIG_URL =
  process.env.EXPO_PUBLIC_REMOTE_CONFIG_URL ||
  'https://raw.githubusercontent.com/SureshReddy36/Frincy/main/backend-config.json';

const GITHUB_TIMEOUT_MS = 8000;
const HEALTH_TIMEOUT_MS = 25000; // Allow Render free-tier cold starts (15-25s) to wake up
const FOREGROUND_COOLDOWN_MS = 30_000;
const FALLBACK_COOLDOWN_MS = 15_000;

type BackendChangeListener = (newOrigin: string, previousOrigin: string, source: ConfigSource) => void;
const backendChangeListeners = new Set<BackendChangeListener>();

export function onBackendUrlChanged(listener: BackendChangeListener): () => void {
  backendChangeListeners.add(listener);
  return () => {
    backendChangeListeners.delete(listener);
  };
}

function logDev(message: string, ...args: any[]) {
  if (__DEV__) {
    console.log(`[BackendConfig] ${message}`, ...args);
  }
}

export function normalizeBackendOrigin(rawUrl: string | undefined | null): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '').replace(/\/+$/, '');
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isHttp = parsed.protocol === 'http:';

    // Require HTTPS in production; allow HTTP only in __DEV__ for local server testing
    if (!isHttps && !(__DEV__ && isHttp)) {
      return null;
    }

    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

export function getEnvFallbackOrigin(): string {
  const devHost = Constants.expoConfig?.hostUri?.split(':')[0] || '192.168.31.102';
  const envRaw = process.env.EXPO_PUBLIC_API_URL || `http://${devHost}:3000`;
  return (
    normalizeBackendOrigin(envRaw) ||
    envRaw.trim().replace(/\/+$/, '').replace(/\/api\/v1$/i, '')
  );
}

class BackendConfigManager {
  private state: BackendConfigState = {
    activeOrigin: getEnvFallbackOrigin(),
    source: 'env',
    configVersion: 0,
    isInitialized: false,
    isReachable: false,
    lastError: null,
  };

  private inFlightPromise: Promise<BackendConfigState> | null = null;
  private lastRefreshAttemptAt = 0;
  private lastFallbackAttemptAt = 0;

  getActiveOrigin(): string {
    return this.state.activeOrigin;
  }

  getApiBaseUrl(): string {
    return `${this.state.activeOrigin}/api/v1`;
  }

  getState(): BackendConfigState {
    return { ...this.state };
  }

  async checkHealth(origin: string, timeoutMs = HEALTH_TIMEOUT_MS): Promise<boolean> {
    try {
      const res = await axios.get(`${origin}/health`, {
        timeout: timeoutMs,
        headers: { 'Cache-Control': 'no-cache' },
      });
      const ok = res.status === 200 && res.data?.success === true;
      logDev(`Health check ${ok ? 'PASSED' : 'FAILED'} for ${origin}`);
      return ok;
    } catch (err: any) {
      logDev(`Health check FAILED for ${origin}: ${err?.message || 'Network error'}`);
      return false;
    }
  }

  async readCache(): Promise<CachedBackendConfig | null> {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      const validOrigin = normalizeBackendOrigin(parsed?.apiBaseUrl);
      if (!validOrigin || typeof parsed?.configVersion !== 'number') {
        return null;
      }
      return {
        apiBaseUrl: validOrigin,
        configVersion: parsed.configVersion,
        lastFetchedAt: Number(parsed.lastFetchedAt) || Date.now(),
      };
    } catch {
      return null;
    }
  }

  private async writeCache(config: CachedBackendConfig): Promise<void> {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch {}
  }

  async fetchRemoteConfig(): Promise<{ apiBaseUrl: string; configVersion: number } | null> {
    try {
      const cacheBuster = `?t=${Date.now()}`;
      const res = await axios.get(`${REMOTE_CONFIG_URL}${cacheBuster}`, {
        timeout: GITHUB_TIMEOUT_MS,
        headers: {
          'Cache-Control': 'no-cache',
          Pragma: 'no-cache',
        },
      });

      const data = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
      if (!data || typeof data !== 'object') {
        logDev('Remote config validation failed: not a JSON object');
        return null;
      }

      const validOrigin = normalizeBackendOrigin(data.api_base_url);
      if (!validOrigin) {
        logDev('Remote config validation failed: invalid or non-HTTPS api_base_url');
        return null;
      }

      const configVersion = typeof data.config_version === 'number' ? data.config_version : 1;
      logDev(`Fetched GitHub config v${configVersion}: ${validOrigin}`);
      return { apiBaseUrl: validOrigin, configVersion };
    } catch (err: any) {
      logDev(`GitHub config fetch failed: ${err?.message || 'Unknown error'}`);
      return null;
    }
  }

  private applyActiveOrigin(newOrigin: string, source: ConfigSource, configVersion: number, isReachable: boolean, lastError: string | null) {
    const previousOrigin = this.state.activeOrigin;
    this.state = {
      activeOrigin: newOrigin,
      source,
      configVersion,
      isInitialized: true,
      isReachable,
      lastError,
    };

    logDev(`Selected backend [${source}]: ${newOrigin} (reachable=${isReachable})`);

    if (previousOrigin !== newOrigin) {
      logDev(`Backend switched: ${previousOrigin} -> ${newOrigin}`);
      backendChangeListeners.forEach((cb) => {
        try {
          cb(newOrigin, previousOrigin, source);
        } catch {}
      });
    }
  }

  async initialize(): Promise<BackendConfigState> {
    if (this.state.isInitialized && this.state.isReachable) return this.getState();
    return this.refresh({ reason: 'startup', force: true });
  }

  async refresh(options: { reason: 'startup' | 'foreground' | 'connection_error'; force?: boolean }): Promise<BackendConfigState> {
    if (this.inFlightPromise) {
      return this.inFlightPromise;
    }

    const now = Date.now();
    if (!options.force) {
      if (options.reason === 'foreground' && now - this.lastRefreshAttemptAt < FOREGROUND_COOLDOWN_MS) {
        return this.getState();
      }
      if (options.reason === 'connection_error' && now - this.lastFallbackAttemptAt < FALLBACK_COOLDOWN_MS) {
        return this.getState();
      }
    }

    this.lastRefreshAttemptAt = now;
    if (options.reason === 'connection_error') {
      this.lastFallbackAttemptAt = now;
    }

    this.inFlightPromise = (async () => {
      try {
        const cached = await this.readCache();
        const envOrigin = getEnvFallbackOrigin();
        const checkedOrigins = new Map<string, boolean>();

        const checkOnce = async (origin: string): Promise<boolean> => {
          if (checkedOrigins.has(origin)) return checkedOrigins.get(origin)!;
          const ok = await this.checkHealth(origin);
          checkedOrigins.set(origin, ok);
          return ok;
        };

        // 1. Try GitHub remote configuration
        const remote = await this.fetchRemoteConfig();
        if (remote) {
          const remoteHealthy = await checkOnce(remote.apiBaseUrl);
          if (remoteHealthy) {
            await this.writeCache({
              apiBaseUrl: remote.apiBaseUrl,
              configVersion: remote.configVersion,
              lastFetchedAt: Date.now(),
            });
            this.applyActiveOrigin(remote.apiBaseUrl, 'github', remote.configVersion, true, null);
            return this.getState();
          }
          logDev(`Remote backend ${remote.apiBaseUrl} failed health check, falling back...`);
        }

        // 2. Fallback to last validated cached configuration
        if (cached) {
          const cacheHealthy = await checkOnce(cached.apiBaseUrl);
          if (cacheHealthy) {
            this.applyActiveOrigin(cached.apiBaseUrl, 'cache', cached.configVersion, true, null);
            return this.getState();
          }
          logDev(`Cached backend ${cached.apiBaseUrl} failed health check, falling back to .env...`);
        }

        // 3. Fallback to .env backend URL
        if (envOrigin) {
          const envHealthy = await checkOnce(envOrigin);
          if (envHealthy) {
            this.applyActiveOrigin(envOrigin, 'env', 0, true, null);
            return this.getState();
          }
        }

        // All backends unreachable — keep best offline fallback (cache > env) and mark unreachable
        const offlineOrigin = cached?.apiBaseUrl || envOrigin;
        const offlineSource: ConfigSource = cached ? 'cache' : 'env';
        this.applyActiveOrigin(
          offlineOrigin,
          offlineSource,
          cached?.configVersion || 0,
          false,
          'Unable to reach Frincy cloud servers. Working in offline mode.'
        );
        return this.getState();
      } finally {
        this.inFlightPromise = null;
      }
    })();

    return this.inFlightPromise;
  }
}

export const backendConfigService = new BackendConfigManager();

