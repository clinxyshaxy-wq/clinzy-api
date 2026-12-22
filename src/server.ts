
import dotenv from 'dotenv';
dotenv.config();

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

import { registerProvider } from './providers';
import { smsPoolProvider } from './providers/smspool';

const app = express();

registerProvider(smsPoolProvider);

app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
        "'self'",
        "'unsafe-inline'",
        "https://www.gstatic.com"
      ],
      styleSrc: ["'self'", "'unsafe-inline'"],
      connectSrc: [
        "'self'",
        "https://identitytoolkit.googleapis.com",
        "https://securetoken.googleapis.com",
        "https://www.googleapis.com"
      ],
      imgSrc: ["'self'", "data:"],
      fontSrc: ["'self'", "data:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'none'"]
    }
  }
}));

app.use(cors({
  origin: process.env.ALLOWED_ORIGINS?.split(',').map(x => x.trim()) ?? false
}));

app.use('/v1/webhooks', express.raw({
  type: 'application/json',
  limit: '256kb'
}));

app.use(express.json({ limit: '256kb' }));

app.use(express.static(path.join(__dirname, 'public')));

app.use('/health', healthRouter);
app.use('/v1/countries', countriesRouter);
app.use('/v1/numbers', numbersRouter);
app.use('/v1/webhooks', webhooksRouter);
app.use('/v1/provider-test', providerTestRouter);
app.use('/v1/rentals', rentalsRouter);
app.use('/v1/wallet', walletRouter);

app.use((_req, res) =>
  res.status(404).json({ error: 'NOT_FOUND' })
);

const errors: ErrorRequestHandler = (err: any, _req, res, _next) => {
  const status = Number(err?.status) || 500;

  if (status >= 500) console.error('CLINZY API error:', err);

  res.status(status).json({
    error: status >= 500
      ? 'INTERNAL_SERVER_ERROR'
      : err.message || 'REQUEST_FAILED'
  });
};

app.use(errors);

const port = Number(process.env.PORT || 8080);

app.listen(port, () =>
  console.log(`CLINZY API listening on port ${port}`)
);
