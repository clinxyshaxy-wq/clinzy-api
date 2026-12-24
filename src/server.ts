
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
import { walletRouter } from './routes/wallet';
import { paymentsRouter } from './routes/payments';
import { registrationRouter } from './routes/registration';

import { registerProvider } from './providers';
import { smsPoolProvider } from './providers/smspool';

const app = express();
const PORT = Number(process.env.PORT) || 8080;

// Register SMS provider
registerProvider(smsPoolProvider);

// Security headers
app.use(
  helmet({
    contentSecurityPolicy: false
  })
);

// CORS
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

// Preserve raw request body for webhook verification
app.use(
  '/v1/webhooks',
  express.raw({
    type: 'application/json',
    limit: '256kb'
  })
);

// JSON request parser
app.use(
  express.json({
    limit: '256kb'
  })
);

// Website files
const publicDirectory = path.resolve(process.cwd(), 'public');

app.use(express.static(publicDirectory));

// Website homepage
app.get('/', (req, res, next) => {
  res.sendFile(path.join(publicDirectory, 'index.html'), error => {
    if (error) next(error);
  });
});

// Customer registration
app.use('/v1/auth', registrationRouter);

// Health
app.use('/health', healthRouter);

// Countries
app.use('/v1/countries', countriesRouter);

// Numbers
app.use('/v1/numbers', numbersRouter);

// Webhooks
app.use('/v1/webhooks', webhooksRouter);

// Provider testing
app.use('/v1/admin/provider-test', providerTestRouter);

// Rentals
app.use('/v1/rentals', rentalsRouter);

// Wallet
app.use('/v1/wallet', walletRouter);

// Payments
app.use('/v1/payments', paymentsRouter);

// 404 handler
app.use((req, res) => {
  res.status(404).json({
    error: 'NOT_FOUND',
    path: req.path
  });
});

// Error handler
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

// Start server
app.listen(PORT, () => {
  console.log(`CLINZY API running on port ${PORT}`);
  console.log(`Website directory: ${publicDirectory}`);
});
