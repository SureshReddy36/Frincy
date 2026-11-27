import { Request, Response } from 'express';
import { BusinessService } from '../services/business.service';
import { asyncHandler } from '../middlewares/asyncHandler';
import { emitBusinessDeleted, emitRealtimeEvent, emitSyncChanged } from '../realtime/socket';
import { authorizationService } from '../services/authorization.service';
import { prisma } from '../index';

const businessService = new BusinessService();

export const createBusiness = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const business = await businessService.createBusiness(userId, req.body);
  emitRealtimeEvent([`user:${userId}`], 'BUSINESS_CREATED', {
    businessId: business.id,
    entityId: business.id,
    data: { id: business.id, name: business.name, currency: business.currency },
  });
  emitSyncChanged([business.id], ['businesses', 'business_members'], userId);
  res.status(201).json({ success: true, data: business });
});

export const getBusinesses = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { lastSyncAt } = req.query;
  const businesses = await businessService.getBusinessesForUser(
    userId,
    lastSyncAt ? String(lastSyncAt) : undefined
  );
  res.status(200).json({ success: true, data: businesses });
});

export const getBusinessById = asyncHandler(async (req: Request, res: Response) => {
  const { id } = req.params;
  const business = await businessService.getBusiness(String(id));
  res.status(200).json({ success: true, data: business });
});

export const updateBusiness = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  await authorizationService.assertBusinessOwner(userId, String(id));
  const business = await businessService.updateBusiness(String(id), req.body);
  emitRealtimeEvent([`business:${id}`], 'BUSINESS_UPDATED', {
    businessId: String(id),
    entityId: String(id),
    data: { id: business?.id, name: business?.name, currency: business?.currency },
  });
  emitSyncChanged([String(id)], ['businesses'], userId);
  res.status(200).json({ success: true, data: business });
});

export const deleteBusiness = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  await authorizationService.assertBusinessOwner(userId, String(id));
  await businessService.deleteBusiness(String(id));
  try {
    await (prisma as any).syncWatermark.upsert({
      where: { businessId: String(id) },
      create: { businessId: String(id), lastChangedAt: new Date(), version: 1 },
      update: { lastChangedAt: new Date(), version: { increment: 1 } },
    });
  } catch {}
  await emitBusinessDeleted(String(id), userId);
  res.status(200).json({ success: true, message: 'Business deleted successfully' });
});
