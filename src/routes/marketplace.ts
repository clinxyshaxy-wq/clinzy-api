
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';

import {
  getSocioServices,
  getSocioCountries,
  getSocioPrices
} from '../providers/sociosms';

export const sociosmsMarketplaceRouter = Router();

const MARKUP_PERCENT = 20;

const cache = new Map<
  string,
  { expiresAt: number; promise: Promise<any> }
>();

function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const existing = cache.get(key);

  if (existing && existing.expiresAt > Date.now()) {
    return existing.promise;
  }

  // Keep an in-flight request cached until it settles. Starting the TTL
  // only after success prevents slow SocioSMS responses from spawning
  // duplicate upstream requests every time the original 10-second TTL passes.
  const entry: { expiresAt: number; promise: Promise<any> } = {
    expiresAt: Number.POSITIVE_INFINITY,
    promise: Promise.resolve(undefined)
  };

  entry.promise = loader()
    .then(result => {
      entry.expiresAt = Date.now() + ttlMs;
      return result;
    })
    .catch(error => {
      cache.delete(key);
      throw error;
    });

  cache.set(key, entry);
  return entry.promise;
}

type LiveCacheEntry<T> = {
  value?: T;
  checkedAt?: string;
  expiresAt: number;
};

// Keep provider refreshes inside the active HTTP request. Do not launch
// background work that can outlive the request that triggered it.
const liveOffersCache = new Map<string, LiveCacheEntry<any>>();

async function cachedLive<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<{ value: T; checkedAt: string; stale: boolean }> {
  let entry = liveOffersCache.get(key) as LiveCacheEntry<T> | undefined;

  if (!entry) {
    entry = { expiresAt: 0 };
    liveOffersCache.set(key, entry);
  }

  if (entry.value !== undefined && entry.checkedAt && entry.expiresAt > Date.now()) {
    return { value: entry.value, checkedAt: entry.checkedAt, stale: false };
  }

  try {
    const value = await loader();
    const checkedAt = new Date().toISOString();
    entry.value = value;
    entry.checkedAt = checkedAt;
    entry.expiresAt = Date.now() + ttlMs;
    return { value, checkedAt, stale: false };
  } catch (error) {
    // A provider outage must not erase the last successful stock snapshot.
    if (entry.value !== undefined && entry.checkedAt) {
      console.error('SOCIOSMS LIVE REFRESH FAILED; USING LAST SUCCESSFUL STOCK:', error);
      entry.expiresAt = Date.now() + 1_000;
      return { value: entry.value, checkedAt: entry.checkedAt, stale: true };
    }
    throw error;
  }
}
function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
  if (Array.isArray(result?.data?.data?.[key])) return result.data.data[key];
  if (Array.isArray(result?.data)) return result.data;
  if (Array.isArray(result?.result?.[key])) return result.result[key];
  return [];
}

function text(value: any): string {
  return String(value ?? '').trim();
}

function positiveNumber(value: any): number | null {
  const number = Number(value);

  return Number.isFinite(number) && number > 0
    ? number
    : null;
}

function flagFromCode(code: string): string {
  const normalized = code.trim().toUpperCase();

  if (!/^[A-Z]{2}$/.test(normalized)) return '🌐';

  return String.fromCodePoint(
    ...[...normalized].map(char => 127397 + char.charCodeAt(0))
  );
}

// ================================================
// SERVICES
// ================================================

sociosmsMarketplaceRouter.get(
  '/sociosms/marketplace/services',
  requireAuth,
  async (_req, res, next) => {
    try {
      const result = await cached(
        'sociosms:services',
        60_000,
        () => getSocioServices()
      );

      const services = getArray(result, 'services')
        .map(item => {
          const id = text(
            item?.serviceSlug ?? item?.service_slug ?? item?.slug ??
            item?.service ?? item?.code ?? item?.id ?? item?.key
          );
          const name = text(
            item?.name ?? item?.serviceName ?? item?.service_name ??
            item?.title ?? item?.label ?? item?.service ?? item?.slug ?? id
          );
          return {
            id,
            name,
            logo: text(item?.logo ?? item?.logo_png ?? item?.logo_svg ?? item?.icon),
            logoSlug: text(item?.logo_slug ?? item?.logoSlug ?? item?.slug ?? item?.serviceSlug)
          };
        })
        .filter(item => item.id && item.name);

      return res.json({
        success: true,
        provider: 'SocioSMS',
        services
      });
    } catch (error) {
      console.error('SOCIOSMS SERVICES ERROR:', error);
      next(error);
    }
  }
);

// ================================================
// COUNTRIES FOR SELECTED SERVICE
// ================================================

sociosmsMarketplaceRouter.get(
  '/sociosms/marketplace/countries',
  requireAuth,
  async (req, res, next) => {
    try {
      const service = text(req.query.service);

      if (!service) {
        return res.status(400).json({
          success: false,
          error: 'SERVICE_REQUIRED'
        });
      }

      const result = await cached(
        `sociosms:countries:${service}`,
        10_000,
        () => getSocioCountries(service)
      );

      const countries = getArray(result, 'countries')
        .map(item => {
          const id = text(
            item?.countryId ?? item?.country_id ?? item?.id ??
            item?.country_code ?? item?.code ?? item?.key ?? item?.country
          );
          const code = text(
            item?.country_code ?? item?.iso2 ?? item?.iso_code ?? item?.code
          ).toUpperCase();
          const price = positiveNumber(item?.price_ngn ?? item?.price);
          const rawStock =
            item?.stock ?? item?.count ?? item?.available ??
            item?.quantity ?? item?.available_count ?? item?.total_stock;

          return {
            id,
            code,
            name: text(
              item?.country_name ?? item?.countryName ?? item?.name ??
              item?.title ?? item?.label ?? item?.country ?? id
            ),
            flag: text(item?.flag ?? item?.emoji) || flagFromCode(code),
            flagUrl: text(item?.flag_url ?? item?.flagUrl),
            supplierPriceNaira: price,
            stock: rawStock === null || rawStock === undefined || rawStock === ''
              ? null
              : Number.isFinite(Number(rawStock))
                ? Math.max(0, Number(rawStock))
                : null
          };
        })
        // Unknown stock is not the same as zero stock. Keep the country visible;
        // the live server-price response decides whether a purchasable offer exists.
        .filter(item => item.id && item.name && (item.stock === null || item.stock > 0))
        .sort((a, b) => a.name.localeCompare(b.name));

      return res.json({
        success: true,
        provider: 'SocioSMS',
        service,
        countries
      });
    } catch (error) {
      console.error('SOCIOSMS COUNTRIES ERROR:', error);
      next(error);
    }
  }
);

// ================================================
// LIVE SERVER PRICES FOR SELECTED SERVICE/COUNTRY
// ================================================

sociosmsMarketplaceRouter.get(
  '/sociosms/marketplace/offers',
  requireAuth,
  async (req, res, next) => {
    try {
      const service = text(req.query.service);
      const country = text(req.query.country);

      if (!service || !country || country.length > 100) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_SERVICE_OR_COUNTRY'
        });
      }

      const cacheKey = `sociosms:prices:${service}:${country}`;
      // A purchase preflight must bypass the short marketplace cache so the
      // customer gets a fresh supplier stock check immediately before buying.
      const freshRequested = req.query.fresh === '1';
      const live = freshRequested
        ? {
            value: await getSocioPrices(service, country),
            checkedAt: new Date().toISOString(),
            stale: false
          }
        : await cachedLive(
            cacheKey,
            3_000,
            () => getSocioPrices(service, country)
          );
      if (freshRequested) {
        liveOffersCache.set(cacheKey, {
          value: live.value,
          checkedAt: live.checkedAt,
          expiresAt: Date.now() + 3_000
        });
      }
      const result = live.value;
      const servers = getArray(result, 'servers');

      const offers = servers.map(item => {
        const supplierPrice = positiveNumber(item?.price_ngn);
        const rawStock =
          item?.stock ??
          item?.count ??
          item?.available ??
          item?.quantity ??
          item?.available_count ??
          item?.availableCount ??
          item?.total_stock ??
          item?.totalStock;
        const stockValue = rawStock === null || rawStock === undefined || rawStock === ''
          ? NaN
          : Number(rawStock);
        const customerPrice = supplierPrice === null
          ? null
          : Math.ceil(
              supplierPrice * (1 + MARKUP_PERCENT / 100)
            );

        return {
          service,
          country: text(item?.country_code ?? country),
          countryName: text(item?.country_name),
          flag: text(item?.flag) || flagFromCode(text(item?.country_code ?? item?.iso2 ?? country)),
          flagUrl: text(item?.flag_url),
          server: text(item?.server ?? item?.server_id ?? item?.serverId ?? item?.id ?? item?.key),
          serverName: text(
            item?.server_name ?? item?.serverName ?? item?.name ?? item?.title ?? item?.server ?? item?.server_id ?? item?.serverId ?? item?.id
          ),
          supplierPriceNaira: supplierPrice,
          customerPriceNaira: customerPrice,
          stock: Number.isFinite(stockValue) && stockValue >= 0
            ? stockValue
            : null,
          stockSource: rawStock === undefined ? null : 'supplier',
          markupPercent: MARKUP_PERCENT
        };
      }).filter(item =>
        item.server &&
        item.supplierPriceNaira !== null &&
        item.customerPriceNaira !== null &&
        (item.stock === null || item.stock > 0)
      ).sort((a, b) =>
        a.customerPriceNaira! - b.customerPriceNaira!
      );

      return res.json({
        success: true,
        provider: 'SocioSMS',
        service,
        country,
        checkedAt: live.checkedAt,
        isStale: live.stale,
        offers
      });
    } catch (error) {
      console.error('SOCIOSMS OFFERS ERROR:', error);
      next(error);
    }
  }
);
