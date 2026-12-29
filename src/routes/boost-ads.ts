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

function rowsFrom(payload: any): any[] | null {
  if (Array.isArray(payload)) return payload;
  const candidates = [
    payload?.accounts,
    payload?.data?.accounts,
    payload?.data,
    payload?.results,
    payload?.items
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate;
  }
  return null;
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
    const accountIds = Array.isArray(started?.accountIds) ? started.accountIds : [];
    const alreadyConnected = status === 'connected' || accountIds.length > 0;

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
      accountIds,
      startedBy: req.user!.uid,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      alreadyConnected,
      connectionId,
      accountIds,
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

// Resolve the OAuth flow ID to the actual tiktokads SocialAccount ID before listing advertisers.
// Zernio's v2 API distinguishes these IDs: /connections/{flowId} returns accountIds, and
// /ad-accounts?platform=tiktok&connectionId={socialAccountId} lists the advertiser accounts.
boostAdsRouter.get('/admin/ads/accounts/tiktok', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const saved = await connections.doc('tiktokads').get();
    const savedData = saved.exists ? saved.data() || {} : {};
    const flowId = typeof savedData.connectionId === 'string' ? savedData.connectionId : null;

    let socialAccountIds: string[] = [];
    let flowStatus: string | undefined;

    if (flowId) {
      const flow = await zernioRequest(`/connections/${encodeURIComponent(flowId)}`);
      flowStatus = typeof flow?.status === 'string' ? flow.status : undefined;
      if (Array.isArray(flow?.accountIds)) {
        socialAccountIds = flow.accountIds.filter((id: any) => typeof id === 'string');
      }
      // Persist the resolved IDs so later checks do not depend on the OAuth callback being revisited.
      await connections.doc('tiktokads').set({
        status: flowStatus || savedData.status || 'unknown',
        accountIds: socialAccountIds,
        lastConnectionCheckAt: FieldValue.serverTimestamp()
      }, { merge: true });
    }

    // Fallback for connections created before the flow ID was saved, or for profiles with
    // an already-connected tiktokads account.
    if (!socialAccountIds.length) {
      const listed = await zernioRequest(
        `/accounts?profileId=${encodeURIComponent(ZERNIO_PROFILE_ID)}&platform=tiktokads&status=connected`
      );
      const listedRows = rowsFrom(listed);
      if (listedRows) {
        socialAccountIds = listedRows
          .filter((account: any) => account && (!account.platform || account.platform === 'tiktokads'))
          .map((account: any) => account.id)
          .filter((id: any) => typeof id === 'string');
      }
    }

    if (!socialAccountIds.length) {
      return res.json({
        success: true,
        platform: 'tiktokads',
        connectionStatus: flowStatus || savedData.status || 'not_connected',
        connectedAccounts: [],
        accounts: [],
        diagnostic: flowId ? 'CONNECTION_HAS_NO_ACCOUNT_IDS' : 'NO_SAVED_CONNECTION_FLOW_ID',
        message: 'Zernio has not returned a tiktokads SocialAccount ID for this CLINZY profile. The advertiser lookup cannot run until the Ads OAuth connection resolves to an account.'
      });
    }

    const resolvedAccounts = await Promise.all(socialAccountIds.map(async (socialAccountId) => {
      const account = await zernioRequest(`/accounts/${encodeURIComponent(socialAccountId)}`);
      return {
        id: socialAccountId,
        platform: account?.platform || 'tiktokads',
        status: account?.status || 'connected'
      };
    }));

    const accountResults = await Promise.all(resolvedAccounts.map(async (account) => {
      const result = await zernioRequest(
        `/ad-accounts?platform=tiktok&connectionId=${encodeURIComponent(account.id)}`
      );
      const rows = rowsFrom(result);
      if (!rows) {
        const error = new Error('ZERNIO_AD_ACCOUNTS_RESPONSE_UNRECOGNIZED');
        (error as any).status = 502;
        (error as any).providerMessage = `Unexpected advertiser-list response shape; top-level keys: ${Object.keys(result || {}).join(',')}`;
        throw error;
      }
      return rows.map((advertiser: any) => ({
        id: advertiser?.id || advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id,
        platformAdAccountId: advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id || advertiser?.id,
        name: advertiser?.name || advertiser?.displayName || advertiser?.accountName || advertiser?.advertiserName,
        currency: advertiser?.currency || advertiser?.currencyCode,
        status: advertiser?.status,
        zernioAccountId: account.id
      }));
    }));

    const accountsFound = accountResults.flat().filter((account: any) => account.id || account.platformAdAccountId);
    await connections.doc('tiktokads').set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      status: 'connected',
      accountIds: socialAccountIds,
      zernioAccountIds: socialAccountIds,
      accountCount: accountsFound.length,
      lastAccountCheckAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      connectionStatus: 'connected',
      connectedAccounts: resolvedAccounts,
      accounts: accountsFound,
      message: accountsFound.length
        ? 'TikTok Ads is connected and advertiser accounts were retrieved.'
        : 'Zernio returned a valid but empty advertiser list for the connected TikTok Ads account. Check the TikTok Ads authorization and ask Zernio to refresh its advertiser cache if access was just granted.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: error?.message === 'ZERNIO_NOT_CONFIGURED' ? 'ZERNIO_NOT_CONFIGURED' : 'ZERNIO_AD_ACCOUNTS_READ_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage || error?.message
    });
  }
});
