import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Appearance } from 'react-native';

const zustandStorage = {
  setItem: async (name: string, value: string) => {
    await AsyncStorage.setItem(name, value);
  },
  getItem: async (name: string) => {
    const value = await AsyncStorage.getItem(name);
    return value ?? null;
  },
  removeItem: async (name: string) => {
    await AsyncStorage.removeItem(name);
  },
};

interface BusinessContext {
  id: string;
  name: string;
  currency: string;
}

export type ThemeName = 'classic-light' | 'soft-slate' | 'warm-cream' | 'classic-dark' | 'midnight-navy' | 'graphite';
export type AppLanguage = 'en' | 'te' | 'hi';

interface AppState {
  isDarkMode: boolean;
  activeTheme: ThemeName;
  hasUserChosenTheme: boolean;
  language: AppLanguage;
  currentBusiness: BusinessContext | null;
  toggleDarkMode: () => void;
  setTheme: (theme: ThemeName) => void;
  setLanguage: (language: AppLanguage) => void;
  resetToSystemTheme: () => void;
  syncSystemTheme: (scheme: 'light' | 'dark' | null | undefined | string) => void;
  setCurrentBusiness: (business: BusinessContext | null) => void;
}

const systemColorScheme = Appearance.getColorScheme();
const isSystemDark = systemColorScheme === 'dark';

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      isDarkMode: isSystemDark,
      activeTheme: (isSystemDark ? 'classic-dark' : 'classic-light') as ThemeName,
      hasUserChosenTheme: false,
      language: 'en' as AppLanguage,
      currentBusiness: null,
      toggleDarkMode: () => set((state) => ({ 
        isDarkMode: !state.isDarkMode,
        activeTheme: !state.isDarkMode ? 'classic-dark' : 'classic-light',
        hasUserChosenTheme: true,
      })),
      setTheme: (theme) => set({ 
        activeTheme: theme, 
        isDarkMode: ['classic-dark', 'midnight-navy', 'graphite'].includes(theme),
        hasUserChosenTheme: true,
      }),
      setLanguage: (language) => set({ language }),
      resetToSystemTheme: () => {
        const isDark = Appearance.getColorScheme() === 'dark';
        set({
          hasUserChosenTheme: false,
          isDarkMode: isDark,
          activeTheme: isDark ? 'classic-dark' : 'classic-light',
        });
      },
      syncSystemTheme: (scheme: 'light' | 'dark' | null | undefined | string) => {
        if (get().hasUserChosenTheme) return;
        const isDark = scheme === 'dark';
        set({
          isDarkMode: isDark,
          activeTheme: isDark ? 'classic-dark' : 'classic-light',
        });
      },
      setCurrentBusiness: (business) => set({ currentBusiness: business }),
    }),
    {
      name: 'app-storage',
      storage: createJSONStorage(() => zustandStorage),
    }
  )
);
