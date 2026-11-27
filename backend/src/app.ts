import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.config';
import { errorHandler } from './middlewares/error.middleware';
import { apiLimiter } from './middlewares/rateLimiter';
import { logger } from './config/logger.config';

const app: Application = express();

// Trust Render's reverse proxy so express-rate-limit can read real client IPs
app.set('trust proxy', 1);

// Security Middleware
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: env.CORS_ORIGIN,
  credentials: true,
}));

// Body Parsing Middleware
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Rate Limiting
app.use('/api', apiLimiter);

// Request Logging
app.use((req, res, next) => {
  logger.info(`${req.method} ${req.url}`);
  next();
});

// Health Check
app.get('/health', (req, res) => {
  res.status(200).json({ success: true, message: 'Server is healthy' });
});

// Deep link redirect / landing page for shared folders
app.get(['/join', '/invite', '/join-folder', '/api/v1/join', '/api/join'], (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim().toUpperCase() : '';
  const appSchemeUrl = token ? `frincy://join-folder?token=${encodeURIComponent(token)}` : 'frincy://';

  res.send(`<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  ${token ? `<meta http-equiv="refresh" content="0; url=${appSchemeUrl}">` : ''}
  <title>Join Folder on Frincy</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0f172a;
      color: #f8fafc;
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 20px;
    }
    .card {
      background: #1e293b;
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 20px;
      padding: 32px 24px;
      max-width: 420px;
      width: 100%;
      text-align: center;
      box-shadow: 0 20px 40px rgba(0,0,0,0.4);
    }
    .icon {
      font-size: 48px;
      margin-bottom: 16px;
    }
    h1 {
      font-size: 22px;
      font-weight: 700;
      margin-bottom: 8px;
    }
    p {
      color: #94a3b8;
      font-size: 14px;
      margin-bottom: 24px;
      line-height: 1.5;
    }
    .code-box {
      background: #0f172a;
      border: 1.5px dashed #38bdf8;
      border-radius: 12px;
      padding: 16px;
      margin-bottom: 24px;
    }
    .code-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 1.5px;
      color: #38bdf8;
      font-weight: 600;
      margin-bottom: 6px;
    }
    .code-value {
      font-size: 26px;
      font-weight: 800;
      letter-spacing: 4px;
      color: #ffffff;
      font-family: monospace;
    }
    .btn {
      display: block;
      width: 100%;
      padding: 14px;
      border-radius: 12px;
      font-size: 16px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      border: none;
      transition: all 0.2s;
      margin-bottom: 12px;
    }
    .btn-primary {
      background: #0284c7;
      color: #ffffff;
    }
    .btn-secondary {
      background: rgba(255,255,255,0.08);
      color: #cbd5e1;
    }
    .guide {
      margin-top: 20px;
      padding-top: 20px;
      border-top: 1px solid rgba(255,255,255,0.08);
      font-size: 12px;
      color: #64748b;
      text-align: left;
      line-height: 1.6;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">📁</div>
    <h1>Join Shared Folder</h1>
    <p>You have been invited to collaborate on a folder in Frincy.</p>

    ${token ? `
    <div class="code-box">
      <div class="code-label">Invite Code</div>
      <div class="code-value">${token}</div>
    </div>

    <a href="${appSchemeUrl}" class="btn btn-primary">Open in Frincy App</a>
    <button onclick="navigator.clipboard.writeText('${token}'); alert('Invite code copied: ${token}');" class="btn btn-secondary">Copy Invite Code</button>
    ` : `
    <p>No invite token specified. Please request a new invite link.</p>
    `}

    <div class="guide">
      <strong>How to join manually:</strong><br>
      1. Open the <strong>Frincy</strong> app.<br>
      2. Tap <strong>Quick Actions &gt; QR Scan</strong> or go to <strong>Settings &gt; Join Shared Folder</strong>.<br>
      3. Enter or paste the code <strong>${token || ''}</strong> to join!
    </div>
  </div>
  <script>
    ${token ? `
    // Attempt automatic deep link navigation
    setTimeout(function() {
      window.location.href = "${appSchemeUrl}";
    }, 150);
    ` : ''}
  </script>
</body>
</html>`);
});

import customerRoutes from './routes/customer.routes';
import ledgerRoutes from './routes/ledger.routes';
import transactionRoutes from './routes/transaction.routes';
import businessRoutes from './routes/business.routes';
import memberRoutes from './routes/member.routes';
import authRoutes from './routes/auth.routes';
import syncRoutes from './routes/sync.routes';
import aiRoutes from './routes/ai.routes';
import inviteRoutes from './routes/invite.routes';
import notificationRoutes from './routes/notification.routes';
import { authenticate } from './middlewares/auth.middleware';

// Public API Routes
app.use('/api/v1/auth', authRoutes);

// Protected API Routes
app.use('/api/v1/sync', authenticate, syncRoutes);
app.use('/api/v1/customers', authenticate, customerRoutes);
app.use('/api/v1/ledgers', authenticate, ledgerRoutes);
app.use('/api/v1/transactions', authenticate, transactionRoutes);
app.use('/api/v1/businesses', authenticate, businessRoutes);
app.use('/api/v1/businesses/:businessId/members', authenticate, memberRoutes);
app.use('/api/v1/ai', authenticate, aiRoutes);
app.use(['/api/v1/notifications', '/api/notifications', '/notifications'], authenticate, notificationRoutes);
app.use(['/api/v1/invites', '/api/invites', '/invites'], authenticate, inviteRoutes);

// 404 Handler
app.use((req, res, next) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// Global Error Handler
app.use(errorHandler);

export default app;
