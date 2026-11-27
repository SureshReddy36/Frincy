import http from 'http';
import app from './app';
import { env } from './config/env.config';
import { logger } from './config/logger.config';
import { PrismaClient } from '@prisma/client';
import { initSocketServer } from './realtime/socket';

export const prisma = new PrismaClient();

prisma.$use(async (params, next) => {
  const retryDelays = [2000, 4000, 6000];
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    try {
      return await next(params);
    } catch (err: any) {
      const msg = String(err?.message || '');
      const isTransient =
        err?.code === 'P1001' ||
        msg.includes("Can't reach database server") ||
        msg.includes('Connection terminated unexpectedly');
      if (isTransient && attempt < retryDelays.length) {
        const delay = retryDelays[attempt];
        logger.warn(`[Prisma] Transient Neon P1001 on ${params.model}.${params.action} (attempt ${attempt + 1}/${retryDelays.length}), retrying in ${delay / 1000}s...`);
        await new Promise((res) => setTimeout(res, delay));
        continue;
      }
      throw err;
    }
  }
});

const connectWithRetry = async (retries = 5, delayMs = 3000): Promise<void> => {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await prisma.$connect();
      logger.info('📦 Connected to PostgreSQL database');
      return;
    } catch (err: any) {
      logger.warn(`Database connection attempt ${attempt}/${retries} failed: ${err.message}`);
      if (attempt === retries) throw err;
      logger.info(`Retrying in ${delayMs / 1000}s (waiting for database to wake up)...`);
      await new Promise(res => setTimeout(res, delayMs));
    }
  }
};

const startServer = async () => {
  try {
    // Connect to database (with automatic retry for Neon serverless cold starts)
    await connectWithRetry();

    const httpServer = http.createServer(app);
    initSocketServer(httpServer);

    const server = httpServer.listen(env.PORT, () => {
      logger.info(`🚀 Server running in ${env.NODE_ENV} mode on port ${env.PORT} (HTTP + Socket.IO)`);
    });

    // Graceful Shutdown
    process.on('SIGTERM', async () => {
      logger.info('SIGTERM received. Shutting down gracefully...');
      server.close(() => {
        logger.info('HTTP server closed.');
      });
      await prisma.$disconnect();
      process.exit(0);
    });

  } catch (error) {
    logger.error('Failed to start server:', error);
    process.exit(1);
  }
};

startServer();
