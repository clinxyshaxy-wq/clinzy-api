import { Router } from 'express';

export const healthRouter = Router();

const keyStatus = (name: string) =>
  process.env[name]?.trim() ? 'key_configured' : 'missing_key';

healthRouter.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'CLINZY API',
    version: '2.0.0',
    mode: 'supplier-integrated',
    providers: ['SocioSMS', 'Nitro', 'YoungPG Media', 'Zernio'],
    providerStatus: {
      sociosms: keyStatus('SOCIOSMS_API_KEY'),
      nitro: keyStatus('NITRO_API_KEY'),
      youngpg: keyStatus('YOUNGPG_API_KEY'),
      zernio: keyStatus('ZERNIO_API_KEY'),
      smspool: 'legacy_admin_diagnostics_only',
      bereal: 'legacy_admin_diagnostics_only'
    }
  });
});
