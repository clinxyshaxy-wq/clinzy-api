import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const socialBoosterRouter = Router();

const API_URL = (process.env.SOCIALBOOSTER_API_URL || 'https://socialbooster.net.ng/api/v2').trim();

async function socialBoosterRequest(action: 'services' | 'balance') {
  const apiKey = process.env.SOCIALBOOSTER_API_KEY;
  if (!apiKey) {
    const error = new Error('SOCIALBOOSTER_NOT_CONFIGURED');
    (error as any).status = 503;
    throw error;
  }

  const response = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(15000)
  });

  const raw = await response.text();
  let data: any;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    const error = new Error('SOCIALBOOSTER_INVALID_RESPONSE');
    (error as any).status = 502;
    throw error;
  }

  if (!response.ok) {
    const error = new Error('SOCIALBOOSTER_REQUEST_FAILED');
    (error as any).status = response.status >= 500 ? 502 : response.status;
    (error as any).providerStatus = response.status;
    throw error;
  }

  return data;
}

// Read-only supplier checks. Order creation is deliberately not exposed until
// customer payment, pricing, idempotency and fulfilment handling are implemented.
socialBoosterRouter.get('/admin/socialbooster/services', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const data = await socialBoosterRequest('services');
    return res.json({ success: true, provider: 'socialbooster', action: 'services', data });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: error?.message === 'SOCIALBOOSTER_NOT_CONFIGURED'
        ? 'SOCIALBOOSTER_NOT_CONFIGURED'
        : error?.message === 'SOCIALBOOSTER_INVALID_RESPONSE'
          ? 'SOCIALBOOSTER_INVALID_RESPONSE'
          : 'SOCIALBOOSTER_REQUEST_FAILED',
      providerStatus: error?.providerStatus
    });
  }
});

socialBoosterRouter.get('/admin/socialbooster/balance', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const data = await socialBoosterRequest('balance');
    return res.json({ success: true, provider: 'socialbooster', action: 'balance', data });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: error?.message === 'SOCIALBOOSTER_NOT_CONFIGURED'
        ? 'SOCIALBOOSTER_NOT_CONFIGURED'
        : error?.message === 'SOCIALBOOSTER_INVALID_RESPONSE'
          ? 'SOCIALBOOSTER_INVALID_RESPONSE'
          : 'SOCIALBOOSTER_REQUEST_FAILED',
      providerStatus: error?.providerStatus
    });
  }
});
