
import { Router } from 'express';
import { getProviderIds } from '../providers';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const providers = getProviderIds();
  const connected = providers.includes('smspool');

  res.json({
    ok: true,
    service: 'CLINZY API',
    version: '1.0.0',
    mode: connected ? 'provider-registered' : 'provider-not-connected',
    providers
  });
});
