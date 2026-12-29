import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const boostAdsRouter = Router();

const ZERNIO_BASE = 'https://api.zernio.com/v2';
const ZERNIO_PROFILE_ID = '6b338d691ff6c97cbe90c112';
const connections = db.collection('zernio_boost_connections');

async function zernioRequest(path: string, init: RequestInit = {}) {
  const apiKey = process.env.ZERNIO_API_KEY;
  if (!apiKey) {
    const error = new Error('ZERNIO_NOT_CONFIGURED');
    (error as any).status = 503;
    throw error;
  }

  const response = await fetch(`${ZERNIO_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {})
    }
  });

  const raw = await response.text();
  let data: any = {};
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: 'Invalid response from advertising provider' }; }

  if (!response.ok) {
    const error = new Error('ZERNIO_REQUEST_FAILED');
    (error as any).status = response.status >= 500 ? 502 : response.status;
    (error as any).providerStatus = response.status;
    throw error;
  }
  return data;
}

// Start TikTok Ads OAuth. This endpoint does not create campaigns or spend money.
boostAdsRouter.post('/admin/ads/connect/tiktok', requireAuth, requireAdmin, async (req, res) => {
  try {
    const started = await zernioRequest('/connections', {
      method: 'POST',
      body: JSON.stringify({
        platform: 'tiktokads',
        profileId: ZERNIO_PROFILE_ID
      })
    });

    if (!started?.id || !started?.authUrl) {
      return res.status(502).json({ error: 'ZERNIO_CONNECTION_RESPONSE_INCOMPLETE' });
    }

    await connections.doc(String(started.id)).set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      connectionId: String(started.id),
      status: String(started.status || 'awaiting_authorization'),
      startedBy: req.user!.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      status: String(started.status || 'awaiting_authorization'),
      authUrl: String(started.authUrl),
      connectionId: String(started.id),
      message: 'Approve the TikTok Ads connection in the secure Zernio window. No campaign will be created.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: error?.message === 'ZERNIO_NOT_CONFIGURED' ? 'ZERNIO_NOT_CONFIGURED' : 'ZERNIO_CONNECTION_FAILED',
      providerStatus: error?.providerStatus
    });
  }
});

// Check the result of the TikTok Ads OAuth flow.
boostAdsRouter.get('/admin/ads/connections/:connectionId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const connectionId = String(req.params.connectionId || '').trim();
    if (!/^[a-zA-Z0-9_-]{8,128}$/.test(connectionId)) {
      return res.status(400).json({ error: 'INVALID_CONNECTION_ID' });
    }

    const ref = connections.doc(connectionId);
    const saved = await ref.get();
    if (!saved.exists) return res.status(404).json({ error: 'ZERNIO_CONNECTION_NOT_FOUND' });

    const result = await zernioRequest(`/connections/${encodeURIComponent(connectionId)}`);
    const status = String(result?.status || 'unknown');
    const accountIds = Array.isArray(result?.accountIds) ? result.accountIds.map(String) : [];

    await ref.set({
      status,
      accountIds,
      providerErrorCode: result?.error?.code || null,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      status,
      accountIds,
      error: result?.error ? { code: result.error.code, message: result.error.message } : undefined
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: 'ZERNIO_CONNECTION_STATUS_FAILED',
      providerStatus: error?.providerStatus
    });
  }
});
