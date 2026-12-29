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

// Read the saved OAuth flow, resolve its connected TikTok Ads account, then list advertisers.
boostAdsRouter.get('/admin/ads/accounts/tiktok', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const saved = await connections.doc('tiktokads').get();
    const savedData = saved.exists ? saved.data() : undefined;
    const flowId = typeof savedData?.connectionId === 'string' ? savedData.connectionId : '';

    if (!flowId) {
      return res.json({
        success: true,
        platform: 'tiktokads',
        connectionStatus: 'not_connected',
        connectedAccounts: [],
        accounts: [],
        message: 'No TikTok Ads authorization flow is saved yet. Connect TikTok Ads first.'
      });
    }

    const flow = await zernioRequest(`/connections/${encodeURIComponent(flowId)}`);
    const connectedAccountIds = Array.isArray(flow?.accountIds)
      ? flow.accountIds.filter((id: any) => typeof id === 'string')
      : [];
    const flowStatus = typeof flow?.status === 'string' ? flow.status : 'unknown';

    if (flowStatus !== 'connected' || !connectedAccountIds.length) {
      await connections.doc('tiktokads').set({
        status: flowStatus,
        lastAccountCheckAt: FieldValue.serverTimestamp()
      }, { merge: true });
      return res.json({
        success: true,
        platform: 'tiktokads',
        connectionStatus: flowStatus,
        connectedAccounts: [],
        accounts: [],
        message: flowStatus === 'connected'
          ? 'TikTok Ads authorization is connected, but Zernio did not return a TikTok Ads account ID.'
          : 'TikTok Ads authorization is not complete yet. Finish the secure Zernio authorization and refresh.'
      });
    }

    const accountResults = await Promise.all(connectedAccountIds.map(async (connectionId: string) => {
      const result = await zernioRequest(
        `/ad-accounts?connectionId=${encodeURIComponent(connectionId)}&platform=tiktok`
      );
      const rows = Array.isArray(result?.data) ? result.data
        : Array.isArray(result?.accounts) ? result.accounts
          : Array.isArray(result?.data?.accounts) ? result.data.accounts
            : [];
      return rows.map((advertiser: any) => ({
        id: advertiser?.id || advertiser?.platformAdAccountId,
        platformAdAccountId: advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id,
        name: advertiser?.name || advertiser?.displayName || advertiser?.accountName || advertiser?.advertiserName,
        currency: advertiser?.currency || advertiser?.currencyCode,
        status: advertiser?.status,
        zernioAccountId: connectionId
      }));
    }));

    const accountsFound = accountResults.flat().filter((account: any) => account.id || account.platformAdAccountId);
    await connections.doc('tiktokads').set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      status: 'connected',
      zernioAccountIds: connectedAccountIds,
      accountCount: accountsFound.length,
      lastAccountCheckAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      connectionStatus: 'connected',
      connectedAccounts: connectedAccountIds.map((id: string) => ({ id, platform: 'tiktokads', status: 'connected' })),
      accounts: accountsFound,
      message: accountsFound.length
        ? 'TikTok Ads is connected and advertiser accounts were retrieved.'
        : 'TikTok Ads is connected, but Zernio returned no advertiser accounts for this authorization. Check advertiser access in TikTok Ads Manager or Business Center.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: 'ZERNIO_AD_ACCOUNTS_READ_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage || error?.message
    });
  }
});
