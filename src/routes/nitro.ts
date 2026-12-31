import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const nitroRouter = Router();

const NITRO_API_URL = 'https://nitro.ng/api/v2';
const MARKUP_PERCENT = 20;
const CACHE_TTL_MS = 60_000;

type NitroService = {
  service: number | string;
  name?: string;
  type?: string;
  category?: string;
  rate?: string | number;
  min?: number | string;
  max?: number | string;
  refill?: boolean;
  cancel?: boolean;
  description?: string;
  country?: string | null;
  pick?: boolean;
  tier?: string;
  refill_window?: string;
};

let catalogueCache: { expiresAt: number; services: any[]; checkedAt: string } | null = null;

function safeText(value: unknown, max = 500): string {
  return String(value ?? '').trim().slice(0, max);
}

nitroRouter.get('/catalog', requireAuth, requireAdmin, async (_req, res) => {
  const apiKey = process.env.NITRO_API_KEY?.trim();
  if (!apiKey) {
    return res.status(503).json({
      success: false,
      error: 'NITRO_API_KEY_MISSING',
      message: 'Add NITRO_API_KEY to the Render environment.'
    });
  }

  if (catalogueCache && catalogueCache.expiresAt > Date.now()) {
    return res.json({
      success: true,
      provider: 'Nitro',
      currency: 'NGN',
      markupPercent: MARKUP_PERCENT,
      checkedAt: catalogueCache.checkedAt,
      cached: true,
      serviceCount: catalogueCache.services.length,
      services: catalogueCache.services
    });
  }

  try {
    const body = new URLSearchParams({ key: apiKey, action: 'services' });
    const response = await fetch(NITRO_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(20_000)
    });

    const raw = await response.text();
    if (!response.ok) {
      return res.status(502).json({
        success: false,
        error: 'NITRO_UPSTREAM_HTTP_ERROR',
        upstreamStatus: response.status
      });
    }

    let payload: any;
    try {
      payload = JSON.parse(raw);
    } catch {
      return res.status(502).json({
        success: false,
        error: 'NITRO_INVALID_RESPONSE',
        message: 'Nitro returned a response that was not valid JSON.'
      });
    }

    if (!Array.isArray(payload)) {
      const upstreamError = safeText(payload?.error ?? payload?.message, 180);
      return res.status(502).json({
        success: false,
        error: 'NITRO_CATALOGUE_FAILED',
        message: upstreamError || 'Nitro did not return a service catalogue.'
      });
    }

    const services = (payload as NitroService[]).map(item => {
      const rate = Number(item?.rate);
      const min = Number(item?.min);
      const max = Number(item?.max);
      const validRate = Number.isFinite(rate) && rate > 0;
      return {
        supplier: 'Nitro',
        supplierServiceId: safeText(item?.service, 40),
        name: safeText(item?.name, 220),
        platform: safeText(item?.category, 80),
        category: safeText(item?.category, 80),
        type: safeText(item?.type, 80),
        supplierRatePer1000Naira: validRate ? rate : null,
        customerRatePer1000Naira: validRate
          ? Math.ceil(rate * (1 + MARKUP_PERCENT / 100) * 100) / 100
          : null,
        min: Number.isFinite(min) && min > 0 ? min : null,
        max: Number.isFinite(max) && max > 0 ? max : null,
        refill: item?.refill === true,
        cancel: item?.cancel === true,
        description: safeText(item?.description, 2000),
        country: safeText(item?.country, 12) || null,
        featured: item?.pick === true,
        tier: safeText(item?.tier, 60),
        refillWindow: safeText(item?.refill_window, 80),
        priceStatus: validRate ? 'available' : 'missing'
      };
    }).filter(item => item.supplierServiceId && item.name);

    const checkedAt = new Date().toISOString();
    catalogueCache = { expiresAt: Date.now() + CACHE_TTL_MS, services, checkedAt };

    return res.json({
      success: true,
      provider: 'Nitro',
      currency: 'NGN',
      rateUnit: 'per_1000',
      markupPercent: MARKUP_PERCENT,
      checkedAt,
      cached: false,
      serviceCount: services.length,
      missingRateCount: services.filter(item => item.priceStatus === 'missing').length,
      services
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown upstream error';
    console.error('NITRO CATALOGUE ERROR:', message);
    return res.status(502).json({
      success: false,
      error: 'NITRO_CONNECTION_FAILED',
      message: message.slice(0, 180)
    });
  }
});
