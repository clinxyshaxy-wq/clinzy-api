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

  const baseUrl = path.startsWith('/v1/') ? 'https://zernio.com/api' : ZERNIO_BASE;
  const response = await fetch(`${baseUrl}${path}`, {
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
    payload?.campaigns,
    payload?.businessCenters,
    payload?.data?.accounts,
    payload?.data?.campaigns,
    payload?.data?.businessCenters,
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

    // Run both independent read-only checks. Business Centers tells us whether the
    // connected TikTok Ads identity can see the user's Business Center, even when
    // Zernio's advertiser-list cache is empty.
    const checks = await Promise.all(resolvedAccounts.map(async (account) => {
      const [businessCentersResult, advertisersResult, targetedAdvertiserResult] = await Promise.allSettled([
        zernioRequest(`/v1/ads/business-centers?accountId=${encodeURIComponent(account.id)}`),
        zernioRequest(`/v1/ads/accounts?accountId=${encodeURIComponent(account.id)}&limit=500`),
        zernioRequest(`/v1/ads/accounts?accountId=${encodeURIComponent(account.id)}&adAccountId=7724694639194243124`)
      ]);

      const businessCentersPayload = businessCentersResult.status === 'fulfilled'
        ? businessCentersResult.value
        : null;
      const businessCenterRows = businessCentersPayload ? rowsFrom(businessCentersPayload) : null;
      const businessCenters = (businessCenterRows || []).map((center: any) => ({
        id: center?.bcId || center?.id || center?.businessCenterId || center?.business_center_id,
        name: center?.name || center?.displayName,
        advertiserCount: center?.advertiserCount ?? center?.advertiser_count
      }));

      if (advertisersResult.status === 'rejected') {
        throw advertisersResult.reason;
      }
      const advertiserRows = rowsFrom(advertisersResult.value);
      if (!advertiserRows) {
        const error = new Error('ZERNIO_AD_ACCOUNTS_RESPONSE_UNRECOGNIZED');
        (error as any).status = 502;
        (error as any).providerMessage = `Unexpected advertiser-list response shape; top-level keys: ${Object.keys(advertisersResult.value || {}).join(',')}`;
        throw error;
      }
      const advertisers = advertiserRows.map((advertiser: any) => ({
        id: advertiser?.id || advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id,
        platformAdAccountId: advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id || advertiser?.id,
        name: advertiser?.name || advertiser?.displayName || advertiser?.accountName || advertiser?.advertiserName,
        currency: advertiser?.currency || advertiser?.currencyCode,
        status: advertiser?.status,
        zernioAccountId: account.id
      }));
      const targetedRows = targetedAdvertiserResult.status === 'fulfilled' ? rowsFrom(targetedAdvertiserResult.value) : null;
      const targetedAdvertiserCheckError = targetedAdvertiserResult.status === 'rejected'
        ? ((targetedAdvertiserResult.reason as any)?.providerCode || (targetedAdvertiserResult.reason as any)?.providerMessage || 'TARGETED_ADVERTISER_LOOKUP_FAILED')
        : null;
      const targetedAdvertiser = (targetedRows || []).map((advertiser: any) => ({
        id: advertiser?.id || advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id,
        platformAdAccountId: advertiser?.platformAdAccountId || advertiser?.advertiserId || advertiser?.advertiser_id || advertiser?.id,
        name: advertiser?.name || advertiser?.displayName || advertiser?.accountName || advertiser?.advertiserName,
        currency: advertiser?.currency || advertiser?.currencyCode,
        status: advertiser?.status,
        zernioAccountId: account.id
      }));
      const businessCenterCheckError = businessCentersResult.status === 'rejected'
        ? ((businessCentersResult.reason as any)?.providerCode || (businessCentersResult.reason as any)?.providerMessage || 'BUSINESS_CENTERS_READ_FAILED')
        : null;
      return { advertisers, targetedAdvertiser, targetedAdvertiserCheckError, businessCenters, businessCenterCheckError };
    }));

    const businessCentersFound = checks.flatMap((check) => check.businessCenters);
    const targetedAdvertisersFound = checks.flatMap((check) => check.targetedAdvertiser || []);
    // Merge exact-ID lookup results into the normal advertiser collection. This keeps
    // an advertiser usable by the app even when Zernio's unfiltered list is stale/empty.
    const allAdvertiserRows = [
      ...checks.flatMap((check) => check.advertisers),
      ...targetedAdvertisersFound
    ].filter((account: any) => account.id || account.platformAdAccountId);
    const accountsByAdvertiserId = new Map<string, any>();
    for (const account of allAdvertiserRows) {
      const advertiserId = String(account.platformAdAccountId || account.id || '');
      if (advertiserId) accountsByAdvertiserId.set(advertiserId, account);
    }
    const accountsFound = Array.from(accountsByAdvertiserId.values());
    const targetedAdvertiserCheckErrors = checks.map((check) => check.targetedAdvertiserCheckError).filter(Boolean);
    const targetAdvertiserId = '7724694639194243124';
    const targetBusinessCenterId = '7724694538333388801';
    const targetAdvertiserFound = accountsFound.some((account: any) =>
      String(account.platformAdAccountId || account.id) === targetAdvertiserId
    ) || targetedAdvertisersFound.some((account: any) =>
      String(account.platformAdAccountId || account.id) === targetAdvertiserId
    );
    const targetBusinessCenterFound = businessCentersFound.some((center: any) =>
      String(center.id) === targetBusinessCenterId
    );
    const businessCenterCheckErrors = checks.map((check) => check.businessCenterCheckError).filter(Boolean);
    await connections.doc('tiktokads').set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      status: 'connected',
      accountIds: socialAccountIds,
      zernioAccountIds: socialAccountIds,
      accountCount: accountsFound.length,
      businessCenterCount: businessCentersFound.length,
      selectedAdvertiserId: accountsFound.some((account: any) => String(account.platformAdAccountId || account.id) === '7724694639194243124')
        ? '7724694639194243124'
        : null,
      lastAccountCheckAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.json({
      success: true,
      platform: 'tiktokads',
      connectionStatus: 'connected',
      connectedAccounts: resolvedAccounts,
      businessCenters: businessCentersFound,
      businessCenterCheckErrors,
      targetedAdvertiserCheckErrors,
      targetedAdvertiserMatches: targetedAdvertisersFound,
      accounts: accountsFound,
      selectedAdvertiserId: accountsFound.some((account: any) => String(account.platformAdAccountId || account.id) === '7724694639194243124')
        ? '7724694639194243124'
        : null,
      diagnostics: {
        expectedBusinessCenterId: targetBusinessCenterId,
        businessCenterVisible: targetBusinessCenterFound,
        expectedAdvertiserId: targetAdvertiserId,
        advertiserVisible: targetAdvertiserFound,
        advertiserCount: accountsFound.length,
        targetedAdvertiserMatchCount: targetedAdvertisersFound.length
      },
      message: accountsFound.length
        ? 'TikTok Ads advertiser accounts were retrieved. Exact-ID matches are included even if the unfiltered list is stale.'
        : targetBusinessCenterFound && targetedAdvertisersFound.length
          ? 'The targeted advertiser lookup found the expected advertiser, but the unfiltered list did not. The issue is with list filtering or response parsing.'
          : targetBusinessCenterFound
            ? 'Zernio can see the expected Business Center, but neither the full nor targeted advertiser lookup returned the expected advertiser. This points to advertiser-list access or cache synchronization.'
          : businessCenterCheckErrors.length
            ? 'The advertiser list is empty and Zernio could not complete the Business Center check. Review the Business Center check error before changing TikTok permissions.'
            : 'Zernio returned no visible Business Centers and no advertiser accounts for this connected TikTok Ads identity. This points to the TikTok Ads authorization or the wrong connected identity.'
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



// Read-only TikTok campaign report for the selected advertiser. This route only uses GET.
boostAdsRouter.get('/admin/ads/campaigns/tiktok', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const saved = await connections.doc('tiktokads').get();
    const savedData = saved.exists ? saved.data() || {} : {};
    const advertiserId = String(savedData.selectedAdvertiserId || '');
    const allowedAdvertiserId = '7724694639194243124';
    let socialAccountIds: string[] = Array.isArray(savedData.accountIds)
      ? savedData.accountIds.filter((id: any) => typeof id === 'string')
      : [];

    // Reconcile the saved connection before rejecting the report request. The advertiser
    // picker may have refreshed the provider account list while the locally cached
    // connection record still has an empty/stale accountIds or status field.
    if (!socialAccountIds.length && typeof savedData.connectionId === 'string' && savedData.connectionId) {
      const flow = await zernioRequest(`/connections/${encodeURIComponent(savedData.connectionId)}`);
      if (Array.isArray(flow?.accountIds)) {
        socialAccountIds = flow.accountIds.filter((id: any) => typeof id === 'string');
      }
      if (socialAccountIds.length) {
        await connections.doc('tiktokads').set({
          status: typeof flow?.status === 'string' ? flow.status : 'connected',
          accountIds: socialAccountIds,
          zernioAccountIds: socialAccountIds,
          lastConnectionCheckAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    }

    // Fallback to the connected TikTok Ads accounts on the CLINZY Zernio profile.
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
      if (socialAccountIds.length) {
        await connections.doc('tiktokads').set({
          status: 'connected',
          accountIds: socialAccountIds,
          zernioAccountIds: socialAccountIds,
          lastConnectionCheckAt: FieldValue.serverTimestamp()
        }, { merge: true });
      }
    }

    if (!socialAccountIds.length) {
      return res.status(409).json({
        error: 'TIKTOK_ADS_ACCOUNT_ID_MISSING',
        message: 'The TikTok Ads authorization exists, but Zernio has not returned its connected account ID yet. Refresh advertiser accounts to resync the connection.'
      });
    }
    if (advertiserId !== allowedAdvertiserId) {
      return res.status(409).json({
        error: 'TIKTOK_ADVERTISER_NOT_SELECTED',
        message: 'Select the verified Clinzy advertiser before loading campaigns.'
      });
    }

    const pages = await Promise.all(socialAccountIds.map(async (accountId: string) => {
      const query = new URLSearchParams({
        platform: 'tiktok',
        accountId,
        adAccountId: advertiserId,
        page: '1',
        limit: '100'
      });
      return zernioRequest(`/v1/ads/campaigns?${query.toString()}`);
    }));

    const campaignRows = pages.flatMap((payload: any) => rowsFrom(payload) || []);
    const campaigns = campaignRows.map((campaign: any) => ({
      id: campaign?.id || campaign?._id || campaign?.platformCampaignId || campaign?.campaignId || null,
      platformCampaignId: campaign?.platformCampaignId || campaign?.campaignId || campaign?.id || null,
      name: campaign?.name || campaign?.campaignName || 'Unnamed campaign',
      status: campaign?.status || campaign?.effectiveStatus || 'Status not supplied',
      objective: campaign?.objective || campaign?.goal || campaign?.campaignObjective || null,
      budget: campaign?.budget || (campaign?.budgetAmount != null ? {
        amount: campaign.budgetAmount,
        type: campaign.budgetType || null
      } : null),
      currency: campaign?.currency || campaign?.currencyCode || 'NGN',
      spend: campaign?.spend ?? campaign?.metrics?.spend ?? campaign?.insights?.spend ?? null,
      impressions: campaign?.impressions ?? campaign?.metrics?.impressions ?? campaign?.insights?.impressions ?? null,
      clicks: campaign?.clicks ?? campaign?.metrics?.clicks ?? campaign?.insights?.clicks ?? null,
      ctr: campaign?.ctr ?? campaign?.metrics?.ctr ?? campaign?.insights?.ctr ?? null,
      cpc: campaign?.cpc ?? campaign?.metrics?.cpc ?? campaign?.insights?.cpc ?? null,
      cpm: campaign?.cpm ?? campaign?.metrics?.cpm ?? campaign?.insights?.cpm ?? null,
      adCount: campaign?.adCount ?? null
    }));

    return res.json({
      success: true,
      platform: 'tiktok',
      advertiserId,
      campaignCount: campaigns.length,
      campaigns,
      readOnly: true,
      message: campaigns.length
        ? 'Existing TikTok campaigns retrieved. This report did not create or modify anything.'
        : 'Zernio returned no campaigns for this advertiser. This read-only check did not create or modify anything.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      error: 'TIKTOK_CAMPAIGN_REPORT_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage || error?.message
    });
  }
});

// Save the administrator's chosen TikTok advertiser. This only selects the account;
// it does not create, submit, or fund an advertising campaign.
boostAdsRouter.post('/admin/ads/accounts/tiktok/select', requireAuth, requireAdmin, async (req, res) => {
  try {
    const advertiserId = String(req.body?.advertiserId || '').trim();
    const allowedAdvertiserId = '7724694639194243124';
    if (advertiserId !== allowedAdvertiserId) {
      return res.status(400).json({ error: 'TIKTOK_ADVERTISER_NOT_ALLOWED', message: 'This advertiser has not been verified for CLINZY.' });
    }

    const connectionRef = connections.doc('tiktokads');
    const saved = await connectionRef.get();
    if (!saved.exists || saved.data()?.status !== 'connected') {
      return res.status(409).json({ error: 'TIKTOK_ADS_NOT_CONNECTED', message: 'Connect TikTok Ads before selecting an advertiser.' });
    }

    await connectionRef.set({
      selectedAdvertiserId: advertiserId,
      selectedAdvertiserAt: FieldValue.serverTimestamp(),
      selectedAdvertiserBy: req.user!.uid
    }, { merge: true });

    return res.json({
      success: true,
      selectedAdvertiserId: advertiserId,
      message: 'TikTok advertiser selected. No campaign was created and no money was spent.'
    });
  } catch (error: any) {
    return res.status(500).json({
      error: 'TIKTOK_ADVERTISER_SELECTION_FAILED',
      message: error?.message || 'Could not save the selected advertiser.'
    });
  }
});


// Customer-owned TikTok Ads authorization. Each customer's connection is isolated by Firebase UID.
const customerConnections = db.collection('zernio_boost_customer_connections');
const customerOrders = db.collection('boost_tiktok_ads_orders');

async function requirePaidCustomerOrder(uid: string, orderId: unknown) {
  const id = String(orderId || '').trim();
  if (!id || id.length > 128) throw Object.assign(new Error('TIKTOK_ADS_ORDER_REQUIRED'), { status: 400 });
  const ref = customerOrders.doc(id);
  const snap = await ref.get();
  if (!snap.exists || snap.data()?.userId !== uid) throw Object.assign(new Error('TIKTOK_ADS_ORDER_NOT_FOUND'), { status: 404 });
  const order = snap.data()!;
  if (order.paymentStatus !== 'paid') throw Object.assign(new Error('CLINZY_FEE_NOT_PAID'), { status: 402 });
  return { ref, order };
}

function cleanAdsText(value: unknown, max: number) {
  return String(value ?? '').trim().slice(0, max);
}

boostAdsRouter.post('/tiktok-ads/connect', requireAuth, async (req, res) => {
  try {
    await requirePaidCustomerOrder(req.user!.uid, req.body?.orderId);
    const started = await zernioRequest('/connections', {
      method: 'POST',
      body: JSON.stringify({
        platform: 'tiktokads',
        profileId: ZERNIO_PROFILE_ID,
        redirectUrl: ZERNIO_REDIRECT_URL
      })
    });
    const flowId = started?.id || started?.connectionId;
    if (!flowId || (!started?.authUrl && started?.status !== 'connected')) {
      throw Object.assign(new Error('ZERNIO_AUTH_URL_MISSING'), { status: 502 });
    }
    await customerConnections.doc(req.user!.uid).set({
      provider: 'zernio',
      platform: 'tiktokads',
      profileId: ZERNIO_PROFILE_ID,
      connectionId: String(flowId),
      status: started?.status || 'pending',
      accountIds: Array.isArray(started?.accountIds) ? started.accountIds : [],
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return res.json({
      success: true,
      connectionId: String(flowId),
      status: started?.status || 'pending',
      authUrl: started?.authUrl || null,
      message: "Authorize your own TikTok Ads account. CLINZY cannot access another customer's advertiser account."
    });
  } catch (error: any) {
    return res.status(Number(error?.status) || 502).json({
      error: error?.message || 'TIKTOK_ADS_CONNECTION_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage
    });
  }
});

boostAdsRouter.get('/tiktok-ads/accounts', requireAuth, async (req, res) => {
  try {
    const saved = await customerConnections.doc(req.user!.uid).get();
    if (!saved.exists || !saved.data()?.connectionId) {
      return res.status(409).json({ error: 'TIKTOK_ADS_NOT_CONNECTED', message: 'Connect your own TikTok Ads account first.' });
    }
    const data = saved.data()!;
    const flow = await zernioRequest('/connections/' + encodeURIComponent(String(data.connectionId)));
    const socialIds: string[] = Array.isArray(flow?.accountIds)
      ? flow.accountIds.filter((id: any) => typeof id === 'string')
      : [];
    if (!socialIds.length) {
      await customerConnections.doc(req.user!.uid).set({
        status: flow?.status || data.status || 'pending',
        lastCheckedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      return res.json({ success: true, status: flow?.status || data.status || 'pending', accounts: [] });
    }
    const accountLists = await Promise.all(socialIds.map(async (socialId: string) => {
      const result = await zernioRequest('/ad-accounts?platform=tiktok&connectionId=' + encodeURIComponent(socialId));
      return rowsFrom(result) || [];
    }));
    const accounts = accountLists.flat().map((item: any) => ({
      id: String(item?.id || ''),
      platformAdAccountId: String(item?.platformAdAccountId || item?.advertiserId || item?.advertiser_id || ''),
      name: item?.name || item?.displayName || item?.accountName || 'TikTok advertiser',
      currency: String(item?.currency || item?.currencyCode || '').toUpperCase(),
      status: item?.status || 'unknown',
      zernioAccountId: String(item?.connectionId || item?.accountId || socialIds[0])
    })).filter((item: any) => item.id && item.platformAdAccountId);
    await customerConnections.doc(req.user!.uid).set({
      status: 'connected',
      accountIds: socialIds,
      availableAdvertisers: accounts,
      lastCheckedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    return res.json({ success: true, status: 'connected', accounts });
  } catch (error: any) {
    return res.status(Number(error?.status) || 502).json({
      error: error?.message || 'TIKTOK_ADS_ACCOUNTS_FAILED',
      providerStatus: error?.providerStatus,
      providerCode: error?.providerCode,
      providerMessage: error?.providerMessage
    });
  }
});

boostAdsRouter.post('/tiktok-ads/select-account', requireAuth, async (req, res) => {
  try {
    const { ref, order } = await requirePaidCustomerOrder(req.user!.uid, req.body?.orderId);
    const advertiserId = cleanAdsText(req.body?.platformAdAccountId, 100);
    const zernioAccountId = cleanAdsText(req.body?.zernioAccountId, 100);
    if (!advertiserId || !zernioAccountId) return res.status(400).json({ error: 'TIKTOK_ADVERTISER_REQUIRED' });
    const saved = await customerConnections.doc(req.user!.uid).get();
    const available = saved.data()?.availableAdvertisers;
    const match = Array.isArray(available) ? available.find((a: any) =>
      String(a.platformAdAccountId) === advertiserId && String(a.zernioAccountId) === zernioAccountId
    ) : null;
    if (!match) return res.status(403).json({ error: 'TIKTOK_ADVERTISER_NOT_OWNED', message: 'Choose an advertiser returned by your own TikTok Ads connection.' });
    if (String(match.currency || '').toUpperCase() !== 'NGN') {
      return res.status(409).json({ error: 'TIKTOK_ADVERTISER_CURRENCY_UNSUPPORTED', currency: match.currency || 'unknown', message: 'This CLINZY checkout is priced in NGN. Select a TikTok advertiser account that bills in NGN; no currency conversion will be guessed.' });
    }
    await customerConnections.doc(req.user!.uid).set({
      selectedAdvertiser: match,
      selectedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    await ref.set({ selectedAdvertiserId: advertiserId, selectedAdvertiserCurrency: 'NGN', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    return res.json({ success: true, selectedAdvertiser: match, orderId: ref.id, budgetNaira: order.tiktokBudgetNaira });
  } catch (error: any) {
    return res.status(Number(error?.status) || 500).json({ error: error?.message || 'TIKTOK_ADVERTISER_SELECTION_FAILED' });
  }
});
