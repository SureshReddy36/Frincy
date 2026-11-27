import { database } from '../database';
import { folderMembers, businessMembers, folderPermissions } from '../database/schema';
import { eq, and, sql } from 'drizzle-orm';
import { useAuthStore } from '../store/authStore';

export type BusinessRole = 'OWNER' | 'STAFF' | 'MANAGER' | 'WORKER';

export interface BusinessPermissionData {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  canExport: boolean;
  canManageMembers: boolean;
  canCreateCustomer?: boolean;
  canEditCustomer?: boolean;
  canDeleteCustomer?: boolean;
  canCreateTransaction?: boolean;
  canEditTransaction?: boolean;
  canDeleteTransaction?: boolean;
}

export class PermissionService {
  /**
   * Returns true if the current user is the OWNER of the business.
   */
  async isBusinessOwner(businessId: string): Promise<boolean> {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return false;

    const result = await database
      .select()
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, businessId),
          eq(businessMembers.userId, userId),
          eq(businessMembers.role, 'OWNER'),
          sql`${businessMembers.deletedAt} IS NULL`
        )
      )
      .limit(1);

    return result.length > 0;
  }

  /**
   * Gets the role of the user for a specific business (OWNER or STAFF).
   */
  async getBusinessRole(businessId: string): Promise<BusinessRole | null> {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return null;

    const result = await database
      .select({ role: businessMembers.role })
      .from(businessMembers)
      .where(
        and(
          eq(businessMembers.businessId, businessId),
          eq(businessMembers.userId, userId),
          sql`${businessMembers.deletedAt} IS NULL`
        )
      )
      .limit(1);

    return result.length > 0 ? (result[0].role as BusinessRole) : null;
  }

  /**
   * Maps a BusinessRole (OWNER or STAFF) to default permissions.
   */
  getPermissionsForRole(role: BusinessRole): BusinessPermissionData {
    if (role === 'OWNER') {
      return {
        canView: true,
        canCreate: true,
        canEdit: true,
        canDelete: true,
        canExport: true,
        canManageMembers: true,
        canCreateCustomer: true,
        canEditCustomer: true,
        canDeleteCustomer: true,
        canCreateTransaction: true,
        canEditTransaction: true,
        canDeleteTransaction: true,
      };
    }

    // STAFF (and any legacy non-owner role)
    return {
      canView: true,
      canCreate: true,
      canEdit: true,
      canDelete: false,
      canExport: true,
      canManageMembers: false,
      canCreateCustomer: true,
      canEditCustomer: true,
      canDeleteCustomer: false,
      canCreateTransaction: true,
      canEditTransaction: true,
      canDeleteTransaction: false,
    };
  }

  /**
   * Resolves effective permissions for a user on a business/folder,
   * checking folder_permissions if the user is a folder member.
   */
  async getEffectiveFolderPermissions(businessId: string, groupId: string | null): Promise<BusinessPermissionData | null> {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return null;

    const role = await this.getBusinessRole(businessId);
    if (role === 'OWNER') {
      return this.getPermissionsForRole('OWNER');
    }

    if (groupId && groupId !== 'uncategorized') {
      const fm = await database
        .select()
        .from(folderMembers)
        .where(
          and(
            eq(folderMembers.userId, userId),
            eq(folderMembers.groupId, groupId),
            sql`${folderMembers.deletedAt} IS NULL`
          )
        )
        .limit(1);

      if (fm.length > 0) {
        const fp = await database
          .select()
          .from(folderPermissions)
          .where(
            and(
              eq(folderPermissions.memberId, fm[0].id),
              sql`${folderPermissions.deletedAt} IS NULL`
            )
          )
          .limit(1);

        if (fp.length > 0) {
          const p = fp[0];
          return {
            canView: p.canView,
            canCreate: p.canCreateCustomer || p.canCreateTransaction,
            canEdit: p.canEditCustomer || p.canEditTransaction,
            canDelete: p.canDeleteCustomer || p.canDeleteTransaction,
            canExport: p.canExport,
            canManageMembers: p.canManageMembers,
            canCreateCustomer: p.canCreateCustomer,
            canEditCustomer: p.canEditCustomer,
            canDeleteCustomer: p.canDeleteCustomer,
            canCreateTransaction: p.canCreateTransaction,
            canEditTransaction: p.canEditTransaction,
            canDeleteTransaction: p.canDeleteTransaction,
          };
        }

        // Folder member without explicit permission row gets default STAFF permissions
        return this.getPermissionsForRole('STAFF');
      }
    }

    if (!role) return null;
    return this.getPermissionsForRole(role);
  }

  /**
   * Validates if the user can perform an action on a business/folder.
   */
  async assertFolderAccess(
    businessId: string,
    groupId: string | null,
    action: 'VIEW' | 'CREATE_CUSTOMER' | 'EDIT_CUSTOMER' | 'DELETE_CUSTOMER' | 'CREATE_TX' | 'EDIT_TX' | 'DELETE_TX' | 'MANAGE'
  ): Promise<void> {
    const permissions = await this.getEffectiveFolderPermissions(businessId, groupId);
    if (!permissions) {
      throw new Error('Unauthorized: You do not belong to this business or folder.');
    }

    if (action === 'VIEW' && !permissions.canView) throw new Error('Unauthorized: Cannot view folder data.');
    if (action === 'CREATE_CUSTOMER' && !(permissions.canCreateCustomer ?? permissions.canCreate)) throw new Error('Unauthorized: Staff cannot create customers without permission.');
    if (action === 'EDIT_CUSTOMER' && !(permissions.canEditCustomer ?? permissions.canEdit)) throw new Error('Unauthorized: Staff cannot edit customers without permission.');
    if (action === 'DELETE_CUSTOMER' && !(permissions.canDeleteCustomer ?? permissions.canDelete)) throw new Error('Unauthorized: Only the Owner can delete customers.');
    if (action === 'CREATE_TX' && !(permissions.canCreateTransaction ?? permissions.canCreate)) throw new Error('Unauthorized: Staff cannot create transactions without permission.');
    if (action === 'EDIT_TX' && !(permissions.canEditTransaction ?? permissions.canEdit)) throw new Error('Unauthorized: Staff cannot edit transactions without permission.');
    if (action === 'DELETE_TX' && !(permissions.canDeleteTransaction ?? permissions.canDelete)) throw new Error('Unauthorized: Only the Owner can delete transactions.');
    if (action === 'MANAGE' && !permissions.canManageMembers) throw new Error('Unauthorized: Only the Owner can manage members.');
  }

  async getAccessibleFolderIds(businessId: string): Promise<string[] | null> {
    const userId = useAuthStore.getState().user?.id;
    if (!userId) return [];

    const role = await this.getBusinessRole(businessId);
    if (role === 'OWNER') {
      // Owner has full access to all folders in their business
      return null;
    }

    // STAFF: strictly return ONLY folders they have an active FolderMember row for
    const rows = await database
      .select({ groupId: folderMembers.groupId })
      .from(folderMembers)
      .where(
        and(
          eq(folderMembers.userId, userId),
          sql`${folderMembers.deletedAt} IS NULL`
        )
      );

    return rows.map((r) => r.groupId);
  }
}

export const permissionService = new PermissionService();
