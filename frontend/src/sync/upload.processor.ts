import { apiClient } from '../api/client';
import { QueueProcessor } from './queue.processor';
import { SyncChanges } from './sync.types';
import { useSyncStore } from '../store/syncStore';
import { database } from '../database';
import { schemaTables } from '../database/schema';
import { ne, inArray, or, isNull } from 'drizzle-orm';

const SYNCABLE_TABLES: Record<string, any> = {
  businesses: schemaTables.businesses,
  business_members: schemaTables.business_members,
  customer_groups: schemaTables.customer_groups,
  customers: schemaTables.customers,
  ledgers: schemaTables.ledgers,
  categories: schemaTables.categories,
  tags: schemaTables.tags,
  transactions: schemaTables.transactions,
  transaction_tags: schemaTables.transaction_tags,
  attachments: schemaTables.attachments,
  reminders: schemaTables.reminders,
  folder_members: schemaTables.folder_members,
  folder_permissions: schemaTables.folder_permissions,
  folder_invites: schemaTables.folder_invites,
  activity_logs: schemaTables.activity_logs,
  edit_history: schemaTables.edit_history,
  invitations: schemaTables.invitations,
};

export class UploadProcessor {
  /**
   * Reads pending queue items and unsynced local SQLite tables, builds a SyncChanges object, and pushes to server.
   * If forceAllLocal is true, it scans all local records in syncable tables to ensure 100% cloud parity.
   */
  static async pushPendingChanges(lastPulledAt: number, forceAllLocal: boolean = false): Promise<void> {
    const pendingItems = await QueueProcessor.getPendingItems();
    const changes: SyncChanges = {};

    // 1. Build payload from pending queue items
    for (const item of pendingItems) {
      if (!changes[item.tableName]) {
        changes[item.tableName] = { created: [], updated: [], deleted: [] };
      }

      const tableChanges = changes[item.tableName];
      
      if (item.operation === 'DELETE') {
        tableChanges.deleted.push(item.recordId);
      } else {
        const payload = item.payload ? JSON.parse(item.payload) : null;
        if (payload) {
          if (item.operation === 'CREATE') {
            tableChanges.created.push(payload);
          } else if (item.operation === 'UPDATE') {
            tableChanges.updated.push(payload);
          }
        }
      }
    }

    // 2. Include unsynced local businesses and memberships (syncStatus !== 1) so the cloud is never missing parent records
    try {
      const unsyncedBiz = await database
        .select()
        .from(schemaTables.businesses)
        .where(or(ne(schemaTables.businesses.syncStatus, 1), isNull(schemaTables.businesses.syncStatus)));
      if (unsyncedBiz && unsyncedBiz.length > 0) {
        if (!changes.businesses) changes.businesses = { created: [], updated: [], deleted: [] };
        for (const b of unsyncedBiz) {
          if (!changes.businesses.created.some((c: any) => c.id === b.id) &&
              !changes.businesses.updated.some((u: any) => u.id === b.id)) {
            changes.businesses.created.push(b);
          }
        }
      }
      const unsyncedMembers = await database
        .select()
        .from(schemaTables.business_members)
        .where(or(ne(schemaTables.business_members.syncStatus, 1), isNull(schemaTables.business_members.syncStatus)));
      if (unsyncedMembers && unsyncedMembers.length > 0) {
        if (!changes.business_members) changes.business_members = { created: [], updated: [], deleted: [] };
        for (const m of unsyncedMembers) {
          if (!changes.business_members.created.some((c: any) => c.id === m.id) &&
              !changes.business_members.updated.some((u: any) => u.id === m.id)) {
            changes.business_members.created.push(m);
          }
        }
      }
    } catch {}

    // 3. Scan syncable local tables for unsynced records (syncStatus !== 1) or all records (if forceAllLocal)
    for (const [tableName, tableDef] of Object.entries(SYNCABLE_TABLES)) {
      if (!tableDef) continue;
      try {
        let records: any[] = [];
        if (forceAllLocal) {
          records = await database.select().from(tableDef as any);
        } else if (tableDef.syncStatus) {
          records = await database
            .select()
            .from(tableDef as any)
            .where(or(ne(tableDef.syncStatus, 1), isNull(tableDef.syncStatus)));
        }

        if (records && records.length > 0) {
          if (!changes[tableName]) {
            changes[tableName] = { created: [], updated: [], deleted: [] };
          }
          for (const r of records) {
            const rId = (r as any).id;
            if (!rId) continue;
            const alreadyInCreated = changes[tableName].created.some((c: any) => c.id === rId);
            const alreadyInUpdated = changes[tableName].updated.some((u: any) => u.id === rId);
            if (!alreadyInCreated && !alreadyInUpdated) {
              changes[tableName].created.push(r);
            }
          }
        }
      } catch (tableErr) {
        // Table might not exist or be empty
      }
    }

    const hasAnyChanges = Object.values(changes).some(
      (c) => (c.created?.length ?? 0) > 0 || (c.updated?.length ?? 0) > 0 || (c.deleted?.length ?? 0) > 0
    );

    if (!hasAnyChanges) return;

    try {
      // Send to server
      const response = await apiClient.post('/sync/push', {
        changes,
        lastPulledAt,
      });

      const { uploaded = 0, conflicts = 0 } = response.data;

      // Mark success for queue items
      for (const item of pendingItems) {
        await QueueProcessor.markSuccess(item);
      }

      // Mark syncStatus = 1 for all pushed records (created + updated) in local SQLite
      for (const [tName, tDef] of Object.entries(SYNCABLE_TABLES)) {
        if (!tDef || !tDef.id || !tDef.syncStatus) continue;
        const pushedList = [
          ...(changes[tName]?.created ?? []),
          ...(changes[tName]?.updated ?? []),
        ];
        const ids = pushedList.map((r: any) => r.id).filter(Boolean);
        if (ids.length > 0) {
          try {
            await database.update(tDef).set({ syncStatus: 1 }).where(inArray(tDef.id, ids));
          } catch {}
        }
      }

      useSyncStore.getState().addLog({
        timestamp: Date.now(),
        event: 'PUSH_COMPLETED',
        message: `Pushed changes (${uploaded} processed, ${conflicts} conflicts)`,
        records: { uploaded, conflicts },
      });
      
    } catch (error: any) {
      const errorMessage = error?.response?.data?.message ?? error?.message ?? 'Upload failed';
      
      // Mark failure for retry backoff
      for (const item of pendingItems) {
        await QueueProcessor.markFailure(item, errorMessage);
      }

      throw error;
    }
  }
}
