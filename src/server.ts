
import 'dotenv/config';

import express, { ErrorRequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import path from 'path';

import { healthRouter } from './routes/health';
import { countriesRouter } from './routes/countries';
import { numbersRouter } from './routes/numbers';
import { webhooksRouter } from './routes/webhooks';
import { providerTestRouter } from './routes/provider-test';
import { rentalsRouter } from './routes/rentals';
import { refundCheckerRouter } from './routes/refund-checker';
import { sociosmsMarketplaceRouter } from './routes/marketplace';
import { walletRouter } from './routes/wallet';
import { paymentsRouter } from './routes/payments';
import { registrationRouter } from './routes/registration';
import { adminRecoveryRouter } from './routes/admin-recovery';
import { supportRouter } from './routes/support';
import { accountListingsRouter } from './routes/account-listings';
import { sellerMarketplaceRouter } from './routes/seller-marketplace';
import { accountRouter } from './routes/account';
import { boostRouter } from './routes/boost';
import { nitroRouter } from './routes/nitro';
import { nitroCheckoutRouter } from './routes/boost-nitro-checkout';
import { boostAdsRouter } from './routes/boost-ads';
import { boostPricingRouter } from './routes/boost-pricing';
import { boostTikTokPaymentsRouter } from './routes/boost-tiktok-payments';
import { boostTikTokOAuthRouter } from './routes/boost-tiktok-oauth';
import { promoterRouter } from './routes/promoters';
import { youngPgRouter } from './routes/youngpg';
import { youngPgPurchaseRouter } from './routes/youngpg-purchases';
import { youngPgAdminRouter } from './routes/youngpg-admin';
import { youngPgRefundCheckerRouter } from './routes/youngpg-refund-checker';
import { supplierManagementRouter } from './routes/supplier-management';
import { developerApiRouter } from './routes/developer-api';
import { publicDeveloperApiRouter } from './routes/public-developer-api';
import { translationRouter } from './routes/translation';

import { registerProvider } from './providers';
import { smsPoolProvider } from './providers/smspool';
import { configureSocioWebhook } from './providers/sociosms';

const app = express();
const PORT = Number(process.env.PORT) || 8080;

registerProvider(smsPoolProvider);

app.use(
  helmet({
    contentSecurityPolicy: false
  })
);

const allowedOrigins = (process.env.ALLOWED_ORIGINS ?? '')
  .split(',')
  .map(origin => origin.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: allowedOrigins.length ? allowedOrigins : true,
    credentials: true
  })
);

app.use(
  '/v1/webhooks',
  express.raw({
    type: 'application/json',
    limit: '256kb'
  })
);

app.use(
  express.json({
    limit: '256kb'
  })
);


/* Safe request diagnostics: never log request bodies, query strings, auth headers or customer data. */
import { randomUUID } from 'crypto';
const diagnosticHits = new Map<string, { count: number; resetAt: number }>();
app.use((req, res, next) => {
  if (!req.path.startsWith('/v1/')) return next();
  const requestId = randomUUID();
  const startedAt = Date.now();
  res.setHeader('X-Clinzy-Request-Id', requestId);
  res.on('finish', () => {
    if (res.statusCode >= 400 || process.env.LOG_ALL_API_REQUESTS === 'true') {
      console.warn(JSON.stringify({
        level: res.statusCode >= 500 ? 'error' : 'warn',
        event: 'api_request',
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        durationMs: Date.now() - startedAt
      }));
    }
  });
  next();
});

app.post('/v1/client-diagnostics', (req, res) => {
  const now = Date.now();
  const key = String(req.ip || 'unknown');
  const current = diagnosticHits.get(key);
  if (current && current.resetAt > now && current.count >= 20) {
    return res.status(429).json({ error: 'DIAGNOSTICS_RATE_LIMITED' });
  }
  if (!current || current.resetAt <= now) diagnosticHits.set(key, { count: 1, resetAt: now + 60_000 });
  else current.count += 1;
  const allowedEvents = new Set(['javascript_error', 'unhandled_rejection', 'api_failure', 'resource_error']);
  const event = String(req.body?.event || '');
  if (!allowedEvents.has(event)) return res.status(400).json({ error: 'INVALID_DIAGNOSTIC_EVENT' });
  const safe = (value: unknown, max: number) => String(value ?? '').replace(/[\\r\\n\\t]/g, ' ').slice(0, max);
  console.warn(JSON.stringify({
    level: 'error',
    event: 'client_diagnostic',
    diagnosticType: event,
    message: safe(req.body?.message, 240),
    path: safe(req.body?.path, 120),
    source: safe(req.body?.source, 160),
    line: Number.isSafeInteger(req.body?.line) ? req.body.line : undefined,
    column: Number.isSafeInteger(req.body?.column) ? req.body.column : undefined,
    httpStatus: Number.isSafeInteger(req.body?.httpStatus) ? req.body.httpStatus : undefined,
    requestId: safe(req.body?.requestId, 80)
  }));
  return res.status(202).json({ success: true });
});

const publicDirectory = path.resolve(process.cwd(), 'public');

app.use(express.static(publicDirectory));

app.get('/', (req, res, next) => {
  res.sendFile(path.join(publicDirectory, 'index.html'), error => {
    if (error) next(error);
  });
});

app.use('/v1/auth', registrationRouter);
app.use('/v1/developer-api', developerApiRouter);
app.use('/v1/public-api', publicDeveloperApiRouter);
app.use('/v1/translation', translationRouter);
app.use('/v1/admin-recovery', adminRecoveryRouter);
app.use('/health', healthRouter);
app.use('/v1/countries', countriesRouter);
app.use('/v1/numbers', numbersRouter);
app.use('/v1/webhooks', webhooksRouter);
app.use('/v1/admin/provider-test', providerTestRouter);

app.use('/v1/rentals', rentalsRouter);
app.use('/v1/rentals', sociosmsMarketplaceRouter);

app.use('/v1/cron', refundCheckerRouter);
app.use('/v1/cron', youngPgRefundCheckerRouter);
app.use('/v1', supplierManagementRouter);

app.use('/v1/wallet', walletRouter);
app.use('/v1/payments', paymentsRouter);
app.use('/v1/support', supportRouter);
app.use('/v1/admin/account-listings', accountListingsRouter);
app.use('/v1/seller-marketplace', sellerMarketplaceRouter);
app.use('/v1/account', accountRouter);
app.use('/v1/boost', boostRouter);
app.use('/v1/boost/nitro', nitroRouter);
app.use('/v1/boost/nitro', nitroCheckoutRouter);
app.use('/v1/boost', boostAdsRouter);
app.use('/v1/boost', boostPricingRouter);
app.use('/v1/boost', boostTikTokPaymentsRouter);
app.use('/v1/boost/tiktok', boostTikTokOAuthRouter);
app.use('/v1/boost/promoters', promoterRouter);
app.use('/v1/accounts/admin', youngPgAdminRouter);
app.use('/v1/accounts', youngPgPurchaseRouter);
app.use('/v1/accounts', youngPgRouter);

app.use((req, res) => {
  res.status(404).json({
    error: 'NOT_FOUND',
    path: req.path
  });
});

const errorHandler: ErrorRequestHandler = (
  error,
  req,
  res,
  next
) => {
  console.error('CLINZY API error:', error);

  if (res.headersSent) {
    return next(error);
  }

  return res.status(500).json({
    error: 'INTERNAL_SERVER_ERROR'
  });
};

app.use(errorHandler);

if (process.env.SOCIOSMS_WEBHOOK_SECRET) {
  const baseUrl = (process.env.PUBLIC_API_URL || 'https://clinzy-api.onrender.com').replace(/\/$/, '');
  configureSocioWebhook(baseUrl + '/v1/webhooks/sociosms')
    .then(() => console.info('SocioSMS webhook registered with CLINZY.'))
    .catch(error => console.error('SocioSMS webhook registration failed:', error instanceof Error ? error.message : String(error)));
} else {
  console.warn('SocioSMS webhook not registered: SOCIOSMS_WEBHOOK_SECRET is not set.');
}
app.listen(PORT, () => {
  console.log(`CLINZY API running on port ${PORT}`);
  console.log(`Website directory: ${publicDirectory}`);
});
