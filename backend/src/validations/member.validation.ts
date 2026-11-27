import { z } from 'zod';

export const inviteMemberSchema = z.object({
  body: z.object({
    businessId: z.string().uuid(),
    userId: z.string().uuid(), // ID of user to invite
    role: z.enum(['ADMIN', 'MANAGER', 'STAFF', 'WORKER']).default('STAFF'),
  }),
});

export const updateRoleSchema = z.object({
  body: z.object({
    role: z.enum(['ADMIN', 'MANAGER', 'STAFF', 'WORKER']),
  }),
});

export const getMembersSchema = z.object({
  params: z.object({
    businessId: z.string().uuid(),
  }),
  query: z.object({
    businessId: z.string().uuid().optional(),
    lastSyncAt: z.string().optional(),
  }),
});
