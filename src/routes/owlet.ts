import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const owletRouter = Router();

const OWLET_API_URL = 'https://theowlet.com/api/v2';

async function owletRequest(action: 'balance' | 'services') {
  const key = process.env.OWLET_API_KEY;
  if (!key) {
    throw Object.assign(new Error('OWLET_NOT_CONFIGURED'), { status: 503 });
  }

  const response = await fetch(OWLET_API_URL, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ key, action }),
    signal: AbortSignal.timeout(20000)
  });

  const raw = await response.text();
  let payload: any;
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error('OWLET_INVALID_RESPONSE'), { status: 502 });
  }

  if (!response.ok) {
    throw Object.assign(new Error('OWLET_REQUEST_FAILED'), {
      status: response.status >= 500 ? 502 : 502,
      providerStatus: response.status
    });
  }

  // Do not return the provider's raw response or credentials to the browser.
  if (payload?.error || payload?.success === false) {
    throw Object.assign(new Error('OWLET_PROVIDER_REJECTED_REQUEST'), {
      status: 502,
      providerMessage: typeof payload?.message === 'string' ? payload.message.slice(0, 240) : undefined
    });
  }

  return payload;
}

function withOwletMarkup(item: any) {
  const supplierRate = Number(item?.rate);
  const validRate = Number.isFinite(supplierRate) && supplierRate > 0;
  return {
    service: item?.service ?? null,
    name: item?.name ?? null,
    type: item?.type ?? null,
    category: item?.category ?? null,
    rate: item?.rate ?? null,
    supplierRate: validRate ? supplierRate : null,
    customerRate: validRate ? Math.round(supplierRate * 1.2 * 100) / 100 : null,
    markupPercent: 20,
    rateUnitVerified: false,
    min: item?.min ?? null,
    max: item?.max ?? null,
    stock: item?.stock ?? item?.available ?? item?.quantity_available ?? null,
    refill: item?.refill ?? null,
    cancel: item?.cancel ?? null
  };
}

// Read-only supplier diagnostics. Both routes are restricted to CLINZY admins.
// No supplier orders, refills, cancellations, or wallet movements are performed here.
// Customer-facing, read-only supplier catalogue. No ordering or wallet actions.
owletRouter.get('/owlet/catalog', requireAuth, async (_req, res) => {
  try {
    const servicesPayload = await owletRequest('services');
    const rows = Array.isArray(servicesPayload) ? servicesPayload
      : Array.isArray(servicesPayload?.services) ? servicesPayload.services
      : Array.isArray(servicesPayload?.data) ? servicesPayload.data
      : Array.isArray(servicesPayload?.data?.services) ? servicesPayload.data.services
      : null;

    if (!rows) {
      return res.status(502).json({
        success: false,
        error: 'OWLET_SERVICES_RESPONSE_UNRECOGNIZED',
        message: 'Owlet did not return a recognizable services list.'
      });
    }

    let currency: string | null = null;
    try {
      const balancePayload = await owletRequest('balance');
      const rawCurrency = balancePayload?.currency ?? balancePayload?.data?.currency;
      if (typeof rawCurrency === 'string' && rawCurrency.trim()) currency = rawCurrency.trim().toUpperCase();
    } catch {
      // Service discovery remains useful even when the optional balance lookup is unavailable.
    }

    const services = rows.map(withOwletMarkup)
      .filter((item: any) => item.service !== null && item.name);

    return res.json({
      success: true,
      provider: 'owlet',
      currency,
      count: services.length,
      services,
      readOnly: true,
      stockNote: 'A stock count is shown only when Owlet supplies one; otherwise the service is listed without an invented quantity.'
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      error: error?.message || 'OWLET_CATALOG_FAILED',
      providerStatus: error?.providerStatus,
      providerMessage: error?.providerMessage
    });
  }
});


/**
 * Read-only live quote check. Owlet's API documentation does not define the
 * rate unit, so per-1,000 is explicitly an unverified assumption. This route
 * never submits an order or moves money.
 */
owletRouter.get('/owlet/quote/:serviceId', requireAuth, async (req, res) => {
  const serviceId = String(req.params.serviceId || '').trim();
  const quantity = Number(req.query.quantity);
  if (!/^\d+$/.test(serviceId) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100000000) {
    return res.status(400).json({ success: false, error: 'INVALID_OWLET_QUOTE_INPUT' });
  }
  try {
    const [servicesPayload, balancePayload] = await Promise.all([owletRequest('services'), owletRequest('balance')]);
    const rows = Array.isArray(servicesPayload) ? servicesPayload
      : Array.isArray(servicesPayload?.services) ? servicesPayload.services
      : Array.isArray(servicesPayload?.data) ? servicesPayload.data
      : Array.isArray(servicesPayload?.data?.services) ? servicesPayload.data.services : null;
    if (!rows) return res.status(502).json({ success: false, error: 'OWLET_SERVICES_RESPONSE_UNRECOGNIZED' });
    const raw = rows.find((item: any) => String(item?.service ?? '') === serviceId);
    if (!raw) return res.status(404).json({ success: false, error: 'OWLET_SERVICE_NOT_FOUND' });
    const rawCurrency = balancePayload?.currency ?? balancePayload?.data?.currency;
    const currency = typeof rawCurrency === 'string' ? rawCurrency.trim().toUpperCase() : null;
    const rate = Number(raw?.rate), min = Number(raw?.min), max = Number(raw?.max);
    if (currency !== 'NGN' || !Number.isFinite(rate) || rate <= 0 ||
        !Number.isSafeInteger(min) || min < 1 || !Number.isSafeInteger(max) || max < min) {
      return res.status(409).json({ success: false, error: 'OWLET_RATE_NOT_READY_FOR_NGN_QUOTE',
        serviceId, currency, rate: raw?.rate ?? null, rateUnitVerified: false, checkoutEnabled: false });
    }
    if (quantity < min || quantity > max) {
      return res.status(400).json({ success: false, error: 'OWLET_QUANTITY_OUT_OF_RANGE', min, max });
    }
    const customerRate = Math.round(rate * 1.2 * 100) / 100;
    const totalNaira = Math.round(customerRate * quantity / 1000 * 100) / 100;
    return res.json({
      success: true, provider: 'owlet',
      service: { service: raw.service, name: raw.name ?? null, type: raw.type ?? null,
        category: raw.category ?? null, rate: raw.rate, min: raw.min, max: raw.max,
        stock: raw.stock ?? raw.available ?? raw.quantity_available ?? null,
        refill: raw.refill ?? null, cancel: raw.cancel ?? null },
      currency, quantity, supplierRate: rate, customerRate, totalNaira, markupPercent: 20,
      rateBasis: 'per_1000_assumption', rateUnitVerified: false,
      stockCountConfirmed: raw.stock != null || raw.available != null || raw.quantity_available != null,
      checkoutEnabled: false, quoteOnly: true, checkedAt: new Date().toISOString()
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({ success: false, error: error?.message || 'OWLET_LIVE_QUOTE_FAILED',
      providerStatus: error?.providerStatus });
  }
});

owletRouter.get('/admin/suppliers/owlet/balance', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const payload = await owletRequest('balance');
    const balance = payload?.balance ?? payload?.data?.balance;
    const currency = payload?.currency ?? payload?.data?.currency ?? null;

    if (balance === undefined || balance === null) {
      return res.status(502).json({
        success: false,
        error: 'OWLET_BALANCE_FIELD_MISSING',
        message: 'Owlet responded, but did not provide a recognizable balance field.'
      });
    }

    return res.json({
      success: true,
      provider: 'owlet',
      balance,
      currency: typeof currency === 'string' ? currency.toUpperCase() : null,
      readOnly: true
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      error: error?.message || 'OWLET_BALANCE_CHECK_FAILED',
      providerStatus: error?.providerStatus,
      providerMessage: error?.providerMessage
    });
  }
});

owletRouter.get('/admin/suppliers/owlet/services', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const payload = await owletRequest('services');
    const rows = Array.isArray(payload) ? payload
      : Array.isArray(payload?.services) ? payload.services
      : Array.isArray(payload?.data) ? payload.data
      : Array.isArray(payload?.data?.services) ? payload.data.services
      : null;

    if (!rows) {
      return res.status(502).json({
        success: false,
        error: 'OWLET_SERVICES_RESPONSE_UNRECOGNIZED',
        message: 'Owlet responded, but its services list was not in the expected format.'
      });
    }

    const services = rows.map(withOwletMarkup);

    return res.json({
      success: true,
      provider: 'owlet',
      count: services.length,
      services,
      readOnly: true
    });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    return res.status(status).json({
      success: false,
      error: error?.message || 'OWLET_SERVICES_CHECK_FAILED',
      providerStatus: error?.providerStatus,
      providerMessage: error?.providerMessage
    });
  }
});
