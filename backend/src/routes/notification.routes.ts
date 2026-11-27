import { Router, Request, Response } from 'express';
import { prisma } from '../index';
import { asyncHandler } from '../middlewares/asyncHandler';

const router = Router();

// GET /api/v1/notifications — Get all user notifications directly from DB
router.get('/', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const take = Math.min(Number(req.query.take) || 50, 100);

  const notifications = await prisma.notification.findMany({
    where: {
      userId,
      deletedAt: null,
    },
    orderBy: { createdAt: 'desc' },
    take,
  });

  const unreadCount = await prisma.notification.count({
    where: {
      userId,
      isRead: false,
      deletedAt: null,
    },
  });

  res.status(200).json({
    success: true,
    data: notifications,
    unreadCount,
  });
}));

// GET /api/v1/notifications/unread-count — Fast badge count
router.get('/unread-count', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;

  const count = await prisma.notification.count({
    where: {
      userId,
      isRead: false,
      deletedAt: null,
    },
  });

  res.status(200).json({ success: true, count });
}));

// PATCH /api/v1/notifications/:id/read — Mark single notification read
router.patch('/:id/read', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const id = req.params.id as string;

  await prisma.notification.updateMany({
    where: { id, userId },
    data: { isRead: true },
  });

  res.status(200).json({ success: true, message: 'Notification marked as read' });
}));

// POST /api/v1/notifications/read-all — Mark all user notifications read
router.post('/read-all', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;

  await prisma.notification.updateMany({
    where: { userId, isRead: false },
    data: { isRead: true },
  });

  res.status(200).json({ success: true, message: 'All notifications marked as read' });
}));

export default router;
