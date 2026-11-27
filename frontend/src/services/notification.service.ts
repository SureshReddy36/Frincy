import { notificationRepository } from '../repository/notification.repository';
import { and, eq, sql } from 'drizzle-orm';
import { reminderRepository } from '../repository/reminder.repository';
import { customerRepository } from '../repository/customer.repository';
import { productRepository } from '../repository/product.repository';
import { Notification, Reminder } from '../database/models';
import { database } from '../database';
import { customers, notifications as notificationsTable } from '../database/schema';
import { NotificationScheduler } from '../notifications/notificationScheduler';
import { apiClient } from '../api/client';
import { emitDataChanged } from '../sync/socket.client';

class NotificationService {
  private lastNotifFetchAt = 0;
  private notifFetchPromise: Promise<void> | null = null;
  
  // ── Notifications (System & User) ─────────────────────────────────────────

  async fetchServerNotifications(userId?: string): Promise<void> {
    if (this.notifFetchPromise) return this.notifFetchPromise;
    if (Date.now() - this.lastNotifFetchAt < 4000) return;

    this.notifFetchPromise = (async () => {
      try {
        this.lastNotifFetchAt = Date.now();
        const response = await apiClient.get('/notifications');
      const serverNotifs = response.data?.data || [];
      if (!Array.isArray(serverNotifs) || serverNotifs.length === 0) return;

      for (const n of serverNotifs) {
        const toSeconds = (val: any): number => {
          if (typeof val === 'string') {
            const ms = new Date(val).getTime();
            return isNaN(ms) ? Math.floor(Date.now() / 1000) : Math.floor(ms / 1000);
          }
          if (typeof val === 'number') {
            return val > 1e11 ? Math.floor(val / 1000) : val;
          }
          return Math.floor(Date.now() / 1000);
        };
        const createdAt = toSeconds(n.createdAt);
        const updatedAt = toSeconds(n.updatedAt);

        const existing = await database.select().from(notificationsTable).where(eq(notificationsTable.id, n.id)).limit(1);
        if (existing.length === 0) {
          await database.insert(notificationsTable).values({
            id: n.id,
            userId: n.userId,
            title: n.title,
            body: n.body,
            isRead: !!n.isRead,
            createdAt,
            updatedAt,
            syncStatus: 1,
            version: n.version || 1,
          });
        } else if (!existing[0].isRead && !!n.isRead) {
          await database.update(notificationsTable)
            .set({ isRead: true, updatedAt })
            .where(eq(notificationsTable.id, n.id));
        }
      }
      } catch (e) {
        console.warn('[fetchServerNotifications] error:', e);
      } finally {
        this.notifFetchPromise = null;
      }
    })();

    return this.notifFetchPromise;
  }

  async getUserNotifications(userId: string): Promise<Notification[]> {
    this.fetchServerNotifications(userId).catch(() => {});
    return notificationRepository.getNotificationsByUser(userId);
  }

  async markNotificationAsRead(id: string): Promise<void> {
    await notificationRepository.markAsRead(id);
    emitDataChanged();
    try {
      await apiClient.patch(`/notifications/${id}/read`);
    } catch {}
  }

  async markAllNotificationsAsRead(userId: string): Promise<void> {
    await notificationRepository.markAllAsRead(userId);
    emitDataChanged();
    try {
      await apiClient.post('/notifications/read-all');
    } catch {}
  }

  async addSystemNotification(userId: string, title: string, body: string): Promise<Notification> {
    return notificationRepository.create({
      userId,
      title,
      body,
      isRead: false,
    });
  }

  // ── Reminders ─────────────────────────────────────────────────────────────

  async getReminders(businessId: string): Promise<Reminder[]> {
    return reminderRepository.getRemindersByBusiness(businessId);
  }

  async addReminder(businessId: string, title: string, dueDate: Date, relatedId?: string): Promise<Reminder> {
    return reminderRepository.create({
      businessId,
      title,
      dueDate: Math.floor(dueDate.getTime() / 1000),
      status: 'PENDING',
      relatedId: relatedId ?? null,
    });
  }

  async updateReminderStatus(id: string, status: 'PENDING' | 'COMPLETED' | 'SNOOZED', newDate?: Date): Promise<Reminder> {
    const updateData: any = { status };
    if (newDate) {
      updateData.dueDate = Math.floor(newDate.getTime() / 1000);
    }
    return reminderRepository.update(id, updateData);
  }

  async deleteReminder(id: string): Promise<void> {
    return reminderRepository.delete(id);
  }

  async clearRemindersForCustomer(businessId: string, customerId: string): Promise<void> {
    try {
      const pendingReminders = await reminderRepository.getPendingRemindersByRelatedId(businessId, customerId);
      for (const reminder of pendingReminders) {
        await reminderRepository.update(reminder.id, {
          status: 'COMPLETED',
          updatedAt: Math.floor(Date.now() / 1000),
          syncStatus: 0,
        });
        await NotificationScheduler.clearNotificationsForReminder(reminder.id);
      }
      await NotificationScheduler.clearNotificationsForCustomer(customerId);
    } catch (e) {
      console.warn('Failed to clear reminders for customer', e);
    }
  }

  // ── Smart Reminders Generation ────────────────────────────────────────────

  async generateSmartReminders(businessId: string): Promise<void> {
    const [overdueCustomers, lowStockProducts, pendingReminders] = await Promise.all([
      database.select().from(customers).where(
        and(eq(customers.businessId, businessId), sql`${customers.balance} < 0`, sql`${customers.deletedAt} IS NULL`)
      ) as any,
      productRepository.getLowStockProducts(businessId),
      reminderRepository.getPendingReminders(businessId),
    ]);

    const existingRelatedIds = new Set(pendingReminders.map(r => r.relatedId));
    const nowTimestamp = Math.floor(Date.now() / 1000);

    // 1. Overdue Customers - Disabled to prevent spam. Users should manually set due dates on transactions.

    // 2. Low Stock Products
    for (const p of lowStockProducts) {
      if (!existingRelatedIds.has(p.id)) {
        await reminderRepository.create({
          businessId,
          title: `Low stock alert: ${p.name} (Quantity: ${p.quantity})`,
          dueDate: nowTimestamp,
          status: 'PENDING',
          relatedId: p.id,
        });
        existingRelatedIds.add(p.id);
      }
    }
  }
}

export const notificationService = new NotificationService();
