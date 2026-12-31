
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

const publicDirectory = path.resolve(process.cwd(), 'public');

app.use(express.static(publicDirectory));

app.get('/', (req, res, next) => {
  res.sendFile(path.join(publicDirectory, 'index.html'), error => {
    if (error) next(error);
  });
});

app.use('/v1/auth', registrationRouter);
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
