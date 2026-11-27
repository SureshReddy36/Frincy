import { database } from '../database';
import { schemaTables } from '../database/schema';
import { apiClient } from '../api/client';
import { SyncChanges, SyncResponse } from './sync.types';
import { ConflictResolver } from './conflict.resolver';
import { useSyncStore } from '../store/syncStore';
import { eq } from 'drizzle-orm';

export class DownloadProcessor {
  /**
   * Pulls changes from the server and applies them locally
   */
  static async pullChanges(businessId: string | null, lastPulledAt: number, forceFull: boolean = false): Promise<number> {
    // If forceFull is true OR if there is no active business selected yet (e.g. logging into a new device),
    // always pull from epoch 0 so all user businesses and account records are downloaded
    const effectiveLastPulledAt = (forceFull || !businessId) ? 0 : lastPulledAt;

    const response = await apiClient.get('/sync/pull', {
      params: {
        lastPulledAt: effectiveLastPulledAt,
        businessId: businessId ?? undefined,
      },
    });

    const { changes, timestamp } = response.data as SyncResponse;

    await this.applyChanges(changes);

    const downloaded = this.countChangeset(changes);
    useSyncStore.getState().addLog({
      timestamp: Date.now(),
      event: 'PULL_COMPLETED',
      message: `Pulled ${downloaded} records from server`,
      records: { downloaded },
    });

    // If businesses or memberships were created, updated, or deleted, immediately refresh the business store
    if (
      (changes.businesses?.created?.length ?? 0) > 0 ||
      (changes.businesses?.updated?.length ?? 0) > 0 ||
      (changes.businesses?.deleted?.length ?? 0) > 0 ||
      (changes.business_members?.created?.length ?? 0) > 0 ||
      (changes.business_members?.deleted?.length ?? 0) > 0
    ) {
      try {
        const { useAuthStore } = await import('../store/authStore');
        const { useBusinessStore } = await import('../store/businessStore');
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          await useBusinessStore.getState().loadBusinesses(userId);
        }
      } catch {}
    }

    return timestamp;
  }

  /**
   * Convert any ISO date strings in a server record to Unix SECOND timestamps,
   * so they match the SQLite INTEGER columns used locally across the app.
   */
  private static normalizeRecord(record: any): any {
    const dateFields = ['createdAt', 'updatedAt', 'deletedAt', 'dueDate', 'date', 'expiresAt'];
    const normalized = { ...record };
    if (typeof normalized.metadata === 'object' && normalized.metadata !== null) {
      normalized.metadata = JSON.stringify(normalized.metadata);
    }
    for (const field of dateFields) {
      if (normalized[field] && typeof normalized[field] === 'string') {
        const ms = new Date(normalized[field]).getTime();
        normalized[field] = isNaN(ms) ? null : Math.floor(ms / 1000);
      } else if (typeof normalized[field] === 'number' && normalized[field] > 1e11) {
        normalized[field] = Math.floor(normalized[field] / 1000);
      }
    }
    return normalized;
  }

  private static readonly TABLE_ORDER: string[] = [
    'businesses',
    'business_members',
    'customer_groups',
    'customers',
    'ledgers',
    'categories',
    'tags',
    'transactions',
    'transaction_tags',
    'attachments',
    'reminders',
    'folder_members',
    'folder_permissions',
    'folder_invites',
    'activity_logs',
    'edit_history',
    'invitations',
    'notifications',
  ];

  private static async applyChanges(changes: SyncChanges): Promise<void> {
    await database.transaction(async (tx) => {
      // Sort tables in dependency order so parents exist before children
      const tableNames = Object.keys(changes).sort((a, b) => {
        const indexA = DownloadProcessor.TABLE_ORDER.indexOf(a);
        const indexB = DownloadProcessor.TABLE_ORDER.indexOf(b);
        return (indexA === -1 ? 999 : indexA) - (indexB === -1 ? 999 : indexB);
      });

      for (const tableName of tableNames) {
        const tableDef = schemaTables[tableName];
        if (!tableDef) continue; // Skip unknown tables

        const tableChanges = changes[tableName];

        // 1. Handle DELETED records
        if (tableChanges.deleted && tableChanges.deleted.length > 0) {
          for (const id of tableChanges.deleted) {
            // Hard delete locally to match server state
            await tx.delete(tableDef).where(eq(tableDef.id, id));
          }
        }

        // 2. Handle CREATED records
        if (tableChanges.created && tableChanges.created.length > 0) {
          for (const serverRecord of tableChanges.created) {
            // Ensure syncStatus is SYNCED and dates are normalized
            const recordToInsert = { ...this.normalizeRecord(serverRecord), syncStatus: 1 };
            
            // For transactions: ensure customerId is resolved from ledger if missing
            if (tableName === 'transactions' && !recordToInsert.customerId && recordToInsert.ledgerId) {
              try {
                const ledgerRows = await tx.select().from(schemaTables.ledgers).where(eq(schemaTables.ledgers.id, recordToInsert.ledgerId)).limit(1);
                if (ledgerRows.length > 0 && ledgerRows[0].customerId) {
                  recordToInsert.customerId = ledgerRows[0].customerId;
                }
              } catch {}
            }

            // Check if exists locally
            const existing = await tx.select().from(tableDef).where(eq(tableDef.id, serverRecord.id));
            if (existing.length === 0) {
              await tx.insert(tableDef).values(recordToInsert);
            } else {
              // Exists locally, resolve conflict
              const { resolvedRecord } = ConflictResolver.resolve(existing[0], recordToInsert);
              await tx.update(tableDef).set(resolvedRecord).where(eq(tableDef.id, serverRecord.id));
            }
          }
        }

        // 3. Handle UPDATED records
        if (tableChanges.updated && tableChanges.updated.length > 0) {
          for (const serverRecord of tableChanges.updated) {
            const recordToUpdate = { ...this.normalizeRecord(serverRecord), syncStatus: 1 };

            if (tableName === 'transactions' && !recordToUpdate.customerId && recordToUpdate.ledgerId) {
              try {
                const ledgerRows = await tx.select().from(schemaTables.ledgers).where(eq(schemaTables.ledgers.id, recordToUpdate.ledgerId)).limit(1);
                if (ledgerRows.length > 0 && ledgerRows[0].customerId) {
                  recordToUpdate.customerId = ledgerRows[0].customerId;
                }
              } catch {}
            }

            const existing = await tx.select().from(tableDef).where(eq(tableDef.id, serverRecord.id));
            if (existing.length === 0) {
              // Server says updated, but we don't have it. Just create it.
              await tx.insert(tableDef).values(recordToUpdate);
            } else {
              const { resolvedRecord } = ConflictResolver.resolve(existing[0], recordToUpdate);
              await tx.update(tableDef).set(resolvedRecord).where(eq(tableDef.id, serverRecord.id));
            }
          }
        }
      }
    });
  }

  private static countChangeset(changes: SyncChanges): number {
    return Object.values(changes).reduce((acc, c) => {
      if (c && typeof c === 'object') {
        return acc + (c.created?.length ?? 0) + (c.updated?.length ?? 0) + (c.deleted?.length ?? 0);
      }
      return acc;
    }, 0);
  }
}
