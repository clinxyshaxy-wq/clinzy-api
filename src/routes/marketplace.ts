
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
  refreshing?: Promise<T>;
};

// Serve the last successful stock immediately while a fresh provider check
// runs in the background. A cold cache still waits for the first real result.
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

  if (entry.value !== undefined && entry.checkedAt) {
    if (!entry.refreshing) {
      entry.refreshing = loader()
        .then(value => {
          entry!.value = value;
          entry!.checkedAt = new Date().toISOString();
          entry!.expiresAt = Date.now() + ttlMs;
          return value;
        })
        .catch(error => {
          console.error('SOCIOSMS BACKGROUND STOCK REFRESH ERROR:', error);
          // Keep the last successful result, but retry soon on the next visit.
          entry!.expiresAt = Date.now() + 1_000;
          throw error;
        })
        .finally(() => {
          entry!.refreshing = undefined;
        });
      // Avoid an unhandled rejection: the foreground request receives the
      // last known data; this catch only handles the background refresh.
      entry.refreshing.catch(() => undefined);
    }

    return { value: entry.value, checkedAt: entry.checkedAt, stale: true };
  }

  if (!entry.refreshing) {
    entry.refreshing = loader()
      .then(value => {
        entry!.value = value;
        entry!.checkedAt = new Date().toISOString();
        entry!.expiresAt = Date.now() + ttlMs;
        return value;
      })
      .finally(() => {
        entry!.refreshing = undefined;
      });
  }

  const value = await entry.refreshing;
  return {
    value,
    checkedAt: entry.checkedAt || new Date().toISOString(),
    stale: false
  };
}

function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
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
        .map(item => ({
          id: text(item?.id ?? item?.service),
          name: text(item?.name ?? item?.id),
          logo: text(item?.logo ?? item?.logo_png ?? item?.logo_svg),
          logoSlug: text(item?.logo_slug)
        }))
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
          const code = text(
            item?.country_code ?? item?.code
          ).toUpperCase();

          const price = positiveNumber(item?.price_ngn);

          return {
            code,
            name: text(
              item?.country_name ?? item?.name ?? code
            ),
            flag: text(item?.flag) || flagFromCode(code),
            flagUrl: text(item?.flag_url),
            supplierPriceNaira: price,
            stock: item?.stock === null || item?.stock === undefined || item?.stock === ''
              ? null
              : Number.isFinite(Number(item.stock))
                ? Math.max(0, Number(item.stock))
                : null
          };
        })
        // SocioSMS country stock is a live availability hint. Hide countries
        // with zero or unknown stock instead of presenting unavailable options.
        .filter(item => item.code && item.name && item.stock !== null && item.stock > 0)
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
      const country = text(req.query.country).toUpperCase();

      if (!service || !/^[A-Z]{2}$/.test(country)) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_SERVICE_OR_COUNTRY'
        });
      }

      const live = await cachedLive(
        `sociosms:prices:${service}:${country}`,
        3_000,
        () => getSocioPrices(service, country)
      );
      const result = live.value;
      const servers = getArray(result, 'servers');

      const offers = servers.map(item => {
        const supplierPrice = positiveNumber(item?.price_ngn);
        const rawStock = item?.stock;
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
          flag: text(item?.flag) || flagFromCode(country),
          flagUrl: text(item?.flag_url),
          server: text(item?.server),
          serverName: text(
            item?.server_name ?? item?.server
          ),
          supplierPriceNaira: supplierPrice,
          customerPriceNaira: customerPrice,
          stock: Number.isFinite(stockValue) && stockValue >= 0
            ? stockValue
            : null,
          markupPercent: MARKUP_PERCENT
        };
      }).filter(item =>
        item.server &&
        item.supplierPriceNaira !== null &&
        item.customerPriceNaira !== null &&
        item.stock !== null &&
        item.stock > 0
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
