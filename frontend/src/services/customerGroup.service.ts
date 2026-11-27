import { BaseService } from './base.service';
import { CustomerGroupRepository, customerGroupRepository } from '../repository/customerGroup.repository';
import { CustomerGroup, NewCustomerGroup } from '../database/models';
import { permissionService } from './permission.service';
import { database } from '../database';
import { customerGroups, folderMembers } from '../database/schema';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { useAuthStore } from '../store/authStore';

class CustomerGroupService extends BaseService<typeof customerGroupRepository, NewCustomerGroup, CustomerGroup> {
  constructor() {
    super(customerGroupRepository);
  }

  async getGroups(businessId: string): Promise<CustomerGroup[]> {
    if (!businessId) throw new Error('businessId is required');
    const allGroups = await this.repository.getGroups(businessId);
    
    const accessibleGroupIds = await permissionService.getAccessibleFolderIds(businessId);
    if (accessibleGroupIds === null) {
      // Owner - return all
      return allGroups;
    }
    
    // Filter to only accessible folders
    return allGroups.filter(g => accessibleGroupIds.includes(g.id));
  }

  /**
   * Returns all folders in the active business (if OWNER) PLUS any folders
   * shared with this user across any business via FolderMember.
   */
  async getAllAccessibleFolders(activeBusinessId: string | null): Promise<CustomerGroup[]> {
    const map = new Map<string, CustomerGroup>();

    if (activeBusinessId) {
      const bizGroups = await this.getGroups(activeBusinessId);
      bizGroups.forEach((g) => map.set(g.id, g));
    }

    const userId = useAuthStore.getState().user?.id;
    if (userId) {
      const fmRows = await database
        .select({ groupId: folderMembers.groupId })
        .from(folderMembers)
        .where(and(eq(folderMembers.userId, userId), sql`${folderMembers.deletedAt} IS NULL`));

      const sharedIds = fmRows.map((r) => r.groupId).filter((gid) => !map.has(gid));
      if (sharedIds.length > 0) {
        const sharedGroups = await database
          .select()
          .from(customerGroups)
          .where(and(inArray(customerGroups.id, sharedIds), sql`${customerGroups.deletedAt} IS NULL`));
        sharedGroups.forEach((g) => map.set(g.id, g as unknown as CustomerGroup));
      }
    }

    return Array.from(map.values());
  }

  async getFolderById(groupId: string): Promise<CustomerGroup | null> {
    const rows = await database
      .select()
      .from(customerGroups)
      .where(and(eq(customerGroups.id, groupId), sql`${customerGroups.deletedAt} IS NULL`))
      .limit(1);
    return rows.length > 0 ? (rows[0] as unknown as CustomerGroup) : null;
  }

  async deleteGroup(businessId: string, groupId: string): Promise<void> {
    const isOwner = await permissionService.isBusinessOwner(businessId);
    if (!isOwner) throw new Error('Unauthorized: Only the Business Owner can delete folders.');
    await this.repository.delete(groupId);
  }
}

export const customerGroupService = new CustomerGroupService();
