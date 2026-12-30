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

    const services = rows.map((item: any) => ({
      service: item?.service ?? null,
      name: item?.name ?? null,
      type: item?.type ?? null,
      category: item?.category ?? null,
      rate: item?.rate ?? null,
      min: item?.min ?? null,
      max: item?.max ?? null,
      stock: item?.stock ?? item?.available ?? item?.quantity_available ?? null,
      refill: item?.refill ?? null,
      cancel: item?.cancel ?? null
    })).filter((item: any) => item.service !== null && item.name);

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

    const services = rows.map((item: any) => ({
      service: item?.service ?? null,
      name: item?.name ?? null,
      type: item?.type ?? null,
      category: item?.category ?? null,
      rate: item?.rate ?? null,
      min: item?.min ?? null,
      max: item?.max ?? null,
      refill: item?.refill ?? null,
      cancel: item?.cancel ?? null
    }));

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
