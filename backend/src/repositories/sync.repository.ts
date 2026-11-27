import { prisma } from '../index';
import { logger } from '../config/logger.config';
import { authorizationService } from '../services/authorization.service';
import { emitBusinessDeleted } from '../realtime/socket';

// ─── Types ────────────────────────────────────────────────────────────────────

interface SyncChangeset {
  created: Record<string, unknown>[];
  updated: Record<string, unknown>[];
  deleted: string[];
}

interface PullResult {
  businesses: SyncChangeset;
  business_members: SyncChangeset;
  customer_groups: SyncChangeset;
  customers: SyncChangeset;
  ledgers: SyncChangeset;
  categories: SyncChangeset;
  tags: SyncChangeset;
  transactions: SyncChangeset;
  transaction_tags: SyncChangeset;
  attachments: SyncChangeset;
  reminders: SyncChangeset;
  notifications: SyncChangeset;
  folder_members: SyncChangeset;
  folder_permissions: SyncChangeset;
  folder_invites: SyncChangeset;
  activity_logs: SyncChangeset;
  edit_history: SyncChangeset;
  invitations: SyncChangeset;
}

interface PushChanges {
  businesses?: SyncChangeset;
  business_members?: SyncChangeset;
  customer_groups?: SyncChangeset;
  customers?: SyncChangeset;
  ledgers?: SyncChangeset;
  categories?: SyncChangeset;
  tags?: SyncChangeset;
  transactions?: SyncChangeset;
  transaction_tags?: SyncChangeset;
  attachments?: SyncChangeset;
  reminders?: SyncChangeset;
  folder_members?: SyncChangeset;
  folder_permissions?: SyncChangeset;
  folder_invites?: SyncChangeset;
  activity_logs?: SyncChangeset;
  edit_history?: SyncChangeset;
  invitations?: SyncChangeset;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Splits a flat list of records into created / updated / deleted buckets.
 * "Created" = createdAt > lastPulledAt AND not deleted
 * "Updated" = updatedAt > lastPulledAt AND not deleted AND not new
 * "Deleted" = deletedAt is set AND updatedAt > lastPulledAt
 */
function bucket(records: any[], since: Date): SyncChangeset {
  const created: any[] = [];
  const updated: any[] = [];
  const deleted: string[] = [];

  for (const r of records) {
    if (r.deletedAt) {
      deleted.push(r.id);
    } else if (r.createdAt > since) {
      created.push(r);
    } else {
      updated.push(r);
    }
  }

  return { created, updated, deleted };
}

// ─── Repository ───────────────────────────────────────────────────────────────

export class SyncRepository {
  // ── Access helpers ──────────────────────────────────────────────────────────

  async getBusinessIdsForUser(userId: string): Promise<string[]> {
    const [bizMembers, folderMembers] = await Promise.all([
      prisma.businessMember.findMany({
        where: { userId, deletedAt: null },
        select: { businessId: true },
      }),
      prisma.folderMember.findMany({
        where: { userId, deletedAt: null },
        select: { group: { select: { businessId: true } } },
      }),
    ]);
    const ids = new Set<string>();
    bizMembers.forEach(m => ids.add(m.businessId));
    folderMembers.forEach(m => {
      if (m.group?.businessId) ids.add(m.group.businessId);
    });
    return Array.from(ids);
  }

  async assertBusinessAccess(userId: string, businessId: string): Promise<void> {
    const member = await prisma.businessMember.findFirst({
      where: { userId, businessId, deletedAt: null },
    });
    if (!member) {
      throw Object.assign(new Error('Access denied to this business'), { statusCode: 403 });
    }
  }

  // ── Pull ────────────────────────────────────────────────────────────────────

  async pullChanges(userId: string, lastPulledAt: number, businessId?: string): Promise<PullResult> {
    const since = new Date(lastPulledAt);

    // 1. Business-Based Access — strictly scoped to businesses this user is an active member of
    const ownerMemberships = await prisma.businessMember.findMany({
      where: { userId, deletedAt: null },
      select: { businessId: true },
    });
    let fullBusinessIds = ownerMemberships.map((m) => m.businessId);

    // 2. Folder-Level Access — explicit FolderMember rows only
    const folderMemberships = await prisma.folderMember.findMany({
      where: { userId, deletedAt: null },
      select: { groupId: true, group: { select: { businessId: true, deletedAt: true } } },
    });
    const activeFolderMemberships = folderMemberships.filter((m) => !m.group.deletedAt);
    let folderGroupIds = activeFolderMemberships.map((m) => m.groupId);
    let folderBusinessIds = activeFolderMemberships.map((m) => m.group.businessId);

    // Apply specific businessId filter if provided
    if (businessId) {
      const hasFull = fullBusinessIds.includes(businessId);
      const hasFolder = folderBusinessIds.includes(businessId);
      if (hasFull || hasFolder) {
        fullBusinessIds = hasFull ? [businessId] : [];
        folderBusinessIds = hasFolder ? [businessId] : [];
        folderGroupIds = folderMemberships
          .filter(m => m.group.businessId === businessId)
          .map(m => m.groupId);
      } else {
        fullBusinessIds = [];
        folderBusinessIds = [];
        folderGroupIds = [];
      }
    }

    const allBusinessIds = Array.from(new Set([...fullBusinessIds, ...folderBusinessIds]));

    // ── ALWAYS fetch invitations for this user, even if they have no businesses yet ──
    const user = await prisma.user.findUnique({ where: { id: userId } });
    const invitationOrConditions: any[] = [];
    if (allBusinessIds.length > 0) {
      invitationOrConditions.push({ businessId: { in: allBusinessIds } }); // Invites they own/created
    }
    if (user?.email) {
      invitationOrConditions.push({ email: { equals: user.email, mode: 'insensitive' } });
    }
    if (user?.phone) {
      invitationOrConditions.push({ phone: { endsWith: user.phone.slice(-10) } });
    }

    const invitationRecords = invitationOrConditions.length > 0
      ? await prisma.invitation.findMany({
          where: {
            OR: invitationOrConditions,
            updatedAt: { gt: since },
          },
        })
      : [];

    if (allBusinessIds.length === 0) {
      const empty = (): SyncChangeset => ({ created: [], updated: [], deleted: [] });
      return {
        businesses: empty(),
        business_members: empty(),
        customer_groups: empty(),
        customers: empty(),
        ledgers: empty(),
        categories: empty(),
        tags: empty(),
        transactions: empty(),
        transaction_tags: empty(),
        attachments: empty(),
        reminders: empty(),
        notifications: empty(),
        folder_members: empty(),
        folder_permissions: empty(),
        folder_invites: empty(),
        activity_logs: empty(),
        edit_history: empty(),
        invitations: bucket(invitationRecords, since),
      };
    }

    // Durable watermark fast-path: if client already pulled after the last recorded
    // mutation for all accessible businesses (and no new user notifications/invitations),
    // skip scanning all 18 tables.
    if (lastPulledAt > 0 && invitationRecords.length === 0) {
      try {
        const [watermarks, newerNotif] = await Promise.all([
          (prisma as any).syncWatermark
            ? (prisma as any).syncWatermark.findMany({
                where: { businessId: { in: allBusinessIds } },
              })
            : prisma.$queryRawUnsafe<Array<{ businessId: string; lastChangedAt: Date }>>(
                `SELECT "businessId", "lastChangedAt" FROM "SyncWatermark" WHERE "businessId" = ANY($1::text[])`,
                allBusinessIds
              ),
          prisma.notification.findFirst({
            where: { userId, updatedAt: { gt: since } },
            select: { id: true },
          }),
        ]);

        const wmMap = new Map<string, Date>();
        for (const w of watermarks) {
          wmMap.set(w.businessId, w.lastChangedAt);
        }

        const allWatermarksPresent = allBusinessIds.every((id) => wmMap.has(id));
        const anyBusinessChanged = allBusinessIds.some((id) => {
          const changedAt = wmMap.get(id);
          return !changedAt || changedAt > since;
        });

        if (allWatermarksPresent && !anyBusinessChanged && !newerNotif) {
          return this.emptyPullResult();
        }
      } catch {
        // Fallback to full pull if watermark table is unavailable
      }
    }

    const sinceFilter = { updatedAt: { gt: since } };
    
    // For records where full access gets everything in business, and folder access gets specific groups
    const groupAccessFilter = {
      OR: [
        { businessId: { in: fullBusinessIds } },
        { id: { in: folderGroupIds } }
      ]
    };

    const customerAccessFilter = {
      OR: [
        { businessId: { in: fullBusinessIds } },
        { groupId: { in: folderGroupIds } },
        { groupId: null, businessId: { in: fullBusinessIds } } // unassigned customers only for full members
      ]
    };

    const ledgerAccessFilter = {
      OR: [
        { businessId: { in: fullBusinessIds } },
        { customer: { groupId: { in: folderGroupIds } } }
      ]
    };

    const transactionAccessFilter = {
      OR: [
        { ledger: { businessId: { in: fullBusinessIds } } },
        { ledger: { customer: { groupId: { in: folderGroupIds } } } }
      ]
    };

    // Helper to retry transient connection drops on remote PgBouncer
    const retryQuery = async <T>(fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn();
      } catch (err: any) {
        logger.warn(`[Sync Pull] Transient DB error (${err.message}). Retrying in 1s...`);
        await new Promise((r) => setTimeout(r, 1000));
        return await fn();
      }
    };

    // ── Execute table queries in 4 small batches to respect Neon's connection pool ──
    const [bizRecords, memberRecords, groupRecords, customerRecords] = await Promise.all([
      retryQuery(() => prisma.business.findMany({ where: { id: { in: allBusinessIds }, updatedAt: { gt: since } } })),
      retryQuery(() =>
        prisma.businessMember.findMany({
          where: {
            businessId: { in: fullBusinessIds },
            ...sinceFilter,
          },
        })
      ),
      retryQuery(() => prisma.customerGroup.findMany({ where: { ...groupAccessFilter, ...sinceFilter } })),
      retryQuery(() => prisma.customer.findMany({ where: { ...customerAccessFilter, ...sinceFilter } })),
    ]);

    const [ledgerRecords, categoryRecords, tagRecords, txRecords] = await Promise.all([
      retryQuery(() => prisma.ledger.findMany({ where: { ...ledgerAccessFilter, ...sinceFilter } })),
      retryQuery(() => prisma.category.findMany({ where: { businessId: { in: allBusinessIds }, ...sinceFilter } })),
      retryQuery(() => prisma.tag.findMany({ where: { businessId: { in: allBusinessIds }, ...sinceFilter } })),
      retryQuery(() => prisma.transaction.findMany({ where: { ...transactionAccessFilter, ...sinceFilter } })),
    ]);

    const [txTagRecords, attachmentRecords, reminderRecords, notificationRecords] = await Promise.all([
      retryQuery(() => prisma.transactionTag.findMany({ where: { transaction: transactionAccessFilter, ...sinceFilter } })),
      retryQuery(() => prisma.attachment.findMany({ where: { transaction: transactionAccessFilter, ...sinceFilter } })),
      retryQuery(() => prisma.reminder.findMany({ where: { businessId: { in: fullBusinessIds }, ...sinceFilter } })),
      retryQuery(() => prisma.notification.findMany({ where: { userId, ...sinceFilter } })),
    ]);

    const [folderMemberRecords, folderPermissionRecords, folderInviteRecords, rawActivityLogRecords, editHistoryRecords] = await Promise.all([
      retryQuery(() => prisma.folderMember.findMany({ where: { group: groupAccessFilter, ...sinceFilter } })),
      retryQuery(() => prisma.folderPermission.findMany({ where: { member: { group: groupAccessFilter }, ...sinceFilter } })),
      retryQuery(() => prisma.folderInvite.findMany({ where: { group: groupAccessFilter, ...sinceFilter } })),
      retryQuery(() => prisma.activityLog.findMany({ where: { businessId: { in: allBusinessIds }, ...sinceFilter } })),
      retryQuery(() => prisma.editHistory.findMany({ where: { businessId: { in: fullBusinessIds }, ...sinceFilter } })),
    ]);

    // Filter activity logs so STAFF only receives logs for their authorized folders
    const allowedCustIdsForLogs = new Set(customerRecords.map((c) => c.id));
    const activityLogRecords = rawActivityLogRecords.filter((log) => {
      if (fullBusinessIds.includes(log.businessId)) return true;
      const meta = (log.metadata as any) || {};
      if (meta.groupId && folderGroupIds.includes(meta.groupId)) return true;
      if (meta.customerId && allowedCustIdsForLogs.has(meta.customerId)) return true;
      if (log.entityType === 'CUSTOMER' && allowedCustIdsForLogs.has(log.entityId)) return true;
      return false;
    });

    return {
      businesses: bucket(bizRecords, since),
      business_members: bucket(memberRecords, since),
      customer_groups: bucket(groupRecords, since),
      customers: bucket(customerRecords, since),
      ledgers: bucket(ledgerRecords, since),
      categories: bucket(categoryRecords, since),
      tags: bucket(tagRecords, since),
      transactions: bucket(txRecords, since),
      transaction_tags: bucket(txTagRecords, since),
      attachments: bucket(attachmentRecords, since),
      reminders: bucket(reminderRecords, since),
      notifications: bucket(notificationRecords, since),
      folder_members: bucket(folderMemberRecords, since),
      folder_permissions: bucket(folderPermissionRecords, since),
      folder_invites: bucket(folderInviteRecords, since),
      activity_logs: bucket(activityLogRecords, since),
      edit_history: bucket(editHistoryRecords, since),
      invitations: bucket(invitationRecords, since),
    };
  }

  private emptyPullResult(): PullResult {
    const empty = (): SyncChangeset => ({ created: [], updated: [], deleted: [] });
    return {
      businesses: empty(),
      business_members: empty(),
      customer_groups: empty(),
      customers: empty(),
      ledgers: empty(),
      categories: empty(),
      tags: empty(),
      transactions: empty(),
      transaction_tags: empty(),
      attachments: empty(),
      reminders: empty(),
      notifications: empty(),
      folder_members: empty(),
      folder_permissions: empty(),
      folder_invites: empty(),
      activity_logs: empty(),
      edit_history: empty(),
      invitations: empty(),
    };
  }

  // ── Push ────────────────────────────────────────────────────────────────────

  async pushChanges(
    userId: string,
    changes: PushChanges,
    _lastPulledAt: number,
  ): Promise<{ uploaded: number; conflicts: number; affectedBusinessIds: string[]; affectedGroupIds: string[]; changedTables: string[] }> {
    const syncTime = new Date();
    let uploaded = 0;
    let conflicts = 0;
    const affectedBusinessIds = new Set<string>();
    const affectedGroupIds = new Set<string>();
    const changedTables = new Set<string>();

    // Step 1: Handle businesses safely — allow creating NEW businesses (not yet in DB),
    // and only allow existing OWNERs to update/delete existing businesses.
    let scope = await authorizationService.getUserAccessScope(userId);
    if (changes.businesses) {
      const bizRecords = [...(changes.businesses.created ?? []), ...(changes.businesses.updated ?? [])];
      for (const b of bizRecords) {
        if (!b?.id) continue;
        try {
          const existingBiz = await prisma.business.findUnique({ where: { id: b.id as string } });
          if (!existingBiz) {
            const sanitizedBiz = this.sanitize(b, 'businesses');
            await prisma.business.create({
              data: {
                ...sanitizedBiz,
                createdAt: sanitizedBiz.createdAt || syncTime,
                updatedAt: syncTime,
              },
            });
            await prisma.businessMember.upsert({
              where: { userId_businessId: { userId, businessId: b.id as string } },
              create: { businessId: b.id as string, userId, role: 'OWNER', createdAt: syncTime, updatedAt: syncTime },
              update: { deletedAt: null, role: 'OWNER', updatedAt: syncTime },
            });
            uploaded++;
            affectedBusinessIds.add(b.id as string);
            changedTables.add('businesses');
          } else if (scope.ownerBusinessIds.has(existingBiz.id)) {
            const clientVersion = (b as any).version ?? 0;
            if (existingBiz.version > clientVersion) {
              conflicts++;
              continue;
            }
            const sanitizedBiz = this.sanitize(b, 'businesses');
            await prisma.business.update({
              where: { id: existingBiz.id },
              data: { ...sanitizedBiz, id: existingBiz.id, updatedAt: syncTime, version: { increment: 1 } },
            });
            uploaded++;
            affectedBusinessIds.add(existingBiz.id);
            changedTables.add('businesses');
          } else {
            logger.warn(`[Sync Push] Rejected business update — userId=${userId} is not OWNER of businessId=${b.id}`);
          }
        } catch (err: any) {
          logger.warn(`[Sync Push] Business upsert failed id=${b.id}: ${err.message}`);
        }
      }
      scope = await authorizationService.getUserAccessScope(userId);
    }

    // Helper to authorize a single record against OWNER or folder-level STAFF permissions
    const authorizeRecord = async (
      tableName: string | undefined,
      record: any,
      op: 'CREATE' | 'UPDATE' | 'DELETE',
      existing: any
    ): Promise<{ allowed: boolean; bizId?: string; groupId?: string | null }> => {
      const target = record ?? existing;
      if (!target) return { allowed: false };

      if (tableName === 'business_members' || tableName === 'customer_groups' || tableName === 'categories' || tableName === 'tags' || tableName === 'reminders' || tableName === 'edit_history' || tableName === 'invitations') {
        const bId = existing?.businessId ?? target.businessId;
        if (!bId || !scope.ownerBusinessIds.has(bId)) return { allowed: false };
        return { allowed: true, bizId: bId, groupId: tableName === 'customer_groups' ? target.id : undefined };
      }

      if (tableName === 'customers') {
        const bId = existing?.businessId ?? target.businessId;
        if (bId && scope.ownerBusinessIds.has(bId)) {
          return { allowed: true, bizId: bId, groupId: target.groupId ?? existing?.groupId };
        }
        const bizRole = bId ? scope.businessRoles.get(bId) : undefined;
        if (bizRole) {
          if (op === 'DELETE' && bizRole !== 'MANAGER') return { allowed: false };
          return { allowed: true, bizId: bId, groupId: target.groupId ?? existing?.groupId };
        }
        const existingGroupId = existing?.groupId;
        const targetGroupId = target.groupId ?? existingGroupId;
        if (existing && (!existingGroupId || !scope.allowedFolderIds.has(existingGroupId))) {
          return { allowed: false };
        }
        if (!targetGroupId || !scope.allowedFolderIds.has(targetGroupId)) {
          return { allowed: false };
        }
        const perms = scope.permissionsByGroup.get(targetGroupId);
        if (!perms) return { allowed: false };
        const action = op === 'CREATE' ? 'CREATE_CUSTOMER' : op === 'UPDATE' ? 'EDIT_CUSTOMER' : 'DELETE_CUSTOMER';
        if (!authorizationService.hasFolderPermission(perms, action)) return { allowed: false };
        return { allowed: true, bizId: bId, groupId: targetGroupId };
      }

      if (tableName === 'ledgers') {
        const bId = existing?.businessId ?? target.businessId;
        const custId = existing?.customerId ?? target.customerId;
        let custGroupId: string | null = null;
        if (custId) {
          const cust = await prisma.customer.findUnique({ where: { id: custId }, select: { groupId: true, businessId: true } });
          custGroupId = cust?.groupId ?? null;
          if (!bId && cust?.businessId) {
            if (scope.ownerBusinessIds.has(cust.businessId)) return { allowed: true, bizId: cust.businessId, groupId: custGroupId };
          }
        }
        if (bId && scope.ownerBusinessIds.has(bId)) {
          return { allowed: true, bizId: bId, groupId: custGroupId };
        }
        const bizRole = bId ? scope.businessRoles.get(bId) : undefined;
        if (bizRole) {
          if (op === 'DELETE' && bizRole !== 'MANAGER') return { allowed: false };
          return { allowed: true, bizId: bId, groupId: custGroupId };
        }
        if (!custGroupId || !scope.allowedFolderIds.has(custGroupId)) return { allowed: false };
        return { allowed: true, bizId: bId, groupId: custGroupId };
      }

      if (tableName === 'transactions') {
        const ledgerId = existing?.ledgerId ?? target.ledgerId;
        if (!ledgerId) return { allowed: false };
        const ledger = await prisma.ledger.findUnique({
          where: { id: ledgerId },
          include: { customer: { select: { groupId: true } } },
        });
        if (!ledger) return { allowed: false };
        const gId = ledger.customer?.groupId ?? null;
        if (scope.ownerBusinessIds.has(ledger.businessId)) {
          return { allowed: true, bizId: ledger.businessId, groupId: gId };
        }
        const bizRole = scope.businessRoles.get(ledger.businessId);
        if (bizRole) {
          if (op === 'DELETE' && bizRole !== 'MANAGER') return { allowed: false };
          return { allowed: true, bizId: ledger.businessId, groupId: gId };
        }
        if (!gId || !scope.allowedFolderIds.has(gId)) return { allowed: false };
        const perms = scope.permissionsByGroup.get(gId);
        if (!perms) return { allowed: false };
        const action = op === 'CREATE' ? 'CREATE_TX' : op === 'UPDATE' ? 'EDIT_TX' : 'DELETE_TX';
        if (!authorizationService.hasFolderPermission(perms, action)) return { allowed: false };
        return { allowed: true, bizId: ledger.businessId, groupId: gId };
      }

      if (tableName === 'transaction_tags' || tableName === 'attachments') {
        const txId = existing?.transactionId ?? target.transactionId;
        if (!txId) return { allowed: false };
        const tx = await prisma.transaction.findUnique({
          where: { id: txId },
          include: { ledger: { include: { customer: { select: { groupId: true } } } } },
        });
        if (!tx) return { allowed: false };
        const bId = tx.ledger.businessId;
        const gId = tx.ledger.customer?.groupId ?? null;
        if (scope.ownerBusinessIds.has(bId)) return { allowed: true, bizId: bId, groupId: gId };
        if (!gId || !scope.allowedFolderIds.has(gId)) return { allowed: false };
        return { allowed: true, bizId: bId, groupId: gId };
      }

      if (tableName === 'folder_members' || tableName === 'folder_invites') {
        const gId = existing?.groupId ?? target.groupId;
        if (!gId) return { allowed: false };
        const group = await prisma.customerGroup.findUnique({ where: { id: gId }, select: { businessId: true } });
        if (!group || !scope.ownerBusinessIds.has(group.businessId)) return { allowed: false };
        return { allowed: true, bizId: group.businessId, groupId: gId };
      }

      if (tableName === 'folder_permissions') {
        const memberId = existing?.memberId ?? target.memberId;
        if (!memberId) return { allowed: false };
        const fm = await prisma.folderMember.findUnique({
          where: { id: memberId },
          include: { group: { select: { businessId: true, id: true } } },
        });
        if (!fm?.group || !scope.ownerBusinessIds.has(fm.group.businessId)) return { allowed: false };
        return { allowed: true, bizId: fm.group.businessId, groupId: fm.group.id };
      }

      if (tableName === 'activity_logs') {
        const bId = existing?.businessId ?? target.businessId;
        if (bId && scope.ownerBusinessIds.has(bId)) return { allowed: true, bizId: bId };
        let meta: any = target.metadata;
        if (typeof meta === 'string') {
          try { meta = JSON.parse(meta); } catch { meta = {}; }
        }
        const gId = meta?.groupId;
        if (gId && scope.allowedFolderIds.has(gId)) return { allowed: true, bizId: bId, groupId: gId };
        if (meta?.customerId) {
          const c = await prisma.customer.findUnique({ where: { id: meta.customerId }, select: { groupId: true, businessId: true } });
          if (c?.groupId && scope.allowedFolderIds.has(c.groupId)) return { allowed: true, bizId: c.businessId, groupId: c.groupId };
        }
        return { allowed: false };
      }

      return { allowed: false };
    };

    const apply = async (
      modelDelegate: any,
      data: SyncChangeset | undefined,
      _getBusinessId?: (record: any) => string | undefined,
      preProcess?: (record: any) => Promise<any>,
      tableName?: string
    ) => {
      if (!data) return;

      // ── Creates & Updates (Batched Prefetch + Idempotent Upsert) ───────────
      const allRecords = [...(data.created ?? []), ...(data.updated ?? [])];
      const recordIds = allRecords.map((r) => r?.id).filter(Boolean) as string[];
      const existingById = new Map<string, any>();

      if (recordIds.length > 0) {
        try {
          const prefetched = await modelDelegate.findMany({
            where: { id: { in: recordIds } },
          });
          for (const row of prefetched) {
            existingById.set(row.id, row);
          }
        } catch {}
      }

      for (const record of allRecords) {
        if (!record?.id) continue;

        try {
          const processedRecord = preProcess ? await preProcess(record) : record;
          if (!processedRecord) continue;

          const sanitized = this.sanitize(processedRecord, tableName);

          let existing = existingById.get(sanitized.id) ?? null;
          if (!existing && tableName === 'business_members' && sanitized.userId && sanitized.businessId) {
            existing = await modelDelegate.findUnique({
              where: { userId_businessId: { userId: sanitized.userId, businessId: sanitized.businessId } },
            });
          }
          if (!existing && tableName === 'folder_invites' && sanitized.token) {
            existing = await modelDelegate.findUnique({
              where: { token: sanitized.token },
            });
          }
          if (!existing && tableName === 'folder_members' && sanitized.userId && sanitized.groupId) {
            existing = await modelDelegate.findUnique({
              where: { userId_groupId: { userId: sanitized.userId, groupId: sanitized.groupId } },
            });
          }

          const auth = await authorizeRecord(tableName, sanitized, existing ? 'UPDATE' : 'CREATE', existing);
          if (!auth.allowed) {
            logger.warn(`[Sync Push] Forbidden ${existing ? 'UPDATE' : 'CREATE'} on table=${tableName} id=${sanitized.id} by userId=${userId}`);
            continue;
          }

          const clientVersion = (sanitized as any).version ?? 0;
          const clientUpdatedAt = sanitized.updatedAt instanceof Date ? sanitized.updatedAt.getTime() : 0;
          const serverUpdatedAt = existing?.updatedAt instanceof Date ? existing.updatedAt.getTime() : 0;

          if (
            existing &&
            (existing.version > clientVersion || (existing.version === clientVersion && serverUpdatedAt > clientUpdatedAt + 1000))
          ) {
            conflicts++;
            logger.info(
              `[Sync Conflict] server v${existing.version} > client v${clientVersion} for id=${sanitized.id}`,
            );
            continue;
          }

          if (existing) {
            await modelDelegate.update({
              where: { id: existing.id },
              data: {
                ...sanitized,
                id: existing.id,
                updatedAt: syncTime,
                version: { increment: 1 },
              },
            });
          } else {
            try {
              await modelDelegate.create({
                data: {
                  ...sanitized,
                  createdAt: sanitized.createdAt || syncTime,
                  updatedAt: syncTime,
                },
              });
            } catch (createErr: any) {
              if (createErr.code === 'P2002' && tableName === 'business_members' && sanitized.userId && sanitized.businessId) {
                await modelDelegate.update({
                  where: { userId_businessId: { userId: sanitized.userId, businessId: sanitized.businessId } },
                  data: {
                    ...sanitized,
                    updatedAt: syncTime,
                    version: { increment: 1 },
                  },
                });
              } else if (createErr.code === 'P2002' && tableName === 'folder_invites' && sanitized.token) {
                await modelDelegate.update({
                  where: { token: sanitized.token },
                  data: {
                    ...sanitized,
                    updatedAt: syncTime,
                    version: { increment: 1 },
                  },
                });
              } else if (createErr.code === 'P2002' && tableName === 'folder_members' && sanitized.userId && sanitized.groupId) {
                await modelDelegate.update({
                  where: { userId_groupId: { userId: sanitized.userId, groupId: sanitized.groupId } },
                  data: {
                    ...sanitized,
                    updatedAt: syncTime,
                    version: { increment: 1 },
                  },
                });
              } else {
                throw createErr;
              }
            }
          }
          uploaded++;
          if (tableName) changedTables.add(tableName);
          if (auth.bizId) affectedBusinessIds.add(auth.bizId);
          if (auth.groupId) affectedGroupIds.add(auth.groupId);
        } catch (e: any) {
          logger.warn(`[Sync Push] Upsert failed for table=${tableName || 'unknown'} id=${record.id}: ${e.message}`);
        }
      }

      // ── Deletes (soft, authorized per-record, batched updateMany) ──────────
      const deleteIds = (data.deleted ?? []).filter(Boolean);
      if (deleteIds.length > 0) {
        try {
          const existingDeletes = await modelDelegate.findMany({
            where: { id: { in: deleteIds } },
          });
          const authorizedIds: string[] = [];
          for (const existing of existingDeletes) {
            const auth = await authorizeRecord(tableName, null, 'DELETE', existing);
            if (!auth.allowed) {
              logger.warn(`[Sync Push] Forbidden DELETE on table=${tableName} id=${existing.id} by userId=${userId}`);
              continue;
            }
            authorizedIds.push(existing.id);
            if (auth.bizId) affectedBusinessIds.add(auth.bizId);
            if (auth.groupId) affectedGroupIds.add(auth.groupId);
          }

          if (authorizedIds.length > 0) {
            await modelDelegate.updateMany({
              where: { id: { in: authorizedIds } },
              data: { deletedAt: syncTime, updatedAt: syncTime, version: { increment: 1 } },
            });
            uploaded += authorizedIds.length;
            if (tableName) changedTables.add(tableName);
          }
        } catch (e: any) {
          logger.warn(`[Sync Push] Batch delete failed for table=${tableName || 'unknown'}: ${e.message}`);
        }
      }
    };

    const biz = (r: any) => r.businessId;

    const resolveMemberUser = async (record: any) => {
      if (record.userId && !record.userId.includes('-')) {
        const u = await prisma.user.findFirst({
          where: {
            OR: [{ email: record.userId }, { phone: record.userId }],
          },
        });
        if (u) return { ...record, userId: u.id };
        return null;
      }
      return record;
    };

    // Apply business members (OWNER only)
    await apply(prisma.businessMember, changes.business_members, biz, resolveMemberUser, 'business_members');
    scope = await authorizationService.getUserAccessScope(userId);

    // Handle business deletions pushed via sync (OWNER only)
    if (changes.businesses?.deleted?.length) {
      for (const delItem of changes.businesses.deleted) {
        const bId = typeof delItem === 'string' ? delItem : (delItem as any)?.id;
        if (bId && scope.ownerBusinessIds.has(bId)) {
          await prisma.business.update({
            where: { id: bId },
            data: { deletedAt: syncTime, updatedAt: syncTime, version: { increment: 1 } },
          });
          uploaded++;
          affectedBusinessIds.add(bId);
          changedTables.add('businesses');
          await emitBusinessDeleted(bId, userId);
        }
      }
      scope = await authorizationService.getUserAccessScope(userId);
    }

    // Apply all other tables strictly scoped to OWNER or authorized FolderMember permissions
    await apply(prisma.customerGroup, changes.customer_groups, biz, undefined, 'customer_groups');
    await apply(prisma.customer, changes.customers, biz, undefined, 'customers');
    await apply(prisma.ledger, changes.ledgers, biz, undefined, 'ledgers');
    await apply(prisma.category, changes.categories, biz, undefined, 'categories');
    await apply(prisma.tag, changes.tags, biz, undefined, 'tags');
    await apply(prisma.transaction, changes.transactions, undefined, undefined, 'transactions');
    await apply(prisma.transactionTag, changes.transaction_tags, undefined, undefined, 'transaction_tags');
    await apply(prisma.attachment, changes.attachments, undefined, undefined, 'attachments');
    await apply(prisma.reminder, changes.reminders, biz, undefined, 'reminders');
    await apply(prisma.folderMember, changes.folder_members, undefined, resolveMemberUser, 'folder_members');
    await apply(prisma.folderPermission, changes.folder_permissions, undefined, undefined, 'folder_permissions');
    await apply(prisma.folderInvite, changes.folder_invites, undefined, undefined, 'folder_invites');
    await apply(prisma.activityLog, changes.activity_logs, biz, undefined, 'activity_logs');
    await apply(prisma.editHistory, changes.edit_history, biz, undefined, 'edit_history');
    await apply(prisma.invitation, changes.invitations, biz, undefined, 'invitations');

    // Update durable SyncWatermark in PostgreSQL for all affected businesses
    if (uploaded > 0) {
      const targetBizIds = Array.from(affectedBusinessIds);
      for (const bId of targetBizIds) {
        try {
          if ((prisma as any).syncWatermark) {
            await (prisma as any).syncWatermark.upsert({
              where: { businessId: bId },
              create: { businessId: bId, lastChangedAt: syncTime, version: 1 },
              update: { lastChangedAt: syncTime, version: { increment: 1 } },
            });
          } else {
            await prisma.$executeRawUnsafe(
              `INSERT INTO "SyncWatermark" ("businessId", "lastChangedAt", "version", "updatedAt")
               VALUES ($1, $2, 1, $2)
               ON CONFLICT ("businessId") DO UPDATE
               SET "lastChangedAt" = EXCLUDED."lastChangedAt",
                   "version" = "SyncWatermark"."version" + 1,
                   "updatedAt" = EXCLUDED."updatedAt"`,
              bId,
              syncTime
            );
          }
        } catch {}
      }
    }

    return {
      uploaded,
      conflicts,
      affectedBusinessIds: Array.from(affectedBusinessIds),
      affectedGroupIds: Array.from(affectedGroupIds),
      changedTables: Array.from(changedTables),
    };
  }

  // ── Initial Sync ────────────────────────────────────────────────────────────

  async initialPull(userId: string, businessId: string): Promise<PullResult> {
    await this.assertBusinessAccess(userId, businessId);
    // Pull everything from epoch 0
    return this.pullChanges(userId, 0, businessId);
  }

  // ── Status ──────────────────────────────────────────────────────────────────

  async getSyncStatus(userId: string) {
    const meta = await prisma.syncMetadata.findUnique({ where: { userId } });
    return meta ?? { userId, lastPulledAt: null, lastPushedAt: null };
  }

  async upsertSyncMetadata(userId: string, type: 'pull' | 'push') {
    const now = new Date();
    await prisma.syncMetadata.upsert({
      where: { userId },
      create: {
        userId,
        lastPulledAt: type === 'pull' ? now : null,
        lastPushedAt: type === 'push' ? now : null,
      },
      update: {
        lastPulledAt: type === 'pull' ? now : undefined,
        lastPushedAt: type === 'push' ? now : undefined,
      },
    });
  }

  // ── Helpers ─────────────────────────────────────────────────────────────────

  private toDate(val: any): Date | null {
    if (val === null || val === undefined) return null;
    if (val instanceof Date) return val;
    if (typeof val === 'number') {
      return new Date(val < 1e11 ? val * 1000 : val);
    }
    if (typeof val === 'string') {
      const d = new Date(val);
      return isNaN(d.getTime()) ? null : d;
    }
    return null;
  }

  /** Strip any client-supplied fields that should never be trusted or are not in the Prisma schema */
  private sanitize(record: any, tableName?: string): any {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { _status, _changed, syncStatus, deviceId, serverId, updatedBy, ...safe } = record;

    const dateFields = ['createdAt', 'updatedAt', 'deletedAt', 'dueDate', 'date', 'expiresAt'];
    for (const f of dateFields) {
      if (f in safe) {
        safe[f] = this.toDate(safe[f]);
      }
    }

    if (tableName === 'customers') {
      delete safe.avatarUrl;
    }

    if (tableName === 'activity_logs' && typeof safe.metadata === 'string') {
      try {
        safe.metadata = JSON.parse(safe.metadata);
      } catch {
        safe.metadata = { raw: safe.metadata };
      }
    }

    if (tableName === 'transactions') {
      delete safe.customerId;
      if (safe.type && typeof safe.type === 'string') {
        safe.type = safe.type.toUpperCase();
      }
    }

    if (tableName === 'business_members' || tableName === 'folder_members') {
      if (safe.role && typeof safe.role === 'string') {
        safe.role = safe.role.toUpperCase();
        if (safe.role === 'VIEWER') {
          throw Object.assign(new Error('VIEWER role is no longer supported'), { statusCode: 400 });
        }
      }
    }

    return safe;
  }
}
