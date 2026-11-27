import { prisma } from '../index';

export type FolderAction =
  | 'VIEW'
  | 'CREATE_CUSTOMER'
  | 'EDIT_CUSTOMER'
  | 'DELETE_CUSTOMER'
  | 'CREATE_TX'
  | 'EDIT_TX'
  | 'DELETE_TX'
  | 'EXPORT'
  | 'MANAGE';

export interface UserAccessScope {
  ownerBusinessIds: Set<string>;
  businessRoles: Map<string, string>;
  allowedFolderIds: Set<string>;
  folderBusinessIds: Set<string>;
  permissionsByGroup: Map<string, {
    canView: boolean;
    canCreateCustomer: boolean;
    canEditCustomer: boolean;
    canDeleteCustomer: boolean;
    canCreateTransaction: boolean;
    canEditTransaction: boolean;
    canDeleteTransaction: boolean;
    canExport: boolean;
    canManageMembers: boolean;
  }>;
}

function forbidden(message = 'Access denied: You do not have permission for this folder'): Error {
  return Object.assign(new Error(message), { statusCode: 403 });
}

export class AuthorizationService {
  async getUserAccessScope(userId: string): Promise<UserAccessScope> {
    const [allBizMemberships, folderMemberships] = await Promise.all([
      prisma.businessMember.findMany({
        where: { userId, deletedAt: null },
        select: { businessId: true, role: true },
      }),
      prisma.folderMember.findMany({
        where: { userId, deletedAt: null },
        include: {
          group: { select: { id: true, businessId: true, deletedAt: true } },
          permissions: true,
        },
      }),
    ]);

    const ownerBusinessIds = new Set(
      allBizMemberships.filter((m) => m.role === 'OWNER').map((m) => m.businessId)
    );
    const businessRoles = new Map<string, string>(
      allBizMemberships.map((m) => [m.businessId, m.role])
    );
    const allowedFolderIds = new Set<string>();
    const folderBusinessIds = new Set<string>();
    const permissionsByGroup = new Map<string, any>();

    for (const fm of folderMemberships) {
      if (!fm.group || fm.group.deletedAt) continue;
      allowedFolderIds.add(fm.groupId);
      folderBusinessIds.add(fm.group.businessId);
      permissionsByGroup.set(
        fm.groupId,
        fm.permissions ?? {
          canView: true,
          canCreateCustomer: true,
          canEditCustomer: true,
          canDeleteCustomer: false,
          canCreateTransaction: true,
          canEditTransaction: true,
          canDeleteTransaction: false,
          canExport: true,
          canManageMembers: false,
        }
      );
    }

    return {
      ownerBusinessIds,
      businessRoles,
      allowedFolderIds,
      folderBusinessIds,
      permissionsByGroup,
    };
  }

  async assertBusinessOwner(userId: string, businessId: string): Promise<void> {
    const member = await prisma.businessMember.findFirst({
      where: { userId, businessId, role: 'OWNER', deletedAt: null },
      select: { id: true },
    });
    if (!member) {
      throw forbidden('Only the business owner can perform this action');
    }
  }

  hasFolderPermission(
    perms: UserAccessScope['permissionsByGroup'] extends Map<string, infer P> ? P : never,
    action: FolderAction
  ): boolean {
    switch (action) {
      case 'VIEW':
        return perms.canView;
      case 'CREATE_CUSTOMER':
        return perms.canCreateCustomer;
      case 'EDIT_CUSTOMER':
        return perms.canEditCustomer;
      case 'DELETE_CUSTOMER':
        return perms.canDeleteCustomer;
      case 'CREATE_TX':
        return perms.canCreateTransaction;
      case 'EDIT_TX':
        return perms.canEditTransaction;
      case 'DELETE_TX':
        return perms.canDeleteTransaction;
      case 'EXPORT':
        return perms.canExport;
      case 'MANAGE':
        return perms.canManageMembers;
      default:
        return false;
    }
  }

  async assertFolderAccess(userId: string, groupId: string, action: FolderAction): Promise<void> {
    const group = await prisma.customerGroup.findUnique({
      where: { id: groupId },
      select: { id: true, businessId: true, deletedAt: true },
    });
    if (!group || group.deletedAt) {
      throw Object.assign(new Error('Folder not found'), { statusCode: 404 });
    }

    const scope = await this.getUserAccessScope(userId);
    if (scope.ownerBusinessIds.has(group.businessId)) {
      return;
    }

    if (!scope.allowedFolderIds.has(groupId)) {
      throw forbidden('Access denied: You do not have access to this folder');
    }

    const perms = scope.permissionsByGroup.get(groupId);
    if (!perms || !this.hasFolderPermission(perms, action)) {
      throw forbidden(`Access denied: Missing ${action} permission on this folder`);
    }
  }

  async assertCustomerAccess(userId: string, customerId: string, action: FolderAction): Promise<{ businessId: string; groupId: string | null }> {
    const customer = await prisma.customer.findUnique({
      where: { id: customerId },
      select: { id: true, businessId: true, groupId: true, deletedAt: true },
    });
    if (!customer || customer.deletedAt) {
      throw Object.assign(new Error('Customer not found'), { statusCode: 404 });
    }

    const scope = await this.getUserAccessScope(userId);
    if (scope.ownerBusinessIds.has(customer.businessId)) {
      return { businessId: customer.businessId, groupId: customer.groupId };
    }

    if (!customer.groupId || !scope.allowedFolderIds.has(customer.groupId)) {
      throw forbidden('Access denied: You do not have access to this customer folder');
    }

    const perms = scope.permissionsByGroup.get(customer.groupId);
    if (!perms || !this.hasFolderPermission(perms, action)) {
      throw forbidden(`Access denied: Missing ${action} permission`);
    }

    return { businessId: customer.businessId, groupId: customer.groupId };
  }

  async assertLedgerAccess(userId: string, ledgerId: string, action: FolderAction): Promise<{ businessId: string; groupId: string | null }> {
    const ledger = await prisma.ledger.findUnique({
      where: { id: ledgerId },
      include: { customer: { select: { groupId: true } } },
    });
    if (!ledger || ledger.deletedAt) {
      throw Object.assign(new Error('Ledger not found'), { statusCode: 404 });
    }

    const scope = await this.getUserAccessScope(userId);
    if (scope.ownerBusinessIds.has(ledger.businessId)) {
      return { businessId: ledger.businessId, groupId: ledger.customer?.groupId ?? null };
    }

    const groupId = ledger.customer?.groupId;
    if (!groupId || !scope.allowedFolderIds.has(groupId)) {
      throw forbidden('Access denied: You do not have access to this ledger folder');
    }

    const perms = scope.permissionsByGroup.get(groupId);
    if (!perms || !this.hasFolderPermission(perms, action)) {
      throw forbidden(`Access denied: Missing ${action} permission`);
    }

    return { businessId: ledger.businessId, groupId };
  }

  async assertTransactionAccess(userId: string, transactionId: string, action: FolderAction): Promise<{ businessId: string; groupId: string | null }> {
    const tx = await prisma.transaction.findUnique({
      where: { id: transactionId },
      select: { id: true, ledgerId: true, deletedAt: true },
    });
    if (!tx || tx.deletedAt) {
      throw Object.assign(new Error('Transaction not found'), { statusCode: 404 });
    }
    return this.assertLedgerAccess(userId, tx.ledgerId, action);
  }
}

export const authorizationService = new AuthorizationService();

