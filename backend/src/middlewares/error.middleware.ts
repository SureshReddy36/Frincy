import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger.config';
import { env } from '../config/env.config';
import { ZodError } from 'zod';

export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
  logger.error(err);

  if (err instanceof ZodError) {
    // Pick the first human-readable message from the Zod issue list
    const firstMessage = err.issues[0]?.message || 'Validation failed';
    return res.status(400).json({
      success: false,
      message: firstMessage,
      errors: err.issues,
    });
  }

  const statusCode = err.statusCode || 500;
  const message = err.message || 'Internal Server Error';

  res.status(statusCode).json({
    success: false,
    message,
    ...(env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};
