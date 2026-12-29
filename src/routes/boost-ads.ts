import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const boostAdsRouter = Router();

const ZERNIO_BASE = 'https://api.zernio.com/v2';
const ZERNIO_PROFILE_ID = '6b338d691ff6c97cbe90c112';
const ZERNIO_REDIRECT_URL = 'https://clinzy-api.onrender.com/';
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
    const providerError = data?.error && typeof data.error === 'object' ? data.error : data;
    const error = new Error('ZERNIO_REQUEST_FAILED');
    (error as any).status = response.status >= 500 ? 502 : response.status;
    (error as any).providerStatus = response.status;
    (error as any).providerCode = typeof providerError?.code === 'string' ? providerError.code : undefined;
    (error as any).providerMessage = typeof providerError?.message === 'string'
      ? providerError.message
      : (typeof data?.message === 'string' ? data.message : undefined);
    throw error;
  }
  return data;
}

// Start TikTok Ads OAuth using Zernio API v2. This does not create or fund a campaign.
boostAdsRouter.post('/admin/ads/connect/tiktok', requireAuth, requireAdmin, async (req, res) => {
  try {
    const started = await zernioRequest('/connections', {
      method: 'POST',
      body: JSON.stringify({
        platform: 'tiktokads',
        profileId: ZERNIO_PROFILE_ID,
        redirectUrl: ZERNIO_REDIRECT_URL
      })
    });

    const connectionId = started?.id || started?.connectionId || null;
    const status = typeof started?.status === 'string' ? started.status : 'unknown';
    const alreadyConnected = status === 'connected' || (Array.isArray(started?.accountIds) && started.accountIds.length > 0);

    if (!alreadyConnected && !started?.authUrl) {
      const error = new Error('ZERNIO_AUTH_URL_MISSING');
      (error as any).status = 502;
      throw error;
    }

    await connections.doc('tiktokads').set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      connectionId,
      status: alreadyConnected ? 'connected' : status,
      accountIds: Array.isArray(started?.accountIds) ? started.accountIds : [],
      startedBy: req.user!.uid,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      alreadyConnected,
      connectionId,
      accountIds: Array.isArray(started?.accountIds) ? started.accountIds : [],
      ...(started?.authUrl ? { authUrl: started.authUrl } : {}),
      status,
      message: alreadyConnected
        ? 'TikTok Ads is already connected. No campaign will be created.'
        : 'Approve the TikTok Ads connection in the secure Zernio window. No campaign will be created.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: error?.message === 'ZERNIO_NOT_CONFIGURED' ? 'ZERNIO_NOT_CONFIGURED' : 'ZERNIO_CONNECTION_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage || (error?.message === 'ZERNIO_AUTH_URL_MISSING' ? 'Zernio did not return an authorization URL.' : undefined)
    });
  }
});

// Verify the saved OAuth flow, then list advertisers for each connected tiktokads account.
boostAdsRouter.get('/admin/ads/accounts/tiktok', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const saved = await connections.doc('tiktokads').get();
    const savedData = saved.exists ? saved.data() || {} : {};
    const flowId = typeof savedData.connectionId === 'string' ? savedData.connectionId : '';

    if (!flowId) {
      return res.json({
        success: true,
        platform: 'tiktokads',
        connectionStatus: 'not_started',
        accounts: [],
        message: 'Start TikTok Ads authorization first.'
      });
    }

    const flow = await zernioRequest(`/connections/${encodeURIComponent(flowId)}`);
    const connectionStatus = typeof flow?.status === 'string' ? flow.status : 'unknown';
    const connectedAccountIds = Array.isArray(flow?.accountIds)
      ? flow.accountIds.filter((id: unknown) => typeof id === 'string' && id.length > 0)
      : [];

    await connections.doc('tiktokads').set({
      status: connectionStatus,
      accountIds: connectedAccountIds,
      lastAccountCheckAt: FieldValue.serverTimestamp()
    }, { merge: true });

    if (connectionStatus !== 'connected' || connectedAccountIds.length === 0) {
      return res.json({
        success: true,
        platform: 'tiktokads',
        connectionStatus,
        accounts: [],
        message: connectionStatus === 'awaiting_authorization'
          ? 'TikTok authorization is still waiting for approval.'
          : connectionStatus === 'failed'
            ? 'TikTok authorization failed. Start a fresh connection.'
            : connectionStatus === 'expired'
              ? 'TikTok authorization expired. Start a fresh connection.'
              : 'TikTok has not returned a connected advertiser account yet.'
      });
    }

    const accountResults = await Promise.all(connectedAccountIds.map(async (accountId: string) => {
      const result = await zernioRequest(
        `/ad-accounts?platform=tiktok&connectionId=${encodeURIComponent(accountId)}`
      );
      const rows = Array.isArray(result?.adAccounts) ? result.adAccounts
        : Array.isArray(result?.accounts) ? result.accounts
          : Array.isArray(result?.data) ? result.data
            : [];
      return rows;
    }));

    const accounts = accountResults.flat().map((account: any) => ({
      id: account?.id,
      platformAdAccountId: account?.platformAdAccountId || account?.advertiserId || account?.advertiser_id,
      name: account?.name || account?.displayName || account?.accountName || account?.advertiserName,
      currency: account?.currency || account?.currencyCode,
      status: account?.status
    }));

    await connections.doc('tiktokads').set({
      status: 'connected',
      accountIds: connectedAccountIds,
      accountCount: accounts.length,
      lastAccountCheckAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      connectionStatus: 'connected',
      accounts,
      message: accounts.length
        ? 'TikTok Ads authorization is connected and advertiser accounts were retrieved.'
        : 'TikTok Ads is connected, but Zernio returned no advertiser accounts for this connection.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: 'ZERNIO_AD_ACCOUNTS_READ_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage
    });
  }
});
