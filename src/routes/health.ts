import { Router } from 'express';
import { getProviderIds } from '../providers';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const providers = getProviderIds();

  res.json({
    ok: true,
    service: 'CLINZY API',
    version: '2.0.0',
    mode: 'provider-configured',
    providers,
    providerStatus: {
      smspool: providers.includes('smspool')
        ? 'registered'
        : 'not_registered',

      bereal: process.env.BEREAL_API_KEY?.trim()
        ? 'configured'
        : 'not_configured'
    }
  });
});
