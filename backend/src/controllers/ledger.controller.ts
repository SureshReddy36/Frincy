import { Request, Response } from 'express';
import { LedgerService } from '../services/ledger.service';
import { asyncHandler } from '../middlewares/asyncHandler';
import { authorizationService } from '../services/authorization.service';
import { prisma } from '../index';

const ledgerService = new LedgerService();

export const createLedger = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { businessId, customerId } = req.body;
  if (customerId) {
    await authorizationService.assertCustomerAccess(userId, String(customerId), 'CREATE_CUSTOMER');
  } else {
    await authorizationService.assertBusinessOwner(userId, String(businessId));
  }
  const ledger = await ledgerService.createLedger(req.body);
  res.status(201).json({ success: true, data: ledger });
});

export const getLedgers = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { businessId, lastSyncAt } = req.query;
  const bId = String(businessId);

  const scope = await authorizationService.getUserAccessScope(userId);
  const isOwner = scope.ownerBusinessIds.has(bId);

  if (!isOwner && !scope.folderBusinessIds.has(bId)) {
    return res.status(403).json({ success: false, message: 'Access denied to this business' });
  }

  let ledgers = await ledgerService.getLedgers(
    bId,
    lastSyncAt ? String(lastSyncAt) : undefined
  );

  if (!isOwner) {
    const allowedCusts = await prisma.customer.findMany({
      where: { businessId: bId, groupId: { in: Array.from(scope.allowedFolderIds) } },
      select: { id: true },
    });
    const allowedCustSet = new Set(allowedCusts.map((c) => c.id));
    ledgers = ledgers.filter((l) => l.customerId && allowedCustSet.has(l.customerId));
  }

  res.status(200).json({ success: true, data: ledgers });
});

export const getLedgerById = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { businessId } = await authorizationService.assertLedgerAccess(userId, String(id), 'VIEW');
  const ledger = await ledgerService.getLedger(String(id), businessId);
  res.status(200).json({ success: true, data: ledger });
});

export const updateLedger = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { businessId: _ignoredBiz, ...updateData } = req.body;
  const { businessId } = await authorizationService.assertLedgerAccess(userId, String(id), 'EDIT_CUSTOMER');
  const ledger = await ledgerService.updateLedger(String(id), businessId, updateData);
  res.status(200).json({ success: true, data: ledger });
});

export const deleteLedger = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { businessId } = await authorizationService.assertLedgerAccess(userId, String(id), 'DELETE_CUSTOMER');
  await ledgerService.deleteLedger(String(id), businessId);
  res.status(200).json({ success: true, message: 'Ledger deleted successfully' });
});
