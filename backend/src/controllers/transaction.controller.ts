import { Request, Response } from 'express';
import { TransactionService } from '../services/transaction.service';
import { asyncHandler } from '../middlewares/asyncHandler';
import { TransactionType } from '@prisma/client';
import { authorizationService } from '../services/authorization.service';
import { prisma } from '../index';

const transactionService = new TransactionService();

export const createTransaction = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { tags, ...data } = req.body;
  await authorizationService.assertLedgerAccess(userId, String(data.ledgerId), 'CREATE_TX');
  const transaction = await transactionService.createTransaction(data, tags);
  res.status(201).json({ success: true, data: transaction });
});

export const getTransactions = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { ledgerId, lastSyncAt, startDate, endDate, type } = req.query;
  await authorizationService.assertLedgerAccess(userId, String(ledgerId), 'VIEW');
  const transactions = await transactionService.getTransactions(
    String(ledgerId),
    {
      startDate: startDate ? String(startDate) : undefined,
      endDate: endDate ? String(endDate) : undefined,
      type: type ? String(type) as TransactionType : undefined,
    },
    lastSyncAt ? String(lastSyncAt) : undefined
  );
  res.status(200).json({ success: true, data: transactions });
});

export const getTransactionById = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  await authorizationService.assertTransactionAccess(userId, String(id), 'VIEW');
  const tx = await prisma.transaction.findUnique({ where: { id: String(id) }, select: { ledgerId: true } });
  const transaction = await transactionService.getTransaction(String(id), tx!.ledgerId);
  res.status(200).json({ success: true, data: transaction });
});

export const updateTransaction = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  const { ledgerId: _ignoredLedger, tags, ...updateData } = req.body;
  await authorizationService.assertTransactionAccess(userId, String(id), 'EDIT_TX');
  const tx = await prisma.transaction.findUnique({ where: { id: String(id) }, select: { ledgerId: true } });
  const transaction = await transactionService.updateTransaction(String(id), tx!.ledgerId, updateData, tags);
  res.status(200).json({ success: true, data: transaction });
});

export const deleteTransaction = asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { id } = req.params;
  await authorizationService.assertTransactionAccess(userId, String(id), 'DELETE_TX');
  const tx = await prisma.transaction.findUnique({ where: { id: String(id) }, select: { ledgerId: true } });
  await transactionService.deleteTransaction(String(id), tx!.ledgerId);
  res.status(200).json({ success: true, message: 'Transaction deleted successfully' });
});
