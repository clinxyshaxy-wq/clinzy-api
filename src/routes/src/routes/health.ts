import { Router } from 'express';

export const healthRouter = Router();

healthRouter.get('/', (_req, res) => {
  res.json({
    ok: true,
    service: 'CLINZY API',
    version: '1.0.0',
    mode: 'provider-not-connected'
  });
});
