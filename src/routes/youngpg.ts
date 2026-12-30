import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const youngPgRouter = Router();
youngPgRouter.use(requireAuth);

const BASE_URL = 'https://youngpgmedia.com.ng/api/v1';

function getKey(): string {
  return String(process.env.YOUNGPG_API_KEY ?? '').trim();
}

async function youngPgRequest(path: string, init: RequestInit = {}) {
  const key = getKey();
  if (!key) {
    const error = new Error('YOUNGPG_NOT_CONFIGURED');
    (error as any).status = 503;
    throw error;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'X-API-Key': key,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    },
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.json().catch(() => null) as any;
  if (!response.ok || body?.success === false) {
    const error = new Error(String(body?.message ?? 'YOUNGPG_UPSTREAM_ERROR'));
    (error as any).status = response.status || 502;
    throw error;
  }
  return body;
}

youngPgRouter.get('/categories', async (_req, res) => {
  try {
    const result = await youngPgRequest('/categories');
    return res.json({ success: true, data: result?.data ?? [] });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG could not return its catalogue right now.'
    });
  }
});

youngPgRouter.get('/categories/:id/subcategories', async (req, res) => {
  try {
    const id = String(req.params.id ?? '').trim();
    if (!id || id.length > 120) return res.status(400).json({ success: false, error: 'INVALID_CATEGORY_ID' });
    const result = await youngPgRequest(`/categories/${encodeURIComponent(id)}/subcategories`);
    return res.json({ success: true, data: result?.data ?? [] });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG could not return app subcategories right now.'
    });
  }
});

youngPgRouter.get('/listings', async (req, res) => {
  try {
    const params = new URLSearchParams();
    const allowed = ['category_id', 'subcategory_id', 'search', 'sort', 'direction', 'per_page', 'page'];
    for (const key of allowed) {
      const value = String(req.query[key] ?? '').trim();
      if (!value) continue;
      if (key === 'per_page') params.set(key, String(Math.min(100, Math.max(1, Number(value) || 20))));
      else if (key === 'page') params.set(key, String(Math.max(1, Number(value) || 1)));
      else params.set(key, value.slice(0, 120));
    }
    if (!params.has('per_page')) params.set('per_page', '100');
    if (!params.has('page')) params.set('page', '1');
    const result = await youngPgRequest(`/listings?${params.toString()}`);
    return res.json({ success: true, data: result?.data ?? [], meta: result?.meta ?? null });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG could not return account listings right now.'
    });
  }
});


youngPgRouter.get('/admin/catalog-diagnostics', requireAdmin, async (_req, res) => {
  let stage = 'categories';
  try {
    const categoryResult = await youngPgRequest('/categories');
    const categoryData = categoryResult?.data;
    const categories = Array.isArray(categoryData)
      ? categoryData
      : Array.isArray(categoryData?.data) ? categoryData.data
      : Array.isArray(categoryData?.categories) ? categoryData.categories
      : [];
    let listingResult: any = null;
    let listings: any[] = [];
    let listingError: { status: number; code: string } | null = null;
    const categoryProbes: Record<string, any> = {};
    for (const probeId of ['1', '2', '37']) {
      try {
        const probeResult = await youngPgRequest('/listings?category_id=' + probeId + '&per_page=100&page=1');
        const probeData = probeResult?.data;
        const probeRows = Array.isArray(probeData) ? probeData
          : Array.isArray(probeData?.data) ? probeData.data
          : Array.isArray(probeData?.listings) ? probeData.listings : [];
        const stockValues = probeRows.map((item: any) => Number(item?.available_stock)).filter((value: number) => Number.isFinite(value) && value >= 0);
        categoryProbes[probeId] = {
          returned: probeRows.length,
          meta: probeResult?.meta ?? probeData?.meta ?? null,
          stockFieldPresent: probeRows.some((item: any) => item?.available_stock !== undefined && item?.available_stock !== null),
          stockTotalOnPage: stockValues.reduce((sum: number, value: number) => sum + value, 0),
          sampleFields: Object.keys(probeRows[0] ?? {}).slice(0, 40)
        };
      } catch (error) {
        const status = Number((error as any)?.status) || 502;
        categoryProbes[probeId] = { returned: 0, error: status === 401 || status === 403 ? 'SUPPLIER_AUTH_REJECTED' : status === 422 ? 'LISTING_QUERY_REJECTED' : status === 429 ? 'SUPPLIER_RATE_LIMITED' : status >= 500 ? 'SUPPLIER_SERVER_ERROR' : 'LISTINGS_REQUEST_FAILED', status };
      }
    }

    if (categories.length) {
      const firstCategory = categories[0];
      const categoryId = String(firstCategory?.id ?? firstCategory?.category_id ?? firstCategory?.slug ?? '').trim();
      if (categoryId) {
        stage = 'category_listings';
        try {
          listingResult = await youngPgRequest('/listings?category_id=' + encodeURIComponent(categoryId) + '&per_page=100&page=1');
          const listingData = listingResult?.data;
          listings = Array.isArray(listingData) ? listingData
            : Array.isArray(listingData?.data) ? listingData.data
            : Array.isArray(listingData?.listings) ? listingData.listings : [];
        } catch (error) {
          const status = Number((error as any)?.status) || 502;
          listingError = { status, code: status === 401 || status === 403 ? 'SUPPLIER_AUTH_REJECTED' : status === 422 ? 'LISTING_QUERY_REJECTED' : status === 429 ? 'SUPPLIER_RATE_LIMITED' : status >= 500 ? 'SUPPLIER_SERVER_ERROR' : 'LISTINGS_REQUEST_FAILED' };
        }
      }
    }

    const samples = listings.slice(0, 12).map((item: any) => {
      const safe: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(item ?? {})) {
        if (/price|stock|quantity|available|count|amount/i.test(key) &&
            (typeof value === 'number' || (typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value)))) safe[key] = value;
      }
      return {
        title: String(item?.title ?? item?.name ?? item?.slug ?? 'Unnamed listing').slice(0, 120),
        keys: Object.keys(item ?? {}).slice(0, 80),
        numericCommercialFields: safe
      };
    });

    return res.json({
      success: true,
      checkedAt: new Date().toISOString(),
      categoryCount: categories.length,
      categories: categories.slice(0, 100).map((item: any) => ({
        id: item?.id ?? item?.category_id ?? item?.slug ?? null,
        name: String(item?.name ?? item?.title ?? item?.slug ?? 'Unnamed category').slice(0, 120)
      })),
      listingPage: {
        requestedCategoryId: categories[0]?.id ?? categories[0]?.category_id ?? categories[0]?.slug ?? null,
        returned: listings.length,
        meta: listingResult?.meta ?? listingResult?.data?.meta ?? null,
        samples,
        error: listingError
      },
      categoryProbes,
      note: 'Only field names, listing titles, and numeric price/stock-like values are returned. Account credentials and supplier secrets are excluded.'
    });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      stage,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : status === 401 || status === 403 ? 'SUPPLIER_AUTH_REJECTED' : status === 429 ? 'SUPPLIER_RATE_LIMITED' : status >= 500 ? 'SUPPLIER_SERVER_ERROR' : 'SUPPLIER_UNAVAILABLE',
      status,
      message: stage === 'categories' ? 'YoungPG categories could not be fetched.' : 'YoungPG listings could not be fetched.'
    });
  }
});

youngPgRouter.get('/admin/balance', requireAdmin, async (_req, res) => {
  try {
    const result = await youngPgRequest('/user/balance');
    return res.json({ success: true, data: result?.data ?? null });
  } catch (error) {
    const status = Number((error as any)?.status) || 502;
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false,
      error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'SUPPLIER_UNAVAILABLE',
      message: status === 503 ? 'The YoungPG supplier connection has not been configured.' : 'YoungPG balance could not be checked.'
    });
  }
});
