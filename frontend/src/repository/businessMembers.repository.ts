import { BaseRepository } from './base.repository';
import { businessMembers } from '../database/schema';
import { BusinessMember, NewBusinessMember } from '../database/models';
import { database } from '../database';
import { eq, and, sql } from 'drizzle-orm';

class BusinessMemberRepository extends BaseRepository<typeof businessMembers, NewBusinessMember, BusinessMember> {
  constructor() {
    super(businessMembers, 'business_members');
  }

  async getMembersByBusiness(businessId: string): Promise<(BusinessMember & { user?: any })[]> {
    const { users } = require('../database/schema');
    const results = await database
      .select({
        member: businessMembers,
        user: users
      })
      .from(businessMembers)
      .leftJoin(users, eq(businessMembers.userId, users.id))
      .where(
        and(
          eq(businessMembers.businessId, businessId),
          sql`${businessMembers.deletedAt} IS NULL`
        )
      );
    
    const rolePriority: Record<string, number> = { OWNER: 4, MANAGER: 3, STAFF: 2, WORKER: 1 };
    const byUser = new Map<string, BusinessMember & { user?: any }>();
    for (const r of results) {
      const item = { ...r.member, user: r.user } as unknown as (BusinessMember & { user?: any });
      const existing = byUser.get(item.userId);
      if (!existing || (rolePriority[item.role] || 0) > (rolePriority[existing.role] || 0)) {
        byUser.set(item.userId, item);
      }
    }
    return Array.from(byUser.values());
  }
}

export const businessMemberRepository = new BusinessMemberRepository();
