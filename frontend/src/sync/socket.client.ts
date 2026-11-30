import { io, Socket } from 'socket.io-client';
import { useAuthStore } from '../store/authStore';
import { backendConfigService, onBackendUrlChanged } from '../config/backendConfig.service';

// Lightweight local pub/sub so screens refresh immediately when Socket.IO triggers a pull
type Listener = () => void;
const dataChangedListeners = new Set<Listener>();

export function onDataChanged(listener: Listener): () => void {
  dataChangedListeners.add(listener);
  return () => {
    dataChangedListeners.delete(listener);
  };
}

export function emitDataChanged(): void {
  dataChangedListeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
}

type AccessRequestListener = (event?: { eventType?: string; data?: any }) => void;
const accessRequestListeners = new Set<AccessRequestListener>();

export function onAccessRequestChanged(listener: AccessRequestListener): () => void {
  accessRequestListeners.add(listener);
  return () => {
    accessRequestListeners.delete(listener);
  };
}

export function emitAccessRequestChanged(event?: { eventType?: string; data?: any }): void {
  accessRequestListeners.forEach((cb) => {
    try {
      cb(event);
    } catch {}
  });
}

class SocketClientManager {
  private socket: Socket | null = null;
  private activeUrl: string | null = null;
  private seenEvents = new Set<string>();
  private connected = false;

  constructor() {
    onBackendUrlChanged((newOrigin) => {
      if (this.socket && this.activeUrl !== newOrigin) {
        this.disconnect();
        this.connect();
      }
    });
  }

  connect(): void {
    const { accessToken, user } = useAuthStore.getState();
    if (!accessToken || !user) return;

    const targetUrl = backendConfigService.getActiveOrigin();

    if (this.socket) {
      if (this.activeUrl !== targetUrl) {
        this.disconnect();
      } else {
        if (!this.socket.connected) {
          this.socket.auth = { token: accessToken };
          this.socket.connect();
        }
        return;
      }
    }

    this.activeUrl = targetUrl;
    this.socket = io(targetUrl, {
      auth: { token: accessToken },
      transports: ['websocket', 'polling'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
      reconnectionDelayMax: 15000,
      timeout: 15000,
    });

    this.socket.on('connect', () => {
      this.connected = true;
      // On reconnect, catch up any changes missed while offline/disconnected
      import('./sync.service')
        .then(({ SyncService }) => SyncService.runSync().catch(() => {}))
        .catch(() => {});
    });

    this.socket.on('disconnect', () => {
      this.connected = false;
    });

    this.socket.on('connect_error', () => {
      this.connected = false;
    });

    this.socket.on('sync:changed', async (payload: { eventId?: string; timestamp?: number }) => {
      if (payload?.eventId) {
        if (this.seenEvents.has(payload.eventId)) return;
        this.seenEvents.add(payload.eventId);
        if (this.seenEvents.size > 200) {
          const first = this.seenEvents.values().next().value;
          if (first) this.seenEvents.delete(first);
        }
      }

      try {
        const { SyncService } = await import('./sync.service');
        await SyncService.runSync({ pullOnly: true });
      } catch {}
    });

    this.socket.on('notification:new', async () => {
      try {
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          const { notificationService } = await import('../services/notification.service');
          await notificationService.fetchServerNotifications(userId);
          emitDataChanged();
        }
      } catch {}
    });

    this.socket.on('user:profile-updated', async (payload: { profile?: { id: string; name?: string; phone?: string; avatarUrl?: string | null } }) => {
      const profile = payload?.profile;
      if (!profile?.id) return;
      try {
        const currentUser = useAuthStore.getState().user;
        if (currentUser && currentUser.id === profile.id) {
          useAuthStore.setState({
            user: {
              ...currentUser,
              name: profile.name ?? currentUser.name,
              phone: profile.phone ?? currentUser.phone,
              avatarUrl: profile.avatarUrl ?? null,
            } as any,
          });
        }
        const { database } = await import('../database');
        const { users } = await import('../database/schema');
        const { eq } = await import('drizzle-orm');
        await database
          .update(users)
          .set({
            name: profile.name ?? undefined,
            phone: profile.phone ?? undefined,
            avatarUrl: profile.avatarUrl ?? null,
            updatedAt: Math.floor(Date.now() / 1000),
          })
          .where(eq(users.id, profile.id));
        emitDataChanged();
      } catch {}
    });

    this.socket.on('folder:revoked', async (payload: { groupId?: string }) => {
      if (!payload?.groupId) return;
      try {
        const { database } = await import('../database');
        const { schemaTables } = await import('../database/schema');
        const { eq, inArray } = await import('drizzle-orm');

        await database.transaction(async (tx) => {
          const custs = await tx
            .select({ id: schemaTables.customers.id })
            .from(schemaTables.customers)
            .where(eq(schemaTables.customers.groupId, payload.groupId!));
          const custIds = custs.map((c) => c.id);

          if (custIds.length > 0) {
            const ledgs = await tx
              .select({ id: schemaTables.ledgers.id })
              .from(schemaTables.ledgers)
              .where(inArray(schemaTables.ledgers.customerId, custIds));
            const ledgerIds = ledgs.map((l) => l.id);

            if (ledgerIds.length > 0) {
              await tx.delete(schemaTables.transactions).where(inArray(schemaTables.transactions.ledgerId, ledgerIds));
              await tx.delete(schemaTables.ledgers).where(inArray(schemaTables.ledgers.id, ledgerIds));
            }
            await tx.delete(schemaTables.customers).where(inArray(schemaTables.customers.id, custIds));
          }

          await tx.delete(schemaTables.folder_members).where(eq(schemaTables.folder_members.groupId, payload.groupId!));
          await tx.delete(schemaTables.customer_groups).where(eq(schemaTables.customer_groups.id, payload.groupId!));
        });

        emitDataChanged();
      } catch {}
    });

    this.socket.on('business:revoked', async (payload: { businessId?: string }) => {
      if (!payload?.businessId) return;
      try {
        const { database } = await import('../database');
        const { schemaTables } = await import('../database/schema');
        const { eq, inArray } = await import('drizzle-orm');
        const { useAuthStore } = await import('../store/authStore');
        const { useBusinessStore } = await import('../store/businessStore');

        const bizId = payload.businessId;
        await database.transaction(async (tx) => {
          const ledgs = await tx
            .select({ id: schemaTables.ledgers.id })
            .from(schemaTables.ledgers)
            .where(eq(schemaTables.ledgers.businessId, bizId));
          const ledgerIds = ledgs.map((l) => l.id);
          if (ledgerIds.length > 0) {
            await tx.delete(schemaTables.transactions).where(inArray(schemaTables.transactions.ledgerId, ledgerIds));
          }
          await tx.delete(schemaTables.ledgers).where(eq(schemaTables.ledgers.businessId, bizId));
          await tx.delete(schemaTables.customers).where(eq(schemaTables.customers.businessId, bizId));

          const groups = await tx
            .select({ id: schemaTables.customer_groups.id })
            .from(schemaTables.customer_groups)
            .where(eq(schemaTables.customer_groups.businessId, bizId));
          const groupIds = groups.map((g) => g.id);
          if (groupIds.length > 0) {
            await tx.delete(schemaTables.folder_members).where(inArray(schemaTables.folder_members.groupId, groupIds));
          }
          await tx.delete(schemaTables.customer_groups).where(eq(schemaTables.customer_groups.businessId, bizId));
          await tx.delete(schemaTables.business_members).where(eq(schemaTables.business_members.businessId, bizId));
          await tx.delete(schemaTables.businesses).where(eq(schemaTables.businesses.id, bizId));
        });

        const myUserId = useAuthStore.getState().user?.id;
        if (myUserId) {
          await useBusinessStore.getState().loadBusinesses(myUserId);
        } else {
          await useBusinessStore.getState().clearBusinessData();
        }
        emitDataChanged();
      } catch {}
    });

    this.socket.on('ACCESS_REQUEST_CREATED', (payload: any) => {
      emitAccessRequestChanged({ eventType: 'ACCESS_REQUEST_CREATED', data: payload?.data });
    });

    this.socket.on('ACCESS_REQUEST_APPROVED', async (payload: any) => {
      emitAccessRequestChanged({ eventType: 'ACCESS_REQUEST_APPROVED', data: payload?.data });
      this.refreshRooms();
      try {
        const { SyncService } = await import('./sync.service');
        await SyncService.runSync({ forceFullSync: true, pullOnly: true });
        const userId = useAuthStore.getState().user?.id;
        if (userId) {
          const { useBusinessStore } = await import('../store/businessStore');
          await useBusinessStore.getState().loadBusinesses(userId);
          if (payload?.data?.businessId) {
            await useBusinessStore.getState().setActiveBusiness(payload.data.businessId);
          }
        }
      } catch {}
      emitDataChanged();
    });

    this.socket.on('ACCESS_REQUEST_REJECTED', (payload: any) => {
      emitAccessRequestChanged({ eventType: 'ACCESS_REQUEST_REJECTED', data: payload?.data });
    });

    this.socket.on('BUSINESS_DELETED', async (payload: { businessId?: string }) => {
      if (!payload?.businessId) return;
      this.socket?.emit('business:revoked', payload);
    });

    const handleEntityRealtime = async (payload: { eventId?: string }) => {
      if (payload?.eventId && this.seenEvents.has(payload.eventId)) return;
      if (payload?.eventId) {
        this.seenEvents.add(payload.eventId);
        if (this.seenEvents.size > 200) {
          const first = this.seenEvents.values().next().value;
          if (first) this.seenEvents.delete(first);
        }
      }
      try {
        const { SyncService } = await import('./sync.service');
        await SyncService.runSync({ pullOnly: true });
      } catch {}
      emitDataChanged();
    };

    for (const evt of ['BUSINESS_CREATED', 'BUSINESS_UPDATED', 'CUSTOMER_CREATED', 'CUSTOMER_UPDATED', 'CUSTOMER_DELETED'] as const) {
      this.socket.on(evt, handleEntityRealtime);
    }
  }

  disconnect(): void {
    this.connected = false;
    if (this.socket) {
      this.socket.removeAllListeners();
      this.socket.disconnect();
      this.socket = null;
    }
  }

  isConnected(): boolean {
    return this.connected && !!this.socket?.connected;
  }

  refreshRooms(): void {
    if (this.socket?.connected) {
      this.socket.emit('sync:refresh-rooms');
    }
  }
}

export const socketClient = new SocketClientManager();

