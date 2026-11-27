import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

const zustandStorage = {
  setItem: async (name: string, value: string) => { await AsyncStorage.setItem(name, value); },
  getItem: async (name: string) => { const v = await AsyncStorage.getItem(name); return v ?? null; },
  removeItem: async (name: string) => { await AsyncStorage.removeItem(name); },
};

interface NotificationSettingsState {
  notificationsEnabled: boolean;
  quietHoursEnabled: boolean;
  smartRemindersEnabled: boolean;
  
  toggleNotifications: () => void;
  toggleQuietHours: () => void;
  toggleSmartReminders: () => void;
}

export const useNotificationStore = create<NotificationSettingsState>()(
  persist(
    (set) => ({
      notificationsEnabled: true,
      quietHoursEnabled: false,
      smartRemindersEnabled: true,

      toggleNotifications: () => set((state) => ({ notificationsEnabled: !state.notificationsEnabled })),
      toggleQuietHours: () => set((state) => ({ quietHoursEnabled: !state.quietHoursEnabled })),
      toggleSmartReminders: () => set((state) => ({ smartRemindersEnabled: !state.smartRemindersEnabled })),
    }),
    {
      name: 'notification-settings',
      storage: createJSONStorage(() => zustandStorage),
    }
  )
);
