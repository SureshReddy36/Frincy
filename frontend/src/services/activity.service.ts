import { database } from '../database';
import { activityLogs } from '../database/schema';
import { useAuthStore } from '../store/authStore';

const generateId = () =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

export interface ActivityChangeDiff {
  field: string;
  label: string;
  from?: any;
  to?: any;
}

export interface ActivityMetadata {
  groupId?: string | null;
  customerId?: string | null;
  customerName?: string;
  amount?: number;
  txType?: string;
  userName?: string;
  changes?: ActivityChangeDiff[];
}

class ActivityService {
  async log(
    businessId: string,
    action: 'CREATE' | 'UPDATE' | 'DELETE',
    entityType: 'CUSTOMER' | 'TRANSACTION',
    entityId: string,
    metadata: ActivityMetadata
  ): Promise<void> {
    try {
      const user = useAuthStore.getState().user;
      if (!user || !businessId) return;

      const now = Math.floor(Date.now() / 1000);
      const userName = user.name || user.email || 'Team Member';

      await database.insert(activityLogs).values({
        id: generateId(),
        businessId,
        userId: user.id,
        action,
        entityType,
        entityId,
        metadata: JSON.stringify({
          ...metadata,
          userName,
        }),
        version: 1,
        syncStatus: 0,
        createdAt: now,
        updatedAt: now,
      });
    } catch (e) {
      console.warn('[ActivityService.log] failed:', e);
    }
  }
}

export const activityService = new ActivityService();

