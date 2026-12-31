import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const socialBoosterRouter = Router();

const API_URL = 'https://socialbooster.net.ng/api/v2';

async function callSocialBooster(action: 'services' | 'balance', apiKey: string) {
  const response = await fetch(API_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json'
    },
    body: JSON.stringify({ action }),
    signal: AbortSignal.timeout(15000)
  });

  const data: any = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(`Social Booster ${action} request failed (HTTP ${response.status}).`);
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

socialBoosterRouter.get('/admin/socialbooster/diagnostics', requireAuth, requireAdmin, async (_req, res) => {
  const apiKey = String(process.env.SOCIALBOOSTER_API_KEY || '').trim();
  if (!apiKey) {
    return res.status(503).json({
      success: false,
      error: 'SOCIALBOOSTER_NOT_CONFIGURED',
      message: 'SOCIALBOOSTER_API_KEY is not configured on the API service.'
    });
  }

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

  const list = Array.isArray(rawServices)
    ? rawServices
    : Array.isArray(rawServices?.services)
      ? rawServices.services
      : [];

  const tiktokServices = list
    .filter((item: any) => /tiktok/i.test([
      item?.name, item?.category, item?.platform, item?.description
    ].filter(Boolean).join(' ')))
    .slice(0, 300)
    .map((item: any) => ({
      service: item?.service ?? item?.id ?? null,
      name: String(item?.name ?? 'Unnamed service').slice(0, 180),
      type: String(item?.type ?? '').slice(0, 100),
      category: String(item?.category ?? '').slice(0, 160),
      rate: item?.rate ?? null,
      min: item?.min ?? null,
      max: item?.max ?? null,
      refill: item?.refill ?? null,
      cancel: item?.cancel ?? null
    }));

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
    tiktokServiceCount: tiktokServices.length,
    tiktokServices,
    balanceLoaded: balanceResult.status === 'fulfilled',
    supplierBalance: balanceValue,
    supplierCurrency: balanceCurrency,
    isNairaBalance: balanceCurrency === 'NGN',
    errors
  });
});
