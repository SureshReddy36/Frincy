import { BaseRepository } from './base.repository';
import { customers, ledgers, transactions } from '../database/schema';
import { Customer, NewCustomer } from '../database/models';
import { database } from '../database';
import { eq, and, sql, like, desc, asc, inArray } from 'drizzle-orm';

export class CustomerRepository extends BaseRepository<typeof customers, NewCustomer, Customer> {
  constructor() {
    super(customers, 'customers');
  }

  async searchActiveCustomers(businessId: string, groupId?: string, searchQuery: string = ''): Promise<Customer[]> {
    let conditions = groupId
      ? and(
          eq(customers.businessId, businessId),
          eq(customers.groupId, groupId),
          sql`${customers.deletedAt} IS NULL`
        )
      : and(
          eq(customers.businessId, businessId),
          sql`${customers.deletedAt} IS NULL`
        );

    if (searchQuery) {
      conditions = and(
        conditions,
        like(customers.name, `%${searchQuery}%`)
      );
    }

    const results = await database
      .select()
      .from(customers)
      .where(conditions)
      .orderBy(desc(customers.createdAt));

    if (results.length === 0) return [];

    // Compute live balance for each customer directly from active transactions via ledgers
    const custIds = results.map(c => c.id);
    const balRows = await database
      .select({
        customerId: ledgers.customerId,
        total: sql<number>`COALESCE(SUM(CASE 
          WHEN ${transactions.type} IN ('INCOME', 'GOT') THEN ${transactions.amount} 
          WHEN ${transactions.type} IN ('EXPENSE', 'GAVE') THEN -${transactions.amount} 
          ELSE 0 END), 0)`,
      })
      .from(ledgers)
      .innerJoin(transactions, eq(transactions.ledgerId, ledgers.id))
      .where(
        and(
          inArray(ledgers.customerId, custIds),
          sql`${ledgers.deletedAt} IS NULL`,
          sql`${transactions.deletedAt} IS NULL`
        )
      )
      .groupBy(ledgers.customerId);

    const balMap = new Map<string, number>();
    for (const row of balRows) {
      if (row.customerId) {
        balMap.set(row.customerId, row.total || 0);
      }
    }

    return results.map(c => ({
      ...c,
      balance: balMap.has(c.id) ? balMap.get(c.id)! : 0,
    })) as unknown as Customer[];
  }

  async getOverdueCustomers(businessId: string, groupId: string): Promise<Customer[]> {
    const results = await database
      .select()
      .from(customers)
      .where(
        and(
          eq(customers.businessId, businessId),
          eq(customers.groupId, groupId),
          sql`${customers.balance} < 0`,
          sql`${customers.deletedAt} IS NULL`
        )
      )
      .orderBy(asc(customers.balance)); // Most overdue first

    return results as unknown as Customer[];
  }

  async updateBalance(customerId: string, amountChange: number): Promise<void> {
    await database.transaction(async (tx) => {
      const cust = await tx.select().from(customers).where(eq(customers.id, customerId)).limit(1);
      if (cust.length > 0) {
        const newBalance = (cust[0].balance || 0) + amountChange;
        await tx.update(customers)
          .set({ 
            balance: newBalance, 
            syncStatus: 0, 
            updatedAt: Math.floor(Date.now() / 1000) 
          })
          .where(eq(customers.id, customerId));
      }
    });
  }
}

export const customerRepository = new CustomerRepository();
