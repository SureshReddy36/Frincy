import { Request, Response } from 'express';
import { CustomerService } from '../services/customer.service';
import { asyncHandler } from '../middlewares/asyncHandler';
import { authorizationService } from '../services/authorization.service';

const customerService = new CustomerService();

export const createCustomer = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { businessId, groupId } = req.body;
  if (groupId) {
    await authorizationService.assertFolderAccess(userId, String(groupId), 'CREATE_CUSTOMER');
  } else {
    await authorizationService.assertBusinessOwner(userId, String(businessId));
  }
  const customer = await customerService.createCustomer(req.body);
  res.status(201).json({ success: true, data: customer });
});

export const getCustomers = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { businessId, lastSyncAt, groupId } = req.query;
  const bId = String(businessId);

  const scope = await authorizationService.getUserAccessScope(userId);
  const isOwner = scope.ownerBusinessIds.has(bId);

  if (!isOwner) {
    if (groupId && !scope.allowedFolderIds.has(String(groupId))) {
      return res.status(403).json({ success: false, message: 'Access denied to this folder' });
    }
    if (!scope.folderBusinessIds.has(bId)) {
      return res.status(403).json({ success: false, message: 'Access denied to this business' });
    }
  }

  let customers = await customerService.getCustomers(
    bId,
    lastSyncAt ? String(lastSyncAt) : undefined
  );

  if (!isOwner) {
    customers = customers.filter((c) => c.groupId && scope.allowedFolderIds.has(c.groupId));
  }
  if (groupId) {
    customers = customers.filter((c) => c.groupId === String(groupId));
  }

  res.status(200).json({ success: true, data: customers });
});

export const getCustomerById = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { businessId } = await authorizationService.assertCustomerAccess(userId, String(id), 'VIEW');
  const customer = await customerService.getCustomer(String(id), businessId);
  res.status(200).json({ success: true, data: customer });
});

export const updateCustomer = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { businessId: _ignoredBiz, ...updateData } = req.body;
  const { businessId } = await authorizationService.assertCustomerAccess(userId, String(id), 'EDIT_CUSTOMER');
  if (updateData.groupId) {
    await authorizationService.assertFolderAccess(userId, String(updateData.groupId), 'EDIT_CUSTOMER');
  }
  const customer = await customerService.updateCustomer(String(id), businessId, updateData);
  res.status(200).json({ success: true, data: customer });
});

export const deleteCustomer = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { businessId } = await authorizationService.assertCustomerAccess(userId, String(id), 'DELETE_CUSTOMER');
  await customerService.deleteCustomer(String(id), businessId);
  res.status(200).json({ success: true, message: 'Customer deleted successfully' });
});
