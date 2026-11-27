import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { prisma } from '../index';
import { asyncHandler } from '../middlewares/asyncHandler';
import {
  emitRealtimeEvent,
  emitSyncChanged,
  emitUserNotification,
  revokeUserFolderAccess,
} from '../realtime/socket';

const router = Router();

const VALID_ROLES = ['OWNER', 'MANAGER', 'STAFF', 'WORKER'] as const;
const APPROVABLE_ROLES = ['MANAGER', 'STAFF', 'WORKER'] as const;

const normalizeTokenVariants = (rawToken: string): string[] => {
  const clean = rawToken.trim().toUpperCase();
  const rawClean = clean.replace(/[^A-Z0-9]/g, '');
  const variants = [clean, rawClean];
  if (rawClean.length === 8) {
    variants.push(`${rawClean.slice(0, 4)}-${rawClean.slice(4)}`);
  }
  return variants;
};

// 0. Validate QR / Invite Token and identify business (NEVER grants access)
router.get('/validate', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const rawToken = typeof req.query.token === 'string' ? req.query.token : '';

  if (!rawToken.trim()) {
    return res.status(400).json({ success: false, message: 'Invite token is required' });
  }

  const tokenVariants = normalizeTokenVariants(rawToken);
  const invite = await prisma.folderInvite.findFirst({
    where: {
      token: { in: tokenVariants },
      status: 'ACTIVE',
      deletedAt: null,
    },
    include: {
      group: { include: { business: true } },
    },
  });

  if (!invite || invite.group.business.deletedAt) {
    return res.status(404).json({ success: false, message: 'Invalid or revoked invite code' });
  }

  if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
    await prisma.folderInvite.update({ where: { id: invite.id }, data: { status: 'EXPIRED' } });
    return res.status(400).json({ success: false, message: 'This invite code has expired' });
  }

  if (invite.maxUses > 0 && invite.usageCount >= invite.maxUses) {
    await prisma.folderInvite.update({ where: { id: invite.id }, data: { status: 'USED' } });
    return res.status(400).json({ success: false, message: 'This invite code has reached its usage limit' });
  }

  const [existingMember, ownerMember, existingPending] = await Promise.all([
    prisma.businessMember.findUnique({
      where: { userId_businessId: { userId, businessId: invite.group.businessId } },
    }),
    prisma.businessMember.findFirst({
      where: { businessId: invite.group.businessId, role: 'OWNER', deletedAt: null },
      include: { user: { select: { name: true } } },
    }),
    prisma.accessRequest.findFirst({
      where: {
        userId,
        businessId: invite.group.businessId,
        status: 'PENDING',
        expiresAt: { gt: new Date() },
      },
    }),
  ]);

  if (existingMember && !existingMember.deletedAt) {
    return res.status(200).json({
      success: true,
      data: {
        token: invite.token,
        businessId: invite.group.businessId,
        businessName: invite.group.business.name,
        ownerName: ownerMember?.user?.name || 'Business Owner',
        isAlreadyMember: true,
        role: existingMember.role,
        hasPendingRequest: false,
      },
    });
  }

  return res.status(200).json({
    success: true,
    data: {
      token: invite.token,
      businessId: invite.group.businessId,
      businessName: invite.group.business.name,
      ownerName: ownerMember?.user?.name || 'Business Owner',
      isAlreadyMember: false,
      hasPendingRequest: Boolean(existingPending),
    },
  });
}));

// 0b. Get current user's persisted PENDING access requests (survives restarts/logouts/devices)
router.get('/my-pending', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const pending = await prisma.accessRequest.findMany({
    where: {
      userId,
      status: 'PENDING',
      expiresAt: { gt: new Date() },
      business: { deletedAt: null },
    },
    include: {
      business: {
        select: {
          id: true,
          name: true,
          members: {
            where: { role: 'OWNER', deletedAt: null },
            include: { user: { select: { name: true } } },
            take: 1,
          },
        },
      },
    },
    orderBy: { createdAt: 'desc' },
  });

  res.status(200).json({
    success: true,
    data: pending.map((r) => ({
      id: r.id,
      token: r.token,
      businessId: r.businessId,
      businessName: r.business.name,
      ownerName: r.business.members[0]?.user?.name || 'Business Owner',
      status: r.status,
      createdAt: r.createdAt.getTime(),
    })),
  });
}));

// 1. Request access to business via QR / invite code — ALWAYS creates persisted PENDING request
router.post('/request-join', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const rawToken = req.body.token;

  if (!rawToken || typeof rawToken !== 'string') {
    return res.status(400).json({ success: false, message: 'Invite token is required' });
  }

  const tokenVariants = normalizeTokenVariants(rawToken);
  const invite = await prisma.folderInvite.findFirst({
    where: {
      token: { in: tokenVariants },
      status: 'ACTIVE',
      deletedAt: null,
    },
    include: {
      group: { include: { business: true } },
    },
  });

  if (!invite || invite.group.business.deletedAt) {
    return res.status(404).json({ success: false, message: 'Invalid or expired invite code' });
  }

  if (invite.expiresAt && invite.expiresAt.getTime() < Date.now()) {
    await prisma.folderInvite.update({ where: { id: invite.id }, data: { status: 'EXPIRED' } });
    return res.status(400).json({ success: false, message: 'This invite code has expired' });
  }

  if (invite.maxUses > 0 && invite.usageCount >= invite.maxUses) {
    await prisma.folderInvite.update({ where: { id: invite.id }, data: { status: 'USED' } });
    return res.status(400).json({ success: false, message: 'This invite code has reached its usage limit' });
  }

  const ownerMember = await prisma.businessMember.findFirst({
    where: {
      businessId: invite.group.businessId,
      role: 'OWNER',
      deletedAt: null,
    },
    include: { user: true },
  });

  const existingMember = await prisma.businessMember.findUnique({
    where: { userId_businessId: { userId, businessId: invite.group.businessId } },
  });
  if (existingMember && !existingMember.deletedAt) {
    return res.status(200).json({
      success: true,
      requireOtp: false,
      alreadyMember: true,
      data: {
        groupId: invite.groupId,
        groupName: invite.group.name,
        businessId: invite.group.businessId,
        businessName: invite.group.business.name,
        role: existingMember.role,
      },
    });
  }

  // Prevent duplicate PENDING requests for the same user and business
  const existingPending = await prisma.accessRequest.findFirst({
    where: {
      userId,
      businessId: invite.group.businessId,
      status: 'PENDING',
      expiresAt: { gt: new Date() },
    },
  });

  if (existingPending) {
    return res.status(200).json({
      success: true,
      requireOtp: true,
      status: 'PENDING',
      duplicate: true,
      message: "Your access request has been sent to the owner. You'll get access once the owner assigns your role and approves your request.",
      data: {
        id: existingPending.id,
        folderName: invite.group.name,
        businessId: invite.group.businessId,
        businessName: invite.group.business.name,
        ownerName: ownerMember?.user?.name || 'the business owner',
        token: invite.token,
        status: 'PENDING',
      },
    });
  }

  const requester = await prisma.user.findUnique({
    where: { id: userId },
    select: { name: true, email: true, avatarUrl: true },
  });
  const requesterName = requester?.name || requester?.email || 'A team member';
  const otp = crypto.randomInt(1000, 10000).toString();

  const createdRequest = await prisma.accessRequest.create({
    data: {
      userId,
      businessId: invite.group.businessId,
      groupId: invite.groupId,
      inviteId: invite.id,
      token: invite.token,
      otp,
      status: 'PENDING',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000), // 24 hours
    },
  });

  if (ownerMember) {
    await prisma.notification.create({
      data: {
        userId: ownerMember.userId,
        title: '🔐 New Access Request',
        body: `${requesterName} requested access to "${invite.group.business.name}". Review and assign a role to approve.`,
      },
    });
    emitUserNotification(ownerMember.userId);
    emitRealtimeEvent([`user:${ownerMember.userId}`], 'ACCESS_REQUEST_CREATED', {
      businessId: invite.group.businessId,
      entityId: createdRequest.id,
      data: {
        id: createdRequest.id,
        token: createdRequest.token,
        userId,
        requesterName,
        requesterAvatarUrl: requester?.avatarUrl || null,
        businessId: invite.group.businessId,
        businessName: invite.group.business.name,
        status: 'PENDING',
        createdAt: createdRequest.createdAt.getTime(),
      },
    });
  }

  res.status(200).json({
    success: true,
    requireOtp: true,
    status: 'PENDING',
    message: "Your access request has been sent to the owner. You'll get access once the owner assigns your role and approves your request.",
    data: {
      id: createdRequest.id,
      folderName: invite.group.name,
      businessId: invite.group.businessId,
      businessName: invite.group.business.name,
      ownerName: ownerMember?.user?.name || 'the business owner',
      token: invite.token,
      status: 'PENDING',
    },
  });
}));

// Helper to grant membership inside a DB transaction
async function grantBusinessMembershipTx(tx: any, userId: string, invite: any, assignedRole: string) {
  const businessId = invite.group.businessId;
  const groupId = invite.groupId;
  const upper = typeof assignedRole === 'string' ? assignedRole.toUpperCase() : '';
  if (!VALID_ROLES.includes(upper as any)) {
    throw Object.assign(new Error(`Invalid role "${assignedRole}". Allowed roles: ${VALID_ROLES.join(', ')}`), { statusCode: 400 });
  }
  const normalizedRole: any = upper;

  await tx.businessMember.upsert({
    where: { userId_businessId: { userId, businessId } },
    create: { userId, businessId, role: normalizedRole },
    update: { role: normalizedRole, deletedAt: null, version: { increment: 1 } },
  });

  const isOwnerOrManager = normalizedRole === 'OWNER' || normalizedRole === 'MANAGER';
  const folderMember = await tx.folderMember.upsert({
    where: { userId_groupId: { userId, groupId } },
    create: { userId, groupId, role: normalizedRole },
    update: { role: normalizedRole, deletedAt: null, version: { increment: 1 } },
  });

  await tx.folderPermission.upsert({
    where: { memberId: folderMember.id },
    create: {
      memberId: folderMember.id,
      canView: true,
      canCreateCustomer: true,
      canEditCustomer: true,
      canDeleteCustomer: isOwnerOrManager,
      canCreateTransaction: true,
      canEditTransaction: true,
      canDeleteTransaction: isOwnerOrManager,
      canExport: true,
      canManageMembers: normalizedRole === 'OWNER',
    },
    update: {
      canView: true,
      canCreateCustomer: true,
      canEditCustomer: true,
      canDeleteCustomer: isOwnerOrManager,
      canCreateTransaction: true,
      canEditTransaction: true,
      canDeleteTransaction: isOwnerOrManager,
      canExport: true,
      canManageMembers: normalizedRole === 'OWNER',
      deletedAt: null,
      version: { increment: 1 },
    },
  });

  const newUsage = invite.usageCount + 1;
  const newStatus = invite.maxUses > 0 && newUsage >= invite.maxUses ? 'USED' : 'ACTIVE';
  await tx.folderInvite.update({
    where: { id: invite.id },
    data: { usageCount: newUsage, status: newStatus },
  });

  try {
    await tx.syncWatermark.upsert({
      where: { businessId },
      create: { businessId, lastChangedAt: new Date(), version: 1 },
      update: { lastChangedAt: new Date(), version: { increment: 1 } },
    });
  } catch {}
}

// 4. Create business/folder invite on the server (ONLY OWNER allowed)
router.post('/create', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { groupId, token, maxUses = 5, businessId, folderName } = req.body;

  if (!groupId || !token) {
    return res.status(400).json({ success: false, message: 'groupId and token are required' });
  }

  let resolvedGroupId = groupId;
  let group = resolvedGroupId && resolvedGroupId !== 'business'
    ? await prisma.customerGroup.findUnique({
        where: { id: resolvedGroupId },
        include: { business: true },
      })
    : null;

  const effectiveBusinessId = group?.businessId || businessId;
  if (!effectiveBusinessId) {
    return res.status(400).json({ success: false, message: 'businessId is required' });
  }

  if (!group) {
    group = await prisma.customerGroup.findFirst({
      where: { businessId: effectiveBusinessId, deletedAt: null },
      include: { business: true },
      orderBy: { createdAt: 'asc' },
    });
    if (group) resolvedGroupId = group.id;
  }

  let business = await prisma.business.findUnique({ where: { id: effectiveBusinessId } });
  if (!business) {
    business = await prisma.business.create({
      data: {
        id: effectiveBusinessId,
        name: req.body.businessName || 'Business',
        currency: 'INR',
      },
    });
  }

  let membership = await prisma.businessMember.findUnique({
    where: { userId_businessId: { userId, businessId: effectiveBusinessId } },
  });

  if (!membership) {
    membership = await prisma.businessMember.create({
      data: { businessId: effectiveBusinessId, userId, role: 'OWNER' },
    });
  } else if (membership.role !== 'OWNER') {
    return res.status(403).json({ success: false, message: 'Permission denied: Only the business owner can share QR and invite codes' });
  }

  if (!group) {
    group = await prisma.customerGroup.create({
      data: {
        ...(resolvedGroupId && resolvedGroupId !== 'business' ? { id: resolvedGroupId } : {}),
        businessId: effectiveBusinessId,
        name: folderName || 'General',
      },
      include: { business: true },
    });
    resolvedGroupId = group.id;
  }

  const cleanToken = token.trim().toUpperCase();
  const invite = await prisma.folderInvite.upsert({
    where: { token: cleanToken },
    update: { status: 'ACTIVE', maxUses: Number(maxUses) || 5 },
    create: {
      groupId: resolvedGroupId,
      token: cleanToken,
      maxUses: Number(maxUses) || 5,
      status: 'ACTIVE',
      usageCount: 0,
    },
  });

  res.status(201).json({ success: true, data: invite });
}));

// 5. Pending access requests for the Owner (persisted in PostgreSQL)
router.get('/pending', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const rawToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  const tokenVariants = rawToken ? normalizeTokenVariants(rawToken) : [];

  const ownerBusinesses = await prisma.businessMember.findMany({
    where: { userId, role: 'OWNER', deletedAt: null },
    select: { businessId: true },
  });
  const ownedBusinessIds = ownerBusinesses.map((b) => b.businessId);
  if (ownedBusinessIds.length === 0) {
    return res.status(200).json({ success: true, data: [] });
  }

  const pendingRows = await prisma.accessRequest.findMany({
    where: {
      businessId: { in: ownedBusinessIds },
      status: 'PENDING',
      expiresAt: { gt: new Date() },
      ...(tokenVariants.length > 0 ? { token: { in: tokenVariants } } : {}),
    },
    include: {
      user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      business: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'desc' },
  });

  res.status(200).json({
    success: true,
    data: pendingRows.map((r) => ({
      id: r.id,
      token: r.token,
      otp: r.otp,
      userId: r.userId,
      requesterName: r.user.name || r.user.email || 'Team Member',
      requesterAvatarUrl: r.user.avatarUrl || null,
      folderName: r.business.name,
      businessName: r.business.name,
      businessId: r.businessId,
      groupId: r.groupId,
      status: r.status,
      expiresAt: r.expiresAt.getTime(),
      createdAt: r.createdAt.getTime(),
    })),
  });
}));

// 6. Owner approves & assigns role inside a DB transaction
router.post('/approve', asyncHandler(async (req: Request, res: Response) => {
  const ownerUserId = req.user!.id;
  const { token: rawToken, requesterUserId, role: requestedRole } = req.body;
  const upperRole = typeof requestedRole === 'string' ? requestedRole.toUpperCase() : '';
  if (!APPROVABLE_ROLES.includes(upperRole as any)) {
    return res.status(400).json({
      success: false,
      message: `Valid role is required (${APPROVABLE_ROLES.join(', ')})`,
    });
  }
  const assignedRole = upperRole;

  if (!rawToken) {
    return res.status(400).json({ success: false, message: 'Invite token is required' });
  }

  const tokenVariants = normalizeTokenVariants(rawToken);
  const invite = await prisma.folderInvite.findFirst({
    where: { token: { in: tokenVariants }, status: 'ACTIVE', deletedAt: null },
    include: { group: { include: { business: true } } },
  });

  if (!invite) {
    return res.status(404).json({ success: false, message: 'Invalid or expired invite code' });
  }

  const ownerMember = await prisma.businessMember.findFirst({
    where: { businessId: invite.group.businessId, userId: ownerUserId, role: 'OWNER', deletedAt: null },
  });
  if (!ownerMember) {
    return res.status(403).json({ success: false, message: 'Only the business owner can approve join requests' });
  }

  const pendingReq = await prisma.accessRequest.findFirst({
    where: {
      businessId: invite.group.businessId,
      token: { in: tokenVariants },
      status: 'PENDING',
      ...(requesterUserId ? { userId: requesterUserId } : {}),
    },
    orderBy: { createdAt: 'desc' },
  });

  const effectiveRequesterId = requesterUserId || pendingReq?.userId;
  if (!effectiveRequesterId) {
    return res.status(400).json({ success: false, message: 'No pending join request found' });
  }
  if (effectiveRequesterId === ownerUserId) {
    return res.status(403).json({ success: false, message: 'Requester cannot approve their own request' });
  }

  await prisma.$transaction(async (tx) => {
    await grantBusinessMembershipTx(tx, effectiveRequesterId, invite, assignedRole);
    if (pendingReq) {
      await tx.accessRequest.update({
        where: { id: pendingReq.id },
        data: {
          status: 'APPROVED',
          assignedRole: assignedRole as any,
          reviewedBy: ownerUserId,
          reviewedAt: new Date(),
        },
      });
    }
  });

  const requester = await prisma.user.findUnique({
    where: { id: effectiveRequesterId },
    select: { name: true, email: true },
  });
  const requesterName = requester?.name || requester?.email || 'A team member';

  await prisma.notification.create({
    data: {
      userId: effectiveRequesterId,
      title: '🎉 Business Access Granted!',
      body: `You joined "${invite.group.business.name}" as ${assignedRole}.`,
    },
  });

  emitSyncChanged([invite.group.businessId], ['business_members', 'businesses', 'folder_members', 'folder_permissions'], ownerUserId, [invite.groupId]);
  emitUserNotification(effectiveRequesterId);
  emitRealtimeEvent([`user:${effectiveRequesterId}`], 'ACCESS_REQUEST_APPROVED', {
    businessId: invite.group.businessId,
    entityId: pendingReq?.id || invite.group.businessId,
    data: {
      groupId: invite.groupId,
      groupName: invite.group.name,
      businessId: invite.group.businessId,
      businessName: invite.group.business.name,
      role: assignedRole,
    },
  });

  res.status(200).json({
    success: true,
    message: `Access approved for ${requesterName} as ${assignedRole}`,
    data: {
      groupId: invite.groupId,
      groupName: invite.group.name,
      businessId: invite.group.businessId,
      businessName: invite.group.business.name,
      role: assignedRole,
    },
  });
}));

// 6b. Owner rejects a pending access request (NEVER creates membership)
router.post('/reject', asyncHandler(async (req: Request, res: Response) => {
  const ownerUserId = req.user!.id;
  const { token: rawToken, requesterUserId } = req.body;

  if (!rawToken) {
    return res.status(400).json({ success: false, message: 'Invite token is required' });
  }

  const tokenVariants = normalizeTokenVariants(rawToken);
  const invite = await prisma.folderInvite.findFirst({
    where: { token: { in: tokenVariants }, deletedAt: null },
    include: { group: { include: { business: true } } },
  });

  if (!invite) {
    return res.status(404).json({ success: false, message: 'Invite not found' });
  }

  const ownerMember = await prisma.businessMember.findFirst({
    where: { businessId: invite.group.businessId, userId: ownerUserId, role: 'OWNER', deletedAt: null },
  });
  if (!ownerMember) {
    return res.status(403).json({ success: false, message: 'Only the business owner can reject access requests' });
  }

  const pendingReq = await prisma.accessRequest.findFirst({
    where: {
      businessId: invite.group.businessId,
      token: { in: tokenVariants },
      status: 'PENDING',
      ...(requesterUserId ? { userId: requesterUserId } : {}),
    },
    orderBy: { createdAt: 'desc' },
  });

  const effectiveRequesterId = requesterUserId || pendingReq?.userId;
  if (!effectiveRequesterId) {
    return res.status(400).json({ success: false, message: 'No pending access request found' });
  }

  if (pendingReq) {
    await prisma.accessRequest.update({
      where: { id: pendingReq.id },
      data: { status: 'REJECTED', reviewedBy: ownerUserId, reviewedAt: new Date() },
    });
  }

  await prisma.notification.create({
    data: {
      userId: effectiveRequesterId,
      title: 'Access Request Rejected',
      body: `Your access request for "${invite.group.business.name}" was declined by the owner.`,
    },
  });
  emitUserNotification(effectiveRequesterId);
  emitRealtimeEvent([`user:${effectiveRequesterId}`], 'ACCESS_REQUEST_REJECTED', {
    businessId: invite.group.businessId,
    entityId: pendingReq?.id || invite.group.businessId,
    data: {
      businessId: invite.group.businessId,
      businessName: invite.group.business.name,
    },
  });

  res.status(200).json({ success: true, message: 'Access request rejected' });
}));

// 7. Requester check-status (persisted in PostgreSQL)
router.get('/check-status', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const rawToken = typeof req.query.token === 'string' ? req.query.token : undefined;
  if (!rawToken) {
    return res.status(400).json({ success: false, message: 'Invite token is required' });
  }

  const tokenVariants = normalizeTokenVariants(rawToken);
  const latestReq = await prisma.accessRequest.findFirst({
    where: { userId, token: { in: tokenVariants } },
    include: { business: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'desc' },
  });

  if (latestReq?.status === 'REJECTED') {
    return res.status(200).json({
      success: true,
      approved: false,
      rejected: true,
      status: 'REJECTED',
    });
  }

  const invite = await prisma.folderInvite.findFirst({
    where: { token: { in: tokenVariants }, deletedAt: null },
    include: { group: { include: { business: true } } },
  });

  if (invite && latestReq?.status !== 'PENDING') {
    const bizMember = await prisma.businessMember.findUnique({
      where: { userId_businessId: { userId, businessId: invite.group.businessId } },
    });

    if (bizMember && !bizMember.deletedAt) {
      return res.status(200).json({
        success: true,
        approved: true,
        data: {
          groupId: invite.groupId,
          groupName: invite.group.name,
          businessId: invite.group.businessId,
          businessName: invite.group.business.name,
          role: bizMember.role,
        },
      });
    }
  }

  res.status(200).json({
    success: true,
    approved: false,
    status: latestReq?.status || 'PENDING',
  });
}));

// 8. List folder members
router.get('/members/:groupId', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const groupId = req.params.groupId as string;

  const group = await prisma.customerGroup.findUnique({
    where: { id: groupId },
    select: { id: true, businessId: true },
  });
  if (!group) {
    return res.status(404).json({ success: false, message: 'Folder not found' });
  }

  const [bizMember, folderMember] = await Promise.all([
    prisma.businessMember.findFirst({ where: { userId, businessId: group.businessId, deletedAt: null } }),
    prisma.folderMember.findFirst({ where: { userId, groupId, deletedAt: null } }),
  ]);
  if (!bizMember && !folderMember) {
    return res.status(403).json({ success: false, message: 'Access denied to this folder' });
  }

  const members = await prisma.folderMember.findMany({
    where: { groupId, deletedAt: null },
    include: { user: { select: { id: true, name: true, email: true, phone: true } } },
    orderBy: { createdAt: 'asc' },
  });

  res.status(200).json({ success: true, data: members });
}));

// 9. Revoke folder member access
router.delete('/members/:groupId/:memberId', asyncHandler(async (req: Request, res: Response) => {
  const ownerUserId = req.user!.id;
  const groupId = req.params.groupId as string;
  const memberId = req.params.memberId as string;

  const group = await prisma.customerGroup.findUnique({
    where: { id: groupId },
    select: { id: true, businessId: true },
  });
  if (!group) {
    return res.status(404).json({ success: false, message: 'Folder not found' });
  }

  const ownerCheck = await prisma.businessMember.findFirst({
    where: { userId: ownerUserId, businessId: group.businessId, role: 'OWNER', deletedAt: null },
  });
  if (!ownerCheck) {
    return res.status(403).json({ success: false, message: 'Only the business owner can revoke folder access' });
  }

  const targetMember = await prisma.folderMember.findUnique({ where: { id: memberId } });
  if (!targetMember || targetMember.groupId !== groupId) {
    return res.status(404).json({ success: false, message: 'Folder member not found' });
  }

  const now = new Date();
  await prisma.folderMember.update({
    where: { id: memberId },
    data: { deletedAt: now, updatedAt: now, version: { increment: 1 } },
  });

  try {
    await (prisma as any).syncWatermark.upsert({
      where: { businessId: group.businessId },
      create: { businessId: group.businessId, lastChangedAt: now, version: 1 },
      update: { lastChangedAt: now, version: { increment: 1 } },
    });
  } catch {}

  await revokeUserFolderAccess(targetMember.userId, groupId, group.businessId);
  emitSyncChanged([group.businessId], ['folder_members'], ownerUserId, [groupId]);

  res.status(200).json({ success: true, message: 'Folder access revoked' });
}));

export default router;
