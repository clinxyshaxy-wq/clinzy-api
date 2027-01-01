import { Router, Request, Response, NextFunction } from 'express';
import { db } from '../firebase';
import { requireDeveloperApiKey } from './developer-api';
import { getSocioServices, getSocioCountries, getSocioPrices } from '../providers/sociosms';

export const publicDeveloperApiRouter = Router();
const MARKUP_PERCENT = 20;

function requireScope(scope: string) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const scopes = Array.isArray(res.locals.developer?.scopes) ? res.locals.developer.scopes : [];
    if (!scopes.includes(scope) && !scopes.includes('catalog:read')) {
      return res.status(403).json({ error: 'INSUFFICIENT_API_SCOPE', requiredScope: scope });
    }
    return next();
  };
}
const text = (value: unknown) => String(value ?? '').trim();
const getArray = (result: any, key: string): any[] => {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
  if (Array.isArray(result?.data)) return result.data;
  return [];
};

publicDeveloperApiRouter.use(requireDeveloperApiKey);

publicDeveloperApiRouter.get('/v1/status', (_req, res) => res.json({
  success: true,
  api: 'CLINZY Developer API',
  version: 'v1',
  status: 'operational',
  availableProducts: ['virtual-numbers', 'social-services', 'account-marketplace'],
  note: 'Read endpoints are available. Paid order endpoints will be enabled after developer billing and fulfilment checks are complete.'
}));

publicDeveloperApiRouter.get('/v1/numbers/services', requireScope('numbers:read'), async (_req, res) => {
  try {
    const result = await getSocioServices();
    const services = getArray(result, 'services').map(item => ({
      id: text(item?.id ?? item?.service ?? item?.slug ?? item?.serviceSlug ?? item?.service_slug),
      name: text(item?.name ?? item?.title ?? item?.id ?? item?.service ?? item?.slug),
      logo: text(item?.logo ?? item?.logo_png ?? item?.logo_svg) || null
    })).filter(item => item.id && item.name);
    return res.json({ success: true, provider: 'SocioSMS', services });
  } catch {
    return res.status(502).json({ success: false, error: 'NUMBERS_CATALOG_UNAVAILABLE' });
  }
});

publicDeveloperApiRouter.get('/v1/numbers/countries', requireScope('numbers:read'), async (req, res) => {
  const service = text(req.query.service);
  if (!service || service.length > 120) return res.status(400).json({ error: 'VALID_SERVICE_REQUIRED' });
  try {
    const result = await getSocioCountries(service);
    return res.json({ success: true, provider: 'SocioSMS', service, countries: getArray(result, 'countries') });
  } catch {
    return res.status(502).json({ success: false, error: 'COUNTRIES_UNAVAILABLE' });
  }
});

publicDeveloperApiRouter.get('/v1/numbers/prices', requireScope('numbers:read'), async (req, res) => {
  const service = text(req.query.service);
  const country = text(req.query.country);
  if (!service || !country || service.length > 120 || country.length > 120) {
    return res.status(400).json({ error: 'SERVICE_AND_COUNTRY_REQUIRED' });
  }
  try {
    const result = await getSocioPrices(service, country);
    return res.json({
      success: true, provider: 'SocioSMS', currency: 'NGN',
      markupPercent: MARKUP_PERCENT, service, country,
      prices: getArray(result, 'prices')
    });
  } catch {
    return res.status(502).json({ success: false, error: 'NUMBER_PRICES_UNAVAILABLE' });
  }
});

publicDeveloperApiRouter.get('/v1/social/services', requireScope('social:read'), async (_req, res) => {
  try {
    const snapshot = await db.collection('boost_services').where('isActive', '==', true).limit(200).get();
    const services = snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        platform: data.platform ?? null,
        serviceType: data.serviceType ?? null,
        title: data.title ?? null,
        description: data.description ?? null,
        packages: Array.isArray(data.packages) ? data.packages.filter((item: any) => item?.isActive === true) : [],
        orderingEnabled: data.orderingEnabled === true
      };
    });
    return res.json({ success: true, services });
  } catch {
    return res.status(500).json({ success: false, error: 'SOCIAL_CATALOG_UNAVAILABLE' });
  }
});

async function youngPgGet(path: string) {
  const key = String(process.env.YOUNGPG_API_KEY ?? '').trim();
  if (!key) throw new Error('SUPPLIER_NOT_CONFIGURED');
  const response = await fetch('https://youngpgmedia.com.ng/api/v1' + path, {
    headers: { Accept: 'application/json', 'X-API-Key': key },
    signal: AbortSignal.timeout(15000)
  });
  const body = await response.json().catch(() => null) as any;
  if (!response.ok || body?.success === false) throw new Error('SUPPLIER_UNAVAILABLE');
  return body;
}

publicDeveloperApiRouter.get('/v1/marketplace/categories', requireScope('marketplace:read'), async (_req, res) => {
  try {
    const result = await youngPgGet('/categories');
    return res.json({ success: true, categories: result?.data ?? [] });
  } catch (error) {
    const message = error instanceof Error && error.message === 'SUPPLIER_NOT_CONFIGURED'
      ? 'MARKETPLACE_SUPPLIER_NOT_CONFIGURED' : 'MARKETPLACE_CATALOG_UNAVAILABLE';
    return res.status(502).json({ success: false, error: message });
  }
});

publicDeveloperApiRouter.get('/v1/marketplace/listings', requireScope('marketplace:read'), async (req, res) => {
  try {
    const params = new URLSearchParams();
    for (const name of ['category_id', 'subcategory_id', 'search', 'sort', 'direction']) {
      const value = text(req.query[name]);
      if (value) params.set(name, value.slice(0, 120));
    }
    const page = Math.max(1, Math.min(10000, Number(req.query.page) || 1));
    const perPage = Math.max(1, Math.min(100, Number(req.query.per_page) || 20));
    params.set('page', String(page));
    params.set('per_page', String(perPage));
    const result = await youngPgGet('/listings?' + params.toString());
    return res.json({ success: true, listings: result?.data ?? [], meta: result?.meta ?? null });
  } catch (error) {
    const message = error instanceof Error && error.message === 'SUPPLIER_NOT_CONFIGURED'
      ? 'MARKETPLACE_SUPPLIER_NOT_CONFIGURED' : 'MARKETPLACE_CATALOG_UNAVAILABLE';
    return res.status(502).json({ success: false, error: message });
  }
});
