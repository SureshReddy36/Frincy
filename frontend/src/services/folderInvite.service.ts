import { folderInviteRepository } from '../repository/folderInvite.repository';
import { folderMemberRepository } from '../repository/folderMember.repository';
import { permissionService } from './permission.service';
import { database } from '../database';
import { businesses, businessMembers, customerGroups, folderMembers } from '../database/schema';
import { apiClient } from '../api/client';
import { useBusinessStore } from '../store/businessStore';
import { SyncService } from '../sync/sync.service';
import * as Crypto from 'expo-crypto';
import { eq } from 'drizzle-orm';

class FolderInviteService {
  async getInvites(businessId: string, groupId: string) {
    await permissionService.assertFolderAccess(businessId, groupId, 'VIEW');
    return folderInviteRepository.getInvitesByFolder(groupId);
  }

  async generateInvite(
    businessId: string,
    groupId: string,
    maxUses: number = 5,
    options?: { instantApproval?: boolean; presetRole?: string }
  ) {
    if (groupId !== 'business') {
      await permissionService.assertFolderAccess(businessId, groupId, 'MANAGE');
    } else {
      const isOwner = await permissionService.isBusinessOwner(businessId);
      if (!isOwner) throw new Error('Only the business owner can share this business.');
    }
    
    // Generate a secure 8-character token like ABCD-1234
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let token = '';
    for (let i = 0; i < 8; i++) {
      if (i === 4) token += '-';
      token += chars.charAt(Math.floor(Math.random() * chars.length));
    }

    let resolvedGroupId = groupId;
    if (groupId === 'business') {
      const existingGroups = await database
        .select()
        .from(customerGroups)
        .where(eq(customerGroups.businessId, businessId))
        .limit(1);
      if (existingGroups.length > 0) {
        resolvedGroupId = existingGroups[0].id;
      } else {
        const newGroupId = Crypto.randomUUID();
        const now = Date.now();
        await database.insert(customerGroups).values({
          id: newGroupId,
          businessId,
          name: 'General',
          createdAt: now,
          updatedAt: now,
          version: 1,
          syncStatus: 1,
        });
        resolvedGroupId = newGroupId;
      }
    }

    const invite = await folderInviteRepository.create({
      groupId: resolvedGroupId,
      token,
      maxUses,
      status: 'ACTIVE',
      usageCount: 0
    });

    let folderName = 'Shared Folder';
    let businessName = 'Business';
    try {
      const g = await database.select().from(customerGroups).where(eq(customerGroups.id, groupId)).limit(1);
      if (g.length > 0 && g[0].name) folderName = g[0].name;
      const b = await database.select().from(businesses).where(eq(businesses.id, businessId)).limit(1);
      if (b.length > 0 && b[0].name) businessName = b[0].name;
    } catch {}

    // Register on backend server immediately so other devices can join right away
    try {
      await apiClient.post('/invites/create', { 
        groupId: resolvedGroupId, 
        businessId, 
        token, 
        maxUses,
        folderName,
        businessName,
        instantApproval: Boolean(options?.instantApproval),
        presetRole: options?.presetRole,
      });
    } catch (e: any) {
      console.warn('[generateInvite] Server register warning:', e?.response?.data || e.message);
    }

    return invite;
  }

  async disableInvite(businessId: string, groupId: string, inviteId: string) {
    await permissionService.assertFolderAccess(businessId, groupId, 'MANAGE');
    return folderInviteRepository.update(inviteId, { status: 'EXPIRED' });
  }

  async validateToken(token: string): Promise<{
    token: string;
    businessId: string;
    businessName: string;
    ownerName: string;
    isAlreadyMember: boolean;
    role?: string;
    hasPendingRequest: boolean;
  }> {
    const cleanToken = token.trim().toUpperCase();
    try {
      const response = await apiClient.get('/invites/validate', {
        params: { token: cleanToken },
      });
      if (response.data?.success && response.data?.data) {
        return response.data.data;
      }
      throw new Error(response.data?.message || 'Invalid invite code.');
    } catch (apiError: any) {
      const serverMessage = apiError.response?.data?.message;
      throw new Error(serverMessage || apiError.message || 'Unable to validate invite code.');
    }
  }

  async requestJoin(token: string, userId: string): Promise<{
    requireOtp: boolean;
    folderName?: string;
    businessName?: string;
    ownerName?: string;
    token: string;
    groupId?: string;
    role?: string;
  }> {
    const cleanToken = token.trim().toUpperCase();

    try {
      const response = await apiClient.post('/invites/request-join', { token: cleanToken });
      if (response.data?.success) {
        if (!response.data.requireOtp && response.data.data) {
          await this.populateLocalMembership(response.data.data, userId);
          return {
            requireOtp: false,
            token: cleanToken,
            groupId: response.data.data.groupId,
            role: response.data.data.role,
          };
        }
        return {
          requireOtp: true,
          folderName: response.data.data?.folderName,
          businessName: response.data.data?.businessName,
          ownerName: response.data.data?.ownerName,
          token: cleanToken,
        };
      }
      throw new Error(response.data?.message || 'Unable to join with this invite code.');
    } catch (apiError: any) {
      const serverMessage = apiError.response?.data?.message;
      throw new Error(serverMessage || apiError.message || 'Unable to connect to server for invite approval.');
    }
  }

  async verifyOtp(token: string, otp: string, userId: string): Promise<string> {
    const cleanToken = token.trim().toUpperCase();

    try {
      const response = await apiClient.post('/invites/verify-otp', { token: cleanToken, otp });
      if (response.data?.success && response.data?.data) {
        await this.populateLocalMembership(response.data.data, userId);
        return response.data.data.groupId;
      }
      throw new Error(response.data?.message || 'Verification failed');
    } catch (apiError: any) {
      const serverMessage = apiError.response?.data?.message;
      throw new Error(serverMessage || apiError.message || 'OTP verification failed');
    }
  }

  private async populateLocalMembership(data: any, userId: string) {
    const { groupId, businessId, businessName, groupName, role } = data;
    const now = Date.now();
    const assignedRole = role || 'STAFF';

    await database.insert(businesses).values({
      id: businessId,
      name: businessName || 'Shared Business',
      currency: 'INR',
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 1,
    }).onConflictDoNothing();

    await database.insert(businessMembers).values({
      id: Crypto.randomUUID(),
      businessId,
      userId,
      role: assignedRole,
      createdAt: now,
      updatedAt: now,
      version: 1,
      syncStatus: 1,
    }).onConflictDoNothing();

    if (groupId) {
      await database.insert(customerGroups).values({
        id: groupId,
        businessId,
        name: groupName || 'General',
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 1,
      }).onConflictDoNothing();

      await database.insert(folderMembers).values({
        id: Crypto.randomUUID(),
        groupId,
        userId,
        role: assignedRole,
        createdAt: now,
        updatedAt: now,
        version: 1,
        syncStatus: 1,
      }).onConflictDoNothing();
    }

    await useBusinessStore.getState().loadBusinesses(userId);
    await useBusinessStore.getState().setActiveBusiness(businessId);
    SyncService.runSync({ forceFullSync: true }).catch(console.error);
  }

  async acceptInvite(token: string, userId: string): Promise<string> {
    const result = await this.requestJoin(token, userId);
    if (!result.requireOtp && result.groupId) {
      return result.groupId;
    }
    throw new Error('Owner approval required. Please complete OTP verification.');
  }

  async getMyPendingRequests(): Promise<Array<{
    id: string;
    token: string;
    businessId: string;
    businessName: string;
    ownerName: string;
    status: string;
    createdAt: number;
  }>> {
    try {
      const response = await apiClient.get('/invites/my-pending');
      return response.data?.data || [];
    } catch {
      return [];
    }
  }

  async getPendingRequests(token?: string): Promise<Array<{
    token: string;
    otp: string;
    userId: string;
    requesterName: string;
    folderName: string;
    businessName: string;
    groupId: string;
    status: string;
    expiresAt: number;
    createdAt: number;
  }>> {
    try {
      const response = await apiClient.get('/invites/pending', {
        params: token ? { token } : undefined,
      });
      return response.data?.data || [];
    } catch {
      return [];
    }
  }

  async approvePendingRequest(token: string, requesterUserId?: string, role: string = 'STAFF'): Promise<any> {
    const cleanToken = token.trim().toUpperCase();
    try {
      const response = await apiClient.post('/invites/approve', {
        token: cleanToken,
        requesterUserId,
        role,
      });
      return response.data;
    } catch (apiError: any) {
      const serverMessage = apiError.response?.data?.message;
      throw new Error(serverMessage || apiError.message || 'Approval failed');
    }
  }

  async rejectPendingRequest(token: string, requesterUserId?: string): Promise<any> {
    const cleanToken = token.trim().toUpperCase();
    try {
      const response = await apiClient.post('/invites/reject', {
        token: cleanToken,
        requesterUserId,
      });
      return response.data;
    } catch (apiError: any) {
      const serverMessage = apiError.response?.data?.message;
      throw new Error(serverMessage || apiError.message || 'Rejection failed');
    }
  }

  async checkJoinStatus(token: string, userId: string): Promise<{ approved: boolean; data?: any }> {
    const cleanToken = token.trim().toUpperCase();
    try {
      const response = await apiClient.get('/invites/check-status', {
        params: { token: cleanToken },
      });
      if (response.data?.approved && response.data?.data) {
        await this.populateLocalMembership(response.data.data, userId);
        return { approved: true, data: response.data.data };
      }
      return { approved: false };
    } catch {
      return { approved: false };
    }
  }
}

export const folderInviteService = new FolderInviteService();
