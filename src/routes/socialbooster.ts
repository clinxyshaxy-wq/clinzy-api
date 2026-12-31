import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const socialBoosterRouter = Router();

const API_URL = 'https://www.socialbooster.net.ng/api/v2';
const MAX_PAGE_SIZE = 100;

async function callSocialBooster(action: 'services' | 'balance', apiKey: string) {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(20000)
  });

  const responseText = await response.text();
  let data: any = null;
  try { data = responseText ? JSON.parse(responseText) : null; } catch { data = null; }
  if (!response.ok) {
    const providerCode = typeof data?.code === 'string' ? data.code : '';
    const providerMessage = typeof data?.message === 'string'
      ? data.message
      : typeof data?.error === 'string' ? data.error : '';
    const detail = [providerCode, providerMessage].filter(Boolean).join(': ').slice(0, 240);
    throw new Error(`Social Booster ${action} request failed (HTTP ${response.status})${detail ? ` — ${detail}` : ''}.`);
  }
  if (!data || (typeof data === 'object' && !Array.isArray(data) && data.error)) {
    throw new Error(
      typeof data?.error === 'string'
        ? data.error
        : `Social Booster returned an invalid ${action} response.`
    );
  }
  return data;
}

function extractServices(raw: any): any[] {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.services)) return raw.services;
  if (Array.isArray(raw?.data)) return raw.data;
  return [];
}

function classifySupplierService(item: any) {
  const text = [item?.name, item?.type, item?.category, item?.description]
    .filter(Boolean).join(' ').toLowerCase();
  const metricTerms = /\b(likes?|followers?|views?|plays?|streams?|members?|subscribers?|comments?|reactions?|watch[ -]?time|impressions?)\b/i;
  const creativeTerms = /\b(content creation|video editing|graphic design|thumbnail|ugc|user generated content|creator|influencer|campaign feedback|content review)\b/i;
  const sharingTerms = /\b(sharing|share|promotion|promotional|shoutout|sponsored post)\b/i;
  if (metricTerms.test(text)) {
    return {
      reviewCategory: 'Engagement metrics',
      listingDecision: 'excluded_pending_compliance_review',
      reviewReason: 'Supplier-listed metric delivery is not eligible for automatic publication. CLINZY requires genuine, platform-compliant creator activity.'
    };
  }
  if (creativeTerms.test(text)) {
    return {
      reviewCategory: 'Content & creator services',
      listingDecision: 'manual_review_required',
      reviewReason: 'Potentially suitable only after checking the actual deliverable, provider identity, rights, and platform rules.'
    };
  }
  if (sharingTerms.test(text)) {
    return {
      reviewCategory: 'Promotion & sharing',
      listingDecision: 'manual_review_required',
      reviewReason: 'Review audience relevance, permission, disclosure, and anti-spam safeguards before listing.'
    };
  }
  return {
    reviewCategory: 'Other / unclassified',
    listingDecision: 'manual_review_required',
    reviewReason: 'The service description is not sufficient to establish a compliant customer deliverable.'
  };
}

function resolveRateUnit(item: any): { divisor: number; label: string } | null {
  const candidates = [item?.rate_unit, item?.rateUnit, item?.quantity_unit, item?.quantityUnit, item?.rate_per, item?.ratePer, item?.unit];
  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isFinite(candidate) && candidate > 0) {
      return { divisor: candidate, label: 'per ' + candidate.toLocaleString('en-US') };
    }
    if (typeof candidate !== 'string') continue;
    const value = candidate.toLowerCase().replace(/,/g, '').trim();
    const match = new RegExp('(?:per|each|/)\\s*(\\d+(?:\\.\\d+)?)').exec(value);
    if (match) {
      const divisor = Number(match[1]);
      if (Number.isFinite(divisor) && divisor > 0) return { divisor, label: 'per ' + divisor.toLocaleString('en-US') };
    }
    if (value === 'unit' || value === 'each' || value === 'per unit' || value === 'per 1') return { divisor: 1, label: 'per 1' };
  }
  return null;
}

function safeService(item: any) {
  const explicitRateUnit = resolveRateUnit(item);
  // Social Booster's returned NGN catalogue rates use the supplier's per-1,000 convention.
  // Prefer an explicit unit when supplied; otherwise apply that established catalogue unit
  // only when this individual service has a real numeric rate and NGN currency.
  const hasNumericRate = item?.rate !== null && item?.rate !== undefined && String(item.rate).trim() !== '' && Number.isFinite(Number(item.rate)) && Number(item.rate) > 0;
  const hasNgnRateCurrency = String(item?.currency ?? item?.rate_currency ?? item?.rateCurrency ?? '').trim().toUpperCase() === 'NGN';
  const rateUnit = explicitRateUnit ?? (hasNumericRate && hasNgnRateCurrency ? { divisor: 1000, label: 'per 1,000' } : null);
  return {
    service: item?.service ?? item?.id ?? null,
    name: String(item?.name ?? 'Unnamed service').slice(0, 180),
    type: String(item?.type ?? '').slice(0, 100),
    category: String(item?.category ?? '').slice(0, 160),
    platform: String(item?.platform ?? '').slice(0, 80),
    description: String(item?.description ?? '').slice(0, 500),
    rate: item?.rate ?? null,
    // Trust only a currency explicitly attached to this individual service rate.
    rateCurrency: item?.currency ?? item?.rate_currency ?? item?.rateCurrency ?? null,
    rateUnit,
    min: item?.min ?? null,
    max: item?.max ?? null,
    refill: item?.refill ?? null,
    cancel: item?.cancel ?? null,
    ...classifySupplierService(item)
  };
}

function normalizePlatformToken(value: unknown): string {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const PLATFORM_ALIASES: Record<string, string[]> = {
  Instagram: ['instagram', 'insta', 'ig'],
  TikTok: ['tiktok', 'tik tok'],
  Facebook: ['facebook', 'fb'],
  YouTube: ['youtube', 'you tube', 'yt'],
  Telegram: ['telegram', 'tg'],
  X: ['twitter', 'x twitter', 'twitter x'],
  Snapchat: ['snapchat', 'snap'],
  LinkedIn: ['linkedin', 'linked in'],
  Reddit: ['reddit'],
  WhatsApp: ['whatsapp', 'whats app'],
  Google: ['google'],
  Discord: ['discord'],
  Microsoft: ['microsoft'],
  Apple: ['apple'],
  Pinterest: ['pinterest'],
  Audiomack: ['audiomack', 'audio mack']
};

function platformMentions(value: unknown): string[] {
  const normalized = normalizePlatformToken(value);
  if (!normalized) return [];
  const words = new Set(normalized.split(/\s+/));
  const matches: string[] = [];
  for (const [platform, aliases] of Object.entries(PLATFORM_ALIASES)) {
    const found = aliases.some(alias => {
      const aliasWords = alias.split(' ');
      if (aliasWords.length === 1) return words.has(aliasWords[0]);
      return (' ' + normalized + ' ').includes(' ' + alias + ' ');
    });
    if (found) matches.push(platform);
  }
  return matches;
}

function resolveSupplierPlatform(item: any): string | null {
  const explicitValue = normalizePlatformToken(item?.platform);
  const exactPlatform = Object.keys(PLATFORM_ALIASES).find(key =>
    key.toLowerCase() === explicitValue || PLATFORM_ALIASES[key].includes(explicitValue)
  );
  if (exactPlatform) return exactPlatform;
  const explicit = platformMentions(item?.platform);
  if (explicit.length === 1) return explicit[0];
  if (explicit.length > 1) return null;
  const identityMatches = [
    ...platformMentions(item?.name),
    ...platformMentions(item?.type),
    ...platformMentions(item?.category)
  ];
  const uniqueIdentity = [...new Set(identityMatches)];
  if (uniqueIdentity.length === 1) return uniqueIdentity[0];
  if (uniqueIdentity.length > 1) return null;
  // Use the description only as a last resort, and only when it names
  // exactly one supported platform. Conflicting mentions stay in More.
  const descriptionMatches = [...new Set(platformMentions(item?.description))];
  if (descriptionMatches.length === 1) return descriptionMatches[0];
  return null;
}

function serviceMatchesPlatform(item: any, platform: string): boolean {
  const target = platform.trim().toLowerCase();
  const resolved = resolveSupplierPlatform(item);
  if (target === 'all') return true;
  if (target === 'other' || target === 'more') return resolved === null;
  const canonical = Object.keys(PLATFORM_ALIASES).find(key =>
    key.toLowerCase() === target || PLATFORM_ALIASES[key].includes(target)
  );
  return Boolean(canonical && resolved === canonical);
}

function getApiKey(res: any): string | null {
  const apiKey = String(process.env.SOCIALBOOSTER_API_KEY || '').trim();
  if (!apiKey) {
    res.status(503).json({
      success: false,
      error: 'SOCIALBOOSTER_NOT_CONFIGURED',
      message: 'SOCIALBOOSTER_API_KEY is not configured on the API service.'
    });
    return null;
  }
  return apiKey;
}

// Import the live supplier catalogue into a private review collection. Imported entries
// are never customer-visible and never orderable until separately reviewed and approved.
socialBoosterRouter.post('/admin/socialbooster/sync', requireAuth, requireAdmin, async (_req, res) => {
  const apiKey = getApiKey(res);
  if (!apiKey) return;
  try {
    const raw = await callSocialBooster('services', apiKey);
    const items = extractServices(raw);
    const collection = db.collection('socialbooster_imports');
    let imported = 0;
    let skipped = 0;
    // Use bounded Firestore batches for large supplier catalogues.
    for (let offset = 0; offset < items.length; offset += 250) {
      const batch = db.batch();
      let batchWrites = 0;
      for (const item of items.slice(offset, offset + 250)) {
        const safe = safeService(item);
        const supplierId = String(safe.service ?? '').trim();
        if (!supplierId) { skipped++; continue; }
        const docId = supplierId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
        if (!docId) { skipped++; continue; }
        batch.set(collection.doc(docId), {
          ...safe, supplierId, source: 'socialbooster',
          importedAt: FieldValue.serverTimestamp(),
          customerVisible: false, orderingEnabled: false
        }, { merge: true });
        batchWrites++;
      }
      if (batchWrites) {
        await batch.commit();
        imported += batchWrites;
      }
    }
    return res.json({ success: true, supplierServices: items.length, imported, skipped, customerVisible: 0, orderingEnabled: false,
      message: 'Supplier services synced to the private admin review catalogue. Nothing was published or ordered.' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Could not sync supplier services.';
    console.error('SOCIALBOOSTER SYNC FAILED:', message);
    return res.status(502).json({ success: false, error: 'SOCIALBOOSTER_SYNC_FAILED', message });
  }
});

// Customer-facing live supplier directory for the Boost Social Account page.
// This is a read-only availability view: supplier listings are not checkout-ready services.
socialBoosterRouter.get('/socialbooster/catalog', requireAuth, async (req, res) => {
  const apiKey = getApiKey(res);
  if (!apiKey) return;
  try {
    const raw = await callSocialBooster('services', apiKey);
    const all = extractServices(raw);
    const platform = String(req.query.platform || 'all').trim().slice(0, 40);
    const filtered = all.filter(item => serviceMatchesPlatform(item, platform));
    const requestedPage = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '40'), 10) || 40;
    const limit = Math.min(60, Math.max(1, requestedLimit));
    const pageCount = Math.max(1, Math.ceil(filtered.length / limit));
    const page = Math.min(requestedPage, pageCount);
    const services = filtered.slice((page - 1) * limit, page * limit).map(item => {
      const safe = safeService(item);
      return {
        id: String(safe.service ?? ''),
        name: safe.name,
        platform: resolveSupplierPlatform(item) || 'Other',
        type: safe.type,
        category: safe.category,
        description: safe.description,
        supplierRate: Number.isFinite(Number(safe.rate)) ? Number(safe.rate) : null,
        supplierRateCurrency: safe.rateCurrency ? String(safe.rateCurrency).toUpperCase() : null,
        supplierRateCurrencyConfirmed: Boolean(safe.rateCurrency),
        supplierRateDivisor: safe.rateUnit?.divisor ?? null,
        supplierRateUnit: safe.rateUnit?.label ?? null,
        supplierRateUnitConfirmed: Boolean(safe.rateUnit),
        minimum: safe.min,
        maximum: safe.max,
        refill: safe.refill,
        cancel: safe.cancel,
        reviewCategory: safe.reviewCategory,
        listingDecision: safe.listingDecision,
        orderingEnabled: false,
        checkoutMessage: 'Supplier listing only. Customer checkout is locked until the service is independently verified and approved.'
      };
    });
    return res.json({
      success: true, checkedAt: new Date().toISOString(), platform,
      totalServices: all.length, filteredCount: filtered.length,
      page, pageSize: limit, pageCount, services, orderingEnabled: false,
      message: 'Live supplier listings only. Checkout is not enabled for these entries.'
    });
  } catch (error) {
    return res.status(502).json({
      success: false, error: 'SOCIALBOOSTER_CUSTOMER_CATALOGUE_FAILED',
      message: error instanceof Error ? error.message : 'Could not load available supplier services.'
    });
  }
});

// Read-only, paginated supplier catalogue for admin review. No orders are placed.
socialBoosterRouter.get('/admin/socialbooster/services', requireAuth, requireAdmin, async (req, res) => {
  const apiKey = getApiKey(res);
  if (!apiKey) return;
  try {
    const raw = await callSocialBooster('services', apiKey);
    const allServices = extractServices(raw);
    const platform = String(req.query.platform || 'all').trim().slice(0, 40);
    const filtered = allServices.filter(item => serviceMatchesPlatform(item, platform));
    const requestedPage = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
    const requestedLimit = Number.parseInt(String(req.query.limit || '50'), 10) || 50;
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, requestedLimit));
    const pageCount = Math.max(1, Math.ceil(filtered.length / limit));
    const page = Math.min(requestedPage, pageCount);
    const start = (page - 1) * limit;
    return res.json({
      success: true,
      checkedAt: new Date().toISOString(),
      platform,
      totalServices: allServices.length,
      filteredCount: filtered.length,
      page,
      pageSize: limit,
      pageCount,
      services: filtered.slice(start, start + limit).map(safeService),
      reviewSummary: {
        excludedPendingReview: filtered.filter(item => classifySupplierService(item).listingDecision === 'excluded_pending_compliance_review').length,
        manualReviewRequired: filtered.filter(item => classifySupplierService(item).listingDecision === 'manual_review_required').length,
        customerPublishable: 0
      },
      orderingEnabled: false,
      message: 'Live supplier catalogue only. This endpoint does not place orders or charge customers.'
    });
  } catch (error) {
    return res.status(502).json({
      success: false,
      error: 'SOCIALBOOSTER_CATALOGUE_FAILED',
      message: error instanceof Error ? error.message : 'Could not load the supplier catalogue.'
    });
  }
});

// Admin-only raw supplier response inspector. Returns only explicitly requested service IDs;
// sensitive credential-like fields are redacted before the response leaves the server.
function redactSupplierSecrets(value: any): any {
  if (Array.isArray(value)) return value.map(redactSupplierSecrets);
  if (!value || typeof value !== 'object') return value;
  const output: Record<string, any> = {};
  for (const [key, child] of Object.entries(value)) {
    if (/(api.?key|access.?token|refresh.?token|secret|password|authorization|bearer)/i.test(key)) {
      output[key] = '[REDACTED]';
    } else {
      output[key] = redactSupplierSecrets(child);
    }
  }
  return output;
}

socialBoosterRouter.get('/admin/socialbooster/raw-services', requireAuth, requireAdmin, async (req, res) => {
  const apiKey = getApiKey(res);
  if (!apiKey) return;
  const requestedIds = String(req.query.ids || '').split(',').map(value => value.trim()).filter(Boolean).slice(0, 20);
  if (!requestedIds.length) {
    return res.status(400).json({ success: false, error: 'SERVICE_IDS_REQUIRED', message: 'Provide one or more supplier service IDs in the ids query parameter.' });
  }
  try {
    const raw = await callSocialBooster('services', apiKey);
    const all = extractServices(raw);
    const wanted = new Set(requestedIds);
    const matches = all.filter((item: any) => {
      const id = String(item?.service ?? item?.id ?? '').trim();
      return wanted.has(id);
    });
    return res.json({
      success: true,
      checkedAt: new Date().toISOString(),
      requestedIds,
      matchedCount: matches.length,
      unmatchedIds: requestedIds.filter(id => !matches.some((item: any) => String(item?.service ?? item?.id ?? '').trim() === id)),
      services: matches.map(redactSupplierSecrets),
      message: 'Raw supplier service fields for admin inspection only. Credentials are redacted; no orders or wallet changes occur.'
    });
  } catch (error) {
    return res.status(502).json({ success: false, error: 'SOCIALBOOSTER_RAW_INSPECT_FAILED', message: error instanceof Error ? error.message : 'Could not inspect supplier services.' });
  }
});

socialBoosterRouter.get('/admin/socialbooster/diagnostics', requireAuth, requireAdmin, async (_req, res) => {
  const apiKey = getApiKey(res);
  if (!apiKey) return;

  const [servicesResult, balanceResult] = await Promise.allSettled([
    callSocialBooster('services', apiKey),
    callSocialBooster('balance', apiKey)
  ]);

  const errors: string[] = [];
  const rawServices = servicesResult.status === 'fulfilled' ? servicesResult.value : null;
  const balance = balanceResult.status === 'fulfilled' ? balanceResult.value : null;

  if (servicesResult.status === 'rejected') {
    errors.push(servicesResult.reason instanceof Error ? servicesResult.reason.message : 'Service catalogue request failed.');
  }
  if (balanceResult.status === 'rejected') {
    errors.push(balanceResult.reason instanceof Error ? balanceResult.reason.message : 'Wallet balance request failed.');
  }

  const list = extractServices(rawServices);
  const tiktokMatches = list.filter((item: any) => serviceMatchesPlatform(item, 'TikTok'));
  const tiktokServices = tiktokMatches.slice(0, 100).map(safeService);

  const balanceValue = balance && typeof balance === 'object' ? balance.balance ?? null : null;
  const balanceCurrency = balance && typeof balance === 'object'
    ? String(balance.currency ?? 'NOT_RETURNED').toUpperCase()
    : 'NOT_RETURNED';

  return res.json({
    success: errors.length === 0,
    checkedAt: new Date().toISOString(),
    endpoint: API_URL,
    serviceCatalogueLoaded: servicesResult.status === 'fulfilled',
    serviceCount: list.length,
    tiktokServiceCount: tiktokMatches.length,
    tiktokServicesReturned: tiktokServices.length,
    tiktokServices,
    balanceLoaded: balanceResult.status === 'fulfilled',
    supplierBalance: balanceValue,
    supplierCurrency: balanceCurrency,
    isNairaBalance: balanceCurrency === 'NGN',
    errors
  });
});
