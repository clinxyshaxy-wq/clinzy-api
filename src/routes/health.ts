
import { Router } from 'express';
import { getProviderIds } from '../providers';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  const providers = getProviderIds();

  const sociosmsConfigured = Boolean(
    process.env.SOCIOSMS_API_KEY?.trim()
  );

  if (sociosmsConfigured && !providers.includes('sociosms')) {
    providers.push('sociosms');
  }

  res.json({
    ok: true,
    service: 'CLINZY API',
    version: '1.0.0',
    mode: 'provider-configured',
    providers,
    providerStatus: {
      smspool: providers.includes('smspool')
        ? 'registered'
        : 'not_registered',
      sociosms: sociosmsConfigured
        ? 'configured_not_live_verified'
        : 'not_configured'
    }
  });
});
