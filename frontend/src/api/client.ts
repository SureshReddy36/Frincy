import axios from 'axios';
import { useAuthStore } from '../store/authStore';
import { backendConfigService, onBackendUrlChanged } from '../config/backendConfig.service';

export const apiClient = axios.create({
  baseURL: backendConfigService.getApiBaseUrl(),
  headers: {
    'Content-Type': 'application/json',
  },
});

onBackendUrlChanged((newOrigin) => {
  apiClient.defaults.baseURL = `${newOrigin}/api/v1`;
});

apiClient.interceptors.request.use(
  (config) => {
    const activeBaseUrl = backendConfigService.getApiBaseUrl();
    config.baseURL = activeBaseUrl;
    apiClient.defaults.baseURL = activeBaseUrl;

    const { accessToken } = useAuthStore.getState();
    if (accessToken) {
      config.headers.Authorization = `Bearer ${accessToken}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

let isRefreshing = false;
let failedQueue: Array<{
  resolve: (value?: unknown) => void;
  reject: (reason?: any) => void;
}> = [];

const processQueue = (error: any, token: string | null = null) => {
  failedQueue.forEach((prom) => {
    if (error) {
      prom.reject(error);
    } else {
      prom.resolve(token);
    }
  });
  failedQueue = [];
};

apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const url = originalRequest?.url || '';

    // Automatic fallback if backend is unreachable or returning 502+ gateway errors
    const isNetworkOrGatewayError =
      !error.response || error.code === 'ECONNABORTED' || error.response.status >= 502;
    if (isNetworkOrGatewayError && originalRequest && !originalRequest._fallbackRetried) {
      originalRequest._fallbackRetried = true;
      const beforeOrigin = backendConfigService.getActiveOrigin();
      const updated = await backendConfigService.refresh({ reason: 'connection_error' });
      if (updated.activeOrigin !== beforeOrigin && updated.isReachable) {
        originalRequest.baseURL = backendConfigService.getApiBaseUrl();
        return apiClient(originalRequest);
      }
    }

    // Never attempt token refresh or automatic logout on public auth endpoints
    if (
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/forgot-password')
    ) {
      return Promise.reject(error);
    }

    // If unauthorized and we haven't retried yet
    if (error.response?.status === 401 && !originalRequest._retry) {
      if (isRefreshing) {
        return new Promise((resolve, reject) => {
          failedQueue.push({ resolve, reject });
        })
          .then((token) => {
            originalRequest.headers.Authorization = `Bearer ${token}`;
            return apiClient(originalRequest);
          })
          .catch((err) => Promise.reject(err));
      }

      originalRequest._retry = true;
      isRefreshing = true;

      const { refreshToken, logout, setAccessToken } = useAuthStore.getState();

      if (!refreshToken) {
        isRefreshing = false;
        await logout();
        return Promise.reject(error);
      }

      try {
        const refreshResponse = await axios.post(`${backendConfigService.getApiBaseUrl()}/auth/refresh`, {
          refreshToken,
        });

        const newAccessToken = refreshResponse.data?.data?.accessToken;
        if (newAccessToken) {
          await setAccessToken(newAccessToken);
          processQueue(null, newAccessToken);
          originalRequest.headers.Authorization = `Bearer ${newAccessToken}`;
          return apiClient(originalRequest);
        } else {
          throw new Error('Refresh did not return a new access token');
        }
      } catch (refreshErr: any) {
        processQueue(refreshErr, null);
        // Only log out if backend explicitly rejected the refresh token (401)
        // If it was a network drop, timeout, or server cold start, NEVER log the device out!
        if (refreshErr?.response?.status === 401) {
          await logout();
        }
        return Promise.reject(refreshErr);
      } finally {
        isRefreshing = false;
      }
    }

    return Promise.reject(error);
  }
);
