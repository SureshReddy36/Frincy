import { database } from '../database';
import { folderInvites } from '../database/schema';
import { eq, and, sql, inArray } from 'drizzle-orm';
import { BaseRepository } from './base.repository';

export class FolderInviteRepository extends BaseRepository<typeof folderInvites, any, any> {
  constructor() {
    super(folderInvites, 'folder_invites');
  }

  async getInvitesByFolder(groupId: string) {
    return database
      .select()
      .from(folderInvites)
      .where(
        and(
          eq(folderInvites.groupId, groupId),
          sql`${folderInvites.deletedAt} IS NULL`
        )
      );
  }

  async findByToken(token: string) {
    const clean = token.trim().toUpperCase();
    const rawClean = clean.replace(/[^A-Z0-9]/g, '');
    const variants = [clean, rawClean];
    if (rawClean.length === 8) {
      variants.push(`${rawClean.slice(0, 4)}-${rawClean.slice(4)}`);
    }

    const results = await database
      .select()
      .from(folderInvites)
      .where(
        and(
          inArray(folderInvites.token, variants),
          eq(folderInvites.status, 'ACTIVE'),
          sql`${folderInvites.deletedAt} IS NULL`
        )
      )
      .limit(1);
    return results.length > 0 ? results[0] : null;
  }
}

export const folderInviteRepository = new FolderInviteRepository();
