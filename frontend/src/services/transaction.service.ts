import { BaseService } from './base.service';
import { TransactionRepository, transactionRepository } from '../repository/transaction.repository';
import { ledgerRepository } from '../repository/ledger.repository';
import { customerRepository } from '../repository/customer.repository';
import { Transaction, NewTransaction } from '../database/models';
import { permissionService } from './permission.service';
import { database } from '../database';
import { editHistory } from '../database/schema';
import { useAuthStore } from '../store/authStore';
import { notifyDashboardUpdate } from './dashboard.service';
import { notificationService } from './notification.service';
import { activityService } from './activity.service';

class TransactionService extends BaseService<TransactionRepository, NewTransaction, Transaction> {
  constructor() {
    super(transactionRepository);
  }

  async getTransactions(businessId: string, groupId: string, ledgerId: string, typeFilter?: string): Promise<Transaction[]> {
    if (!ledgerId) {
      throw new Error('ledgerId is required to fetch transactions.');
    }
    await permissionService.assertFolderAccess(businessId, groupId, 'VIEW');
    return this.repository.getTransactions(businessId, groupId, ledgerId, typeFilter);
  }

  async getRunningBalance(businessId: string, groupId: string, ledgerId: string): Promise<number> {
    if (!ledgerId) {
      throw new Error('ledgerId is required to calculate running balance.');
    }
    await permissionService.assertFolderAccess(businessId, groupId, 'VIEW');
    return this.repository.calculateRunningBalance(businessId, groupId, ledgerId);
  }

  async create(data: Partial<NewTransaction>): Promise<Transaction> {
    if (!data.ledgerId) throw new Error('ledgerId is required to create a transaction.');
    if (data.amount === undefined) throw new Error('amount is required to create a transaction.');
    if (!data.type) throw new Error('type is required to create a transaction.');
    if (!data.date) throw new Error('date is required to create a transaction.');

    const transaction = await super.create(data);

    // Update customer balance if the ledger is associated with a customer
    const ledger = await ledgerRepository.findById(data.ledgerId);
    if (ledger?.customerId) {
      const customer = await customerRepository.findById(ledger.customerId);
      if (customer) {
        await permissionService.assertFolderAccess(ledger.businessId, customer.groupId, 'CREATE_TX');
      }

      // INCOME / GOT = we received money (balance becomes more positive)
      // EXPENSE / GAVE = we gave money / goods (balance becomes more negative - they owe us)
      let amountChange = 0;
      if (['INCOME', 'GOT'].includes(data.type)) {
        amountChange = data.amount;
      } else if (['EXPENSE', 'GAVE'].includes(data.type)) {
        amountChange = -data.amount;
      }
      
      if (amountChange !== 0) {
        await customerRepository.updateBalance(ledger.customerId, amountChange);
        const updatedCustomer = await customerRepository.findById(ledger.customerId);
        if (updatedCustomer && (updatedCustomer.balance || 0) >= -0.001) {
          await notificationService.clearRemindersForCustomer(ledger.businessId, ledger.customerId);
        }
      }

      await activityService.log(ledger.businessId, 'CREATE', 'TRANSACTION', transaction.id, {
        groupId: customer?.groupId,
        customerId: ledger.customerId,
        customerName: customer?.name,
        amount: data.amount,
        txType: data.type,
      });
    }

    notifyDashboardUpdate();
    try {
      const { SyncService } = await import('../sync/sync.service');
      SyncService.runSync().catch(console.error);
    } catch {}
    return transaction;
  }

  async updateTransaction(id: string, data: Partial<Transaction>): Promise<void> {
    const tx = await this.repository.findById(id);
    if (!tx) throw new Error('Transaction not found');
    
    const ledger = await ledgerRepository.findById(tx.ledgerId);
    let businessId = ledger?.businessId || '';

    if (ledger?.customerId) {
      const customer = await customerRepository.findById(ledger.customerId);
      if (customer) {
        await permissionService.assertFolderAccess(ledger.businessId, customer.groupId, 'EDIT_TX');
      }

      // If amount or type changed, adjust customer balance
      const oldContribution = ['INCOME', 'GOT'].includes(tx.type) ? tx.amount : -tx.amount;
      const newType = data.type ?? tx.type;
      const newAmount = data.amount !== undefined ? data.amount : tx.amount;
      const newContribution = ['INCOME', 'GOT'].includes(newType) ? newAmount : -newAmount;
      const difference = newContribution - oldContribution;

      if (difference !== 0) {
        await customerRepository.updateBalance(ledger.customerId, difference);
        const updatedCustomer = await customerRepository.findById(ledger.customerId);
        if (updatedCustomer && (updatedCustomer.balance || 0) >= -0.001) {
          await notificationService.clearRemindersForCustomer(businessId, ledger.customerId);
        }
      }
    }
    
    // Record edit history for Staff
    if (businessId) {
      const role = await permissionService.getBusinessRole(businessId);
      if (role === 'STAFF' || role === 'MANAGER' || role === 'WORKER') {
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          const generateId = () => 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
          });
          
          const previousValue: any = {};
          const newValue: any = {};
          for (const key of Object.keys(data)) {
            if ((tx as any)[key] !== (data as any)[key]) {
              previousValue[key] = (tx as any)[key];
              newValue[key] = (data as any)[key];
            }
          }

          if (Object.keys(newValue).length > 0) {
            const now = Math.floor(Date.now() / 1000);
            await database.insert(editHistory).values({
              id: generateId(),
              businessId,
              userId,
              userRole: role,
              recordType: 'Transaction',
              recordId: id,
              previousValue: JSON.stringify(previousValue),
              newValue: JSON.stringify(newValue),
              version: 1,
              syncStatus: 0,
              createdAt: now,
              updatedAt: now,
            });
          }
        }
      }
    }

    const diffs: Array<{ field: string; label: string; from?: any; to?: any }> = [];
    if (data.amount !== undefined && data.amount !== tx.amount) {
      diffs.push({ field: 'amount', label: 'transaction amount', from: tx.amount, to: data.amount });
    }
    if (data.type !== undefined && data.type !== tx.type) {
      diffs.push({ field: 'type', label: 'transaction type', from: tx.type, to: data.type });
    }
    if (data.note !== undefined && (data.note || '') !== (tx.note || '')) {
      diffs.push({ field: 'note', label: 'transaction note' });
    }
    if (data.date !== undefined && data.date !== tx.date) {
      diffs.push({ field: 'date', label: 'transaction date' });
    }

    await this.repository.update(id, data);
    if (ledger) {
      const customer = ledger.customerId ? await customerRepository.findById(ledger.customerId) : null;
      await activityService.log(ledger.businessId, 'UPDATE', 'TRANSACTION', id, {
        groupId: customer?.groupId,
        customerId: ledger.customerId,
        customerName: customer?.name,
        amount: data.amount !== undefined ? data.amount : tx.amount,
        txType: data.type ?? tx.type,
        changes: diffs,
      });
    }
    notifyDashboardUpdate();
    try {
      const { SyncService } = await import('../sync/sync.service');
      SyncService.runSync().catch(console.error);
    } catch {}
  }

  override async update(id: string, data: Partial<NewTransaction>): Promise<Transaction> {
    await this.updateTransaction(id, data as any);
    return (await this.repository.findById(id))!;
  }

  override async delete(id: string): Promise<void> {
    await this.deleteTransaction(id);
  }

  async deleteTransaction(id: string): Promise<void> {
    const tx = await this.repository.findById(id);
    if (!tx) throw new Error('Transaction not found');
    
    const ledger = await ledgerRepository.findById(tx.ledgerId);
    if (ledger?.customerId) {
      const customer = await customerRepository.findById(ledger.customerId);
      if (customer) {
        await permissionService.assertFolderAccess(ledger.businessId, customer.groupId, 'DELETE_TX');
      }

      // Reverse customer balance on delete
      const oldContribution = ['INCOME', 'GOT'].includes(tx.type) ? tx.amount : -tx.amount;
      if (oldContribution !== 0) {
        await customerRepository.updateBalance(ledger.customerId, -oldContribution);
        const updatedCustomer = await customerRepository.findById(ledger.customerId);
        if (updatedCustomer && (updatedCustomer.balance || 0) >= -0.001) {
          await notificationService.clearRemindersForCustomer(ledger.businessId, ledger.customerId);
        }
      }
    }
    
    await this.repository.delete(id);
    if (ledger) {
      const customer = ledger.customerId ? await customerRepository.findById(ledger.customerId) : null;
      await activityService.log(ledger.businessId, 'DELETE', 'TRANSACTION', id, {
        groupId: customer?.groupId,
        customerId: ledger.customerId,
        customerName: customer?.name,
        amount: tx.amount,
        txType: tx.type,
      });
    }
    notifyDashboardUpdate();
    try {
      const { SyncService } = await import('../sync/sync.service');
      SyncService.runSync().catch(console.error);
    } catch {}
  }
}

export const transactionService = new TransactionService();
