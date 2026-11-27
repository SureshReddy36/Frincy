import { Platform } from 'react-native';
import { Reminder } from '../database/models';

let Notifications: typeof import('expo-notifications') | null = null;

try {
  Notifications = require('expo-notifications');
  Notifications!.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowAlert: true,
      shouldPlaySound: true,
      shouldSetBadge: true,
      shouldShowBanner: true,
      shouldShowList: true,
    }),
  });
} catch (e) {
  console.warn('expo-notifications is not available (Expo Go limitation). Push notifications are disabled. Use a development build for full functionality.');
}

export class NotificationScheduler {
  /**
   * Request user permission for notifications (required on iOS and Android 13+)
   */
  static async requestPermissions(): Promise<boolean> {
    if (!Notifications) return false;

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('reminders', {
        name: 'Reminders',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#6366f1',
      });
    }

    return finalStatus === 'granted';
  }

  /**
   * Schedule a local push notification for a specific reminder
   */
  static async scheduleReminder(reminder: Reminder, quietHoursEnabled = false): Promise<string | null> {
    if (!Notifications) return null;

    const hasPermission = await this.requestPermissions();
    if (!hasPermission) return null;

    let triggerDate = new Date(reminder.dueDate * 1000);
    
    // Prevent scheduling in the past
    if (triggerDate.getTime() <= Date.now()) {
      // If it's already due, fire it within 10 seconds (useful for smart reminders created retroactively)
      triggerDate = new Date(Date.now() + 10000); 
    }

    // Apply quiet hours logic (e.g., if between 10 PM and 7 AM, defer to 8 AM)
    if (quietHoursEnabled) {
      const hour = triggerDate.getHours();
      if (hour >= 22 || hour < 7) {
        triggerDate.setHours(8, 0, 0, 0);
        if (hour >= 22) triggerDate.setDate(triggerDate.getDate() + 1);
      }
    }

    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Upcoming Reminder',
        body: reminder.title,
        data: { 
          reminderId: reminder.id, 
          businessId: reminder.businessId,
          customerId: reminder.relatedId 
        },
        sound: true,
      },
      trigger: { 
        type: Notifications.SchedulableTriggerInputTypes.DATE,
        date: triggerDate 
      },
    });

    return id;
  }

  /**
   * Cancel and dismiss any scheduled or delivered notifications for a specific reminder
   */
  static async clearNotificationsForReminder(reminderId: string) {
    if (!Notifications) return;
    try {
      if (Notifications.getAllScheduledNotificationsAsync) {
        const scheduled = await Notifications.getAllScheduledNotificationsAsync();
        for (const notif of scheduled) {
          if (notif.content?.data?.reminderId === reminderId) {
            await Notifications.cancelScheduledNotificationAsync(notif.identifier);
          }
        }
      }
      if (Notifications.getPresentedNotificationsAsync) {
        const presented = await Notifications.getPresentedNotificationsAsync();
        for (const notif of presented) {
          if (notif.request?.content?.data?.reminderId === reminderId) {
            await Notifications.dismissNotificationAsync(notif.request.identifier);
          }
        }
      }
    } catch (e) {
      console.warn('Could not clear notification for reminder', e);
    }
  }

  /**
   * Cancel and dismiss any scheduled or delivered notifications for a customer
   */
  static async clearNotificationsForCustomer(customerId: string) {
    if (!Notifications) return;
    try {
      if (Notifications.getAllScheduledNotificationsAsync) {
        const scheduled = await Notifications.getAllScheduledNotificationsAsync();
        for (const notif of scheduled) {
          if (notif.content?.data?.customerId === customerId) {
            await Notifications.cancelScheduledNotificationAsync(notif.identifier);
          }
        }
      }
      if (Notifications.getPresentedNotificationsAsync) {
        const presented = await Notifications.getPresentedNotificationsAsync();
        for (const notif of presented) {
          if (notif.request?.content?.data?.customerId === customerId) {
            await Notifications.dismissNotificationAsync(notif.request.identifier);
          }
        }
      }
    } catch (e) {
      console.warn('Could not clear notification for customer', e);
    }
  }

  /**
   * Cancel a scheduled notification (if reminder is deleted or completed)
   */
  static async cancelScheduledNotification(identifier: string) {
    if (!Notifications) return;
    await Notifications.cancelScheduledNotificationAsync(identifier);
  }

  /**
   * Cancel all notifications (e.g. on logout)
   */
  static async cancelAll() {
    if (!Notifications) return;
    await Notifications.cancelAllScheduledNotificationsAsync();
  }

  /**
   * Send an immediate system notification (e.g., Sync Failed)
   */
  static async notifyNow(title: string, body: string, data = {}) {
    if (!Notifications) return;

    const hasPermission = await this.requestPermissions();
    if (!hasPermission) return;

    await Notifications.scheduleNotificationAsync({
      content: { title, body, data, sound: true },
      trigger: null, // null trigger means immediately
    });
  }
}
