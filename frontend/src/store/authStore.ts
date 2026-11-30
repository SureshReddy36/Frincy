import { create } from 'zustand';
import * as SecureStore from 'expo-secure-store';
import { router } from 'expo-router';

interface User {
  id: string;
  email: string;
  name: string | null;
  phone?: string | null;
  avatarUrl?: string | null;
  createdAt?: number;
}

interface AuthState {
  user: User | null;
  accessToken: string | null;
  refreshToken: string | null;
  isRememberMe: boolean;
  isLoading: boolean;
  
  setAuth: (user: User, accessToken: string, refreshToken: string, isRememberMe: boolean) => Promise<void>;
  setAccessToken: (accessToken: string) => Promise<void>;
  updateUser: (partial: Partial<User>) => Promise<void>;
  logout: () => Promise<void>;
  restoreSession: () => Promise<void>;
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  accessToken: null,
  refreshToken: null,
  isRememberMe: false,
  isLoading: true, // true on mount to show splash

  setAuth: async (user, accessToken, refreshToken, isRememberMe = true) => {
    // Always persist session on device so no device ever logs out unless user explicitly taps logout
    await SecureStore.setItemAsync('auth_user', JSON.stringify(user));
    await SecureStore.setItemAsync('access_token', accessToken);
    await SecureStore.setItemAsync('refresh_token', refreshToken);
    
    set({ user, accessToken, refreshToken, isRememberMe: true, isLoading: false });
  },

  setAccessToken: async (accessToken: string) => {
    await SecureStore.setItemAsync('access_token', accessToken);
    set({ accessToken });
  },

  updateUser: async (partial: Partial<User>) => {
    const current = get().user;
    if (!current) return;
    const updated = { ...current, ...partial };
    set({ user: updated });
    try {
      await SecureStore.setItemAsync('auth_user', JSON.stringify(updated));
    } catch {}
  },

  logout: async () => {
    await SecureStore.deleteItemAsync('auth_user');
    await SecureStore.deleteItemAsync('access_token');
    await SecureStore.deleteItemAsync('refresh_token');

    try {
      const { useBusinessStore } = await import('./businessStore');
      await useBusinessStore.getState().clearBusinessData();
    } catch {}

    try {
      const { useSyncStore } = await import('./syncStore');
      useSyncStore.getState().reset();
    } catch {}
    
    set({ user: null, accessToken: null, refreshToken: null, isRememberMe: false, isLoading: false });
    router.replace('/auth/login');
  },

  restoreSession: async () => {
    try {
      const storedUser = await SecureStore.getItemAsync('auth_user');
      const accessToken = await SecureStore.getItemAsync('access_token');
      const refreshToken = await SecureStore.getItemAsync('refresh_token');

      if (storedUser && (accessToken || refreshToken)) {
        set({
          user: JSON.parse(storedUser),
          accessToken: accessToken || null,
          refreshToken: refreshToken || null,
          isRememberMe: true,
          isLoading: false
        });
      } else {
        set({ isLoading: false });
      }
    } catch (e) {
      set({ isLoading: false });
    }
  }
}));
