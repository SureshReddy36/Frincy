import { Server as HttpServer } from 'http';
import crypto from 'crypto';
import { Server as SocketIOServer, Socket } from 'socket.io';
import { verifyAccessToken } from '../utils/jwt.util';
import { prisma } from '../index';
import { logger } from '../config/logger.config';
import { env } from '../config/env.config';

export interface SyncChangedPayload {
  eventId: string;
  businessIds: string[];
  groupIds?: string[];
  tables: string[];
  senderUserId: string;
  timestamp: number;
}

let io: SocketIOServer | null = null;

async function getAuthorizedRoomsForUser(userId: string): Promise<{
  ownerBusinessIds: string[];
  folderGroupIds: string[];
}> {
  const [ownerMemberships, folderMemberships] = await Promise.all([
    prisma.businessMember.findMany({
      where: { userId, deletedAt: null },
      select: { businessId: true },
    }),
    prisma.folderMember.findMany({
      where: { userId, deletedAt: null },
      select: { groupId: true },
    }),
  ]);

  return {
    ownerBusinessIds: ownerMemberships.map((m) => m.businessId),
    folderGroupIds: folderMemberships.map((m) => m.groupId),
  };
}

async function syncSocketRooms(socket: Socket, userId: string): Promise<{ ownerBusinessIds: string[]; folderGroupIds: string[] }> {
  const { ownerBusinessIds, folderGroupIds } = await getAuthorizedRoomsForUser(userId);
  const desiredRooms = new Set<string>([
    `user:${userId}`,
    ...ownerBusinessIds.map((id) => `business:${id}`),
    ...folderGroupIds.map((id) => `folder:${id}`),
  ]);

  // Leave any rooms the user is no longer authorized for (e.g. revoked access)
  for (const room of socket.rooms) {
    if (room === socket.id) continue;
    if (!desiredRooms.has(room)) {
      await socket.leave(room);
    }
  }

  for (const room of desiredRooms) {
    if (!socket.rooms.has(room)) {
      await socket.join(room);
    }
  }

  return { ownerBusinessIds, folderGroupIds };
}

export function initSocketServer(httpServer: HttpServer): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    cors: {
      origin: env.CORS_ORIGIN,
      credentials: true,
    },
    transports: ['websocket', 'polling'],
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  // Authenticate socket connections with existing JWT access token
  io.use((socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.token as string | undefined) ||
        (socket.handshake.headers?.authorization?.replace(/^Bearer\s+/i, '') as string | undefined);

      if (!token) {
        return next(new Error('Unauthorized: Missing token'));
      }

      const decoded = verifyAccessToken(token);
      (socket as any).userId = decoded.userId;
      next();
    } catch {
      next(new Error('Unauthorized: Invalid or expired token'));
    }
  });

  io.on('connection', async (socket: Socket) => {
    const userId = (socket as any).userId as string;
    try {
      const { ownerBusinessIds, folderGroupIds } = await syncSocketRooms(socket, userId);
      socket.emit('sync:ready', { businessIds: ownerBusinessIds, folderGroupIds });
      logger.info(`[Socket.IO] Connected user=${userId} ownerBiz=${ownerBusinessIds.length} folders=${folderGroupIds.length}`);

      socket.on('sync:refresh-rooms', async () => {
        try {
          await syncSocketRooms(socket, userId);
        } catch {}
      });

      socket.on('disconnect', (reason) => {
        logger.info(`[Socket.IO] Disconnected user=${userId} reason=${reason}`);
      });
    } catch (err: any) {
      logger.warn(`[Socket.IO] Room join failed for user=${userId}: ${err.message}`);
    }
  });

  return io;
}

export function emitSyncChanged(
  businessIds: string[],
  tables: string[],
  senderUserId: string,
  groupIds: string[] = []
): void {
  if (!io || (businessIds.length === 0 && groupIds.length === 0)) return;

  const uniqueBusinesses = Array.from(new Set(businessIds));
  const uniqueGroups = Array.from(new Set(groupIds));
  const payload: SyncChangedPayload = {
    eventId: crypto.randomUUID(),
    businessIds: uniqueBusinesses,
    groupIds: uniqueGroups,
    tables: Array.from(new Set(tables)),
    senderUserId,
    timestamp: Date.now(),
  };

  // Owners listen on business:<id>
  for (const bId of uniqueBusinesses) {
    io.to(`business:${bId}`).emit('sync:changed', payload);
  }

  // Staff listen ONLY on folder:<groupId> for their authorized folders
  for (const gId of uniqueGroups) {
    io.to(`folder:${gId}`).emit('sync:changed', payload);
  }
}

export type RealtimeEventType =
  | 'BUSINESS_CREATED'
  | 'BUSINESS_UPDATED'
  | 'BUSINESS_DELETED'
  | 'CUSTOMER_CREATED'
  | 'CUSTOMER_UPDATED'
  | 'CUSTOMER_DELETED'
  | 'ACCESS_REQUEST_CREATED'
  | 'ACCESS_REQUEST_APPROVED'
  | 'ACCESS_REQUEST_REJECTED'
  | 'SYNC_CHANGED';

export interface RealtimeEventPayload {
  eventId: string;
  eventType: RealtimeEventType;
  businessId?: string;
  entityId?: string;
  operationId?: string;
  timestamp: number;
  sequence: number;
  data?: Record<string, any>;
}

let eventSequence = Date.now();
function nextSequence(): number {
  eventSequence += 1;
  return eventSequence;
}

export function emitRealtimeEvent(
  rooms: string[],
  eventType: RealtimeEventType,
  details: Omit<RealtimeEventPayload, 'eventId' | 'eventType' | 'timestamp' | 'sequence'>
): void {
  if (!io || rooms.length === 0) return;
  const payload: RealtimeEventPayload = {
    eventId: crypto.randomUUID(),
    eventType,
    timestamp: Date.now(),
    sequence: nextSequence(),
    ...details,
  };
  for (const room of new Set(rooms)) {
    io.to(room).emit(eventType, payload);
    io.to(room).emit('realtime:event', payload);
  }
}

export async function emitBusinessDeleted(businessId: string, actorUserId: string): Promise<void> {
  if (!io) return;
  emitRealtimeEvent([`business:${businessId}`], 'BUSINESS_DELETED', {
    businessId,
    entityId: businessId,
    operationId: actorUserId,
  });
  io.to(`business:${businessId}`).emit('business:revoked', {
    eventId: crypto.randomUUID(),
    businessId,
    timestamp: Date.now(),
  });
  const sockets = await io.in(`business:${businessId}`).fetchSockets();
  for (const s of sockets) {
    s.leave(`business:${businessId}`);
  }
}

export function emitUserNotification(userId: string): void {
  if (!io) return;
  io.to(`user:${userId}`).emit('notification:new', {
    eventId: crypto.randomUUID(),
    timestamp: Date.now(),
  });
}

export function emitUserProfileUpdated(
  userId: string,
  profile: { id: string; name?: string | null; phone?: string | null; avatarUrl?: string | null }
): void {
  if (!io) return;
  io.to(`user:${userId}`).emit('user:profile-updated', {
    eventId: crypto.randomUUID(),
    profile,
    timestamp: Date.now(),
  });
}

export async function revokeUserFolderAccess(userId: string, groupId: string, businessId: string): Promise<void> {
  if (!io) return;
  const userSockets = await io.in(`user:${userId}`).fetchSockets();
  for (const s of userSockets) {
    s.leave(`folder:${groupId}`);
    s.leave(`business:${businessId}`);
  }
  io.to(`user:${userId}`).emit('folder:revoked', {
    eventId: crypto.randomUUID(),
    groupId,
    businessId,
    timestamp: Date.now(),
  });
}

export async function revokeUserBusinessAccess(userId: string, businessId: string): Promise<void> {
  if (!io) return;
  const userSockets = await io.in(`user:${userId}`).fetchSockets();
  for (const s of userSockets) {
    s.leave(`business:${businessId}`);
  }
  io.to(`user:${userId}`).emit('business:revoked', {
    eventId: crypto.randomUUID(),
    businessId,
    timestamp: Date.now(),
  });
}
