import { Router, Request, Response } from 'express';
import { 
  register, 
  login, 
  refreshSession,
  forgotPassword, 
  changePassword, 
  generateNewRecoveryCode,
  getRecoveryCodeStatus,
  getActiveSessions,
  logoutDevice,
  logoutAllDevices
} from '../controllers/auth.controller';
import { validate } from '../middlewares/validate.middleware';
import { authenticate } from '../middlewares/auth.middleware';
import { asyncHandler } from '../middlewares/asyncHandler';
import { prisma } from '../index';
import { imageKitService } from '../services/imagekit.service';
import { emitUserProfileUpdated } from '../realtime/socket';
import { 
  registerSchema, 
  loginSchema, 
  forgotPasswordSchema, 
  changePasswordSchema,
  generateRecoveryCodeSchema
} from '../validations/auth.validation';

const router = Router();

// Public routes
router.post('/register', validate(registerSchema), register);
router.post('/login', validate(loginSchema), login);
router.post('/refresh', refreshSession);
router.post('/forgot-password', validate(forgotPasswordSchema), forgotPassword);

// Protected routes
router.use(authenticate);

router.get('/me', asyncHandler(async (req: Request, res: Response) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user!.id },
    select: { id: true, email: true, phone: true, name: true, avatarUrl: true, createdAt: true },
  });
  res.status(200).json({ success: true, data: user });
}));

router.patch('/profile', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { name, phone } = req.body;
  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      ...(name !== undefined ? { name: String(name).trim() } : {}),
      ...(phone !== undefined ? { phone: phone ? String(phone).trim() : null } : {}),
      version: { increment: 1 },
    },
    select: { id: true, email: true, phone: true, name: true, avatarUrl: true },
  });
  emitUserProfileUpdated(userId, updated);
  res.status(200).json({ success: true, data: updated });
}));

router.post('/profile/avatar', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const { base64, fileName } = req.body;
  if (!base64 || typeof base64 !== 'string') {
    return res.status(400).json({ success: false, message: 'Image base64 data is required' });
  }

  const uploaded = await imageKitService.uploadBase64Image(
    base64,
    fileName || `avatar_${userId}_${Date.now()}.jpg`,
    '/frincy/avatars'
  );

  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      avatarUrl: uploaded.url,
      version: { increment: 1 },
    },
    select: { id: true, email: true, phone: true, name: true, avatarUrl: true },
  });

  emitUserProfileUpdated(userId, updated);
  res.status(200).json({ success: true, data: updated });
}));

router.delete('/profile/avatar', asyncHandler(async (req: Request, res: Response) => {
  const userId = req.user!.id;
  const updated = await prisma.user.update({
    where: { id: userId },
    data: {
      avatarUrl: null,
      version: { increment: 1 },
    },
    select: { id: true, email: true, phone: true, name: true, avatarUrl: true },
  });

  emitUserProfileUpdated(userId, updated);
  res.status(200).json({ success: true, data: updated });
}));

router.post('/change-password', validate(changePasswordSchema), changePassword);
router.post('/recovery-code', validate(generateRecoveryCodeSchema), generateNewRecoveryCode);
router.get('/recovery-code/status', getRecoveryCodeStatus);
router.get('/sessions', getActiveSessions);
router.delete('/sessions/:sessionId', logoutDevice);
router.delete('/sessions', logoutAllDevices);

export default router;
