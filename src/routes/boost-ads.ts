import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const boostAdsRouter = Router();

const ZERNIO_BASE = 'https://zernio.com/api/v1';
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
  try { data = raw ? JSON.parse(raw) : {}; } catch { data = {}; }

  if (!response.ok) {
    const error = new Error('ZERNIO_REQUEST_FAILED');
    (error as any).status = response.status >= 500 ? 502 : response.status;
    (error as any).providerStatus = response.status;
    (error as any).providerCode = typeof data?.code === 'string' ? data.code : undefined;
    (error as any).providerMessage = typeof data?.error === 'string' ? data.error : (typeof data?.message === 'string' ? data.message : undefined);
    throw error;
  }
  return data;
}

// Start TikTok Ads OAuth. This only requests an authorization URL.
boostAdsRouter.post('/admin/ads/connect/tiktok', requireAuth, requireAdmin, async (req, res) => {
  try {
    const started = await zernioRequest(`/connect/tiktok/ads?profileId=${encodeURIComponent(ZERNIO_PROFILE_ID)}`);

    if (!started?.alreadyConnected && !started?.authUrl) {
      return res.status(502).json({ error: 'ZERNIO_AUTH_URL_MISSING' });
    }

    await connections.doc('tiktokads').set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      status: started?.alreadyConnected ? 'connected' : 'awaiting_authorization',
      state: started?.state || null,
      accountId: started?.accountId || null,
      startedBy: req.user!.uid,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      alreadyConnected: Boolean(started?.alreadyConnected),
      accountId: started?.accountId || null,
      ...(started?.authUrl ? { authUrl: started.authUrl } : {}),
      state: started?.state || null,
      message: started?.alreadyConnected
        ? 'TikTok Ads is already connected. No campaign will be created.'
        : 'Approve the TikTok Ads connection in the secure Zernio window. No campaign will be created.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: error?.message === 'ZERNIO_NOT_CONFIGURED' ? 'ZERNIO_NOT_CONFIGURED' : 'ZERNIO_CONNECTION_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage
    });
  }
});

// Read-only check for connected TikTok advertiser accounts.
boostAdsRouter.get('/admin/ads/accounts/tiktok', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const result = await zernioRequest('/ads/accounts?platform=tiktok');
    const accounts = Array.isArray(result?.adAccounts)
      ? result.adAccounts
      : Array.isArray(result?.accounts)
        ? result.accounts
        : Array.isArray(result)
          ? result
          : [];

    await connections.doc('tiktokads').set({
      lastAccountCheckAt: FieldValue.serverTimestamp(),
      accountCount: accounts.length
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      accounts: accounts.map((account: any) => ({
        id: account?.id,
        platformAdAccountId: account?.platformAdAccountId,
        name: account?.name,
        currency: account?.currency,
        status: account?.status
      }))
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: 'ZERNIO_AD_ACCOUNTS_READ_FAILED',
      providerStatus: error?.providerStatus
    });
  }
});
