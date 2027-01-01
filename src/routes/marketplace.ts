
import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { db } from '../firebase';

import {
  getSocioServices,
  getSocioCountries,
  getSocioPrices
} from '../providers/sociosms';

export const sociosmsMarketplaceRouter = Router();

/* Admin-only report. Terminal cancellations/refunds are never counted as active waiting. */
sociosmsMarketplaceRouter.get(
  '/sociosms/marketplace/admin/otp-delivery',
  requireAuth,
  requireAdmin,
  async (_req, res) => {
    try {
      const snapshot = await db.collection('rentals')
        .where('provider', '==', 'sociosms')
        .limit(500)
        .get();
      const records = snapshot.docs.map(doc => {
        const data = doc.data();
        const otpReceived = Boolean(
          (typeof data.code === 'string' && data.code.trim()) ||
          (typeof data.message === 'string' && data.message.trim())
        );
        const status = text(data.status).toLowerCase() || 'unknown';
        let outcome: string;
        if (otpReceived) outcome = 'otp_received';
        else if (['cancelled', 'canceled', 'cancelling', 'canceling', 'cancellation pending'].includes(status)) outcome = 'cancelled_no_otp';
        else if (status === 'refunded' || status.includes('refund')) outcome = 'refunded_no_otp';
        else if (['expired', 'failed', 'finished', 'completed', 'complete', 'closed'].includes(status)) outcome = 'terminal_no_otp';
        else outcome = 'waiting_no_otp';
        const createdAt = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : null;
        const updatedAt = data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : null;
        return {
          rentalId: doc.id,
          phoneNumber: text(data.phoneNumber) || null,
          service: text(data.serviceSlug) || 'Unknown service',
          country: text(data.countryId).toUpperCase() || 'Unknown',
          server: text(data.server) || 'Unknown',
          status,
          outcome,
          otpReceived,
          receivedAt: otpReceived ? (updatedAt || createdAt) : null,
          lastSupplierCheckAt: data.providerLastCheckAt?.toDate ? data.providerLastCheckAt.toDate().toISOString() : null,
          lastSupplierCheckError: text(data.providerLastCheckError) || null,
          lastSupplierHttpStatus: Number.isFinite(Number(data.providerLastHttpStatus)) ? Number(data.providerLastHttpStatus) : null,
          lastSupplierStatus: text(data.providerLastSupplierStatus) || null,
          lastSupplierCheckTimedOut: data.providerLastCheckTimedOut === true,
          createdAt
        };
      }).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
      const groups = new Map<string, any>();
      for (const item of records) {
        const key = [item.service, item.country, item.server].join('|');
        const group = groups.get(key) || {
          service: item.service, country: item.country, server: item.server,
          total: 0, received: 0, cancelledNoOtp: 0, refundedNoOtp: 0,
          terminalNoOtp: 0, activeWaiting: 0
        };
        group.total++;
        if (item.outcome === 'otp_received') group.received++;
        else if (item.outcome === 'cancelled_no_otp') group.cancelledNoOtp++;
        else if (item.outcome === 'refunded_no_otp') group.refundedNoOtp++;
        else if (item.outcome === 'terminal_no_otp') group.terminalNoOtp++;
        else group.activeWaiting++;
        groups.set(key, group);
      }
      const summary = Array.from(groups.values())
        .sort((a, b) => b.total - a.total || a.service.localeCompare(b.service));
      const count = (outcome: string) => records.filter(item => item.outcome === outcome).length;
      return res.json({
        success: true, provider: 'SocioSMS', checkedAt: new Date().toISOString(),
        recordsReturned: records.length, recordLimit: 500, total: records.length,
        received: count('otp_received'),
        cancelledNoOtp: count('cancelled_no_otp'),
        refundedNoOtp: count('refunded_no_otp'),
        terminalNoOtp: count('terminal_no_otp'),
        activeWaiting: count('waiting_no_otp'),
        summary, records
      });
    } catch (error) {
      console.error('SOCIOSMS OTP DELIVERY HISTORY ERROR:', error);
      return res.status(500).json({ success: false, error: 'OTP_DELIVERY_HISTORY_FAILED' });
    }
  }
);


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
function supplierErrorMessage(error: any): string {
  let message = error instanceof Error ? error.message : String(error ?? 'Unknown supplier error');
  // Never return credentials or authorization headers to the customer-facing API.
  message = message
    .replace(/Bearer\\s+[^\\s"'}`]+/gi, 'Bearer [redacted]')
    .replace(/ssms_live_[A-Za-z0-9_-]+/g, '[redacted]')
    .replace(/SOCIOSMS_API_KEY[^,;]*/gi, 'SOCIOSMS_API_KEY [redacted]');
  return message.slice(0, 400) || 'SocioSMS supplier request failed.';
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
          id: text(item?.id ?? item?.service ?? item?.slug ?? item?.serviceSlug ?? item?.service_slug),
          name: text(item?.name ?? item?.title ?? item?.id ?? item?.service ?? item?.slug ?? item?.serviceSlug),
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
      return res.status(502).json({
        success: false,
        error: 'SOCIOSMS_SERVICES_FAILED',
        message: supplierErrorMessage(error)
      });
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
        // Keep every country returned by SocioSMS visible. Stock is displayed
        // as a hint; the purchase flow must still confirm live server stock.
        .filter(item => item.code && item.name)
        .sort((a, b) => a.name.localeCompare(b.name));

      return res.json({
        success: true,
        provider: 'SocioSMS',
        service,
        countries
      });
    } catch (error) {
      console.error('SOCIOSMS COUNTRIES ERROR:', error);
      return res.status(502).json({
        success: false,
        error: 'SOCIOSMS_COUNTRIES_FAILED',
        message: supplierErrorMessage(error)
      });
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
          item?.quantity;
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
          server: text(item?.server ?? item?.id ?? item?.key),
          serverName: text(
            item?.server_name ?? item?.name ?? item?.title ?? item?.server ?? item?.id ?? item?.key
          ),
          supplierPriceNaira: supplierPrice,
          customerPriceNaira: customerPrice,
          stock: Number.isFinite(stockValue) && stockValue >= 0
            ? stockValue
            : null,
          stockSource: rawStock === undefined ? null : 'supplier',
          markupPercent: MARKUP_PERCENT
        };
      }).map(item => ({
        ...item,
        stockStatus: item.stock === null ? 'unknown' : item.stock > 0 ? 'available' : 'zero',
        priceStatus: item.customerPriceNaira === null ? 'missing' : 'available'
      })).sort((a, b) => {
        if (a.customerPriceNaira === null && b.customerPriceNaira !== null) return 1;
        if (a.customerPriceNaira !== null && b.customerPriceNaira === null) return -1;
        return (a.customerPriceNaira ?? Number.POSITIVE_INFINITY) -
          (b.customerPriceNaira ?? Number.POSITIVE_INFINITY);
      });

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
      return res.status(502).json({
        success: false,
        error: 'SOCIOSMS_OFFERS_FAILED',
        message: supplierErrorMessage(error)
      });
    }
  }
);


// ================================================
// ADMIN-ONLY LIVE SUPPLIER DIAGNOSTICS
// Returns every supplier row, including zero/unknown stock. This is
// deliberately separate from the customer marketplace filtering.
sociosmsMarketplaceRouter.get(
  '/sociosms/marketplace/admin/diagnostics',
  requireAuth,
  requireAdmin,
  async (req, res) => {
    const service = text(req.query.service);
    const country = text(req.query.country).toUpperCase();

    if (country && (!service || !/^[A-Z]{2}$/.test(country))) {
      return res.status(400).json({
        success: false,
        error: 'VALID_SERVICE_AND_COUNTRY_REQUIRED'
      });
    }

    try {
      const checkedAt = new Date().toISOString();

      // Only request the full catalogue for the initial catalogue lookup.
      // Per-service and per-country checks must not refetch every service.
      let services: any[] = [];
      if (!service) {
        const serviceResult = await getSocioServices();
        services = getArray(serviceResult, 'services')
          .map(item => ({
            id: text(item?.id ?? item?.service ?? item?.slug ?? item?.serviceSlug ?? item?.service_slug),
            name: text(item?.name ?? item?.title ?? item?.id ?? item?.service ?? item?.slug ?? item?.serviceSlug ?? item?.service_slug)
          }))
          .filter(item => item.id && item.name);
      }

      let countries: any[] = [];
      let offers: any[] = [];

      if (service) {
        const countryResult = await getSocioCountries(service);
        countries = getArray(countryResult, 'countries').map(item => {
          const code = text(item?.country_code ?? item?.code).toUpperCase();
          const rawStock = item?.stock;
          const numericStock = rawStock === null || rawStock === undefined || rawStock === ''
            ? null
            : Number(rawStock);
          const stock = numericStock !== null && Number.isFinite(numericStock)
            ? Math.max(0, numericStock)
            : null;

          return {
            code,
            name: text(item?.country_name ?? item?.name ?? code),
            flag: text(item?.flag) || flagFromCode(code),
            supplierPriceNaira: positiveNumber(item?.price_ngn),
            stock,
            stockStatus: stock === null ? 'unknown' : stock > 0 ? 'available' : 'zero'
          };
        }).filter(item => item.code && item.name);
      }

      if (country) {
        const priceResult = await getSocioPrices(service, country);
        offers = getArray(priceResult, 'servers').map(item => {
          const rawStock = item?.stock ?? item?.count ?? item?.available ?? item?.quantity;
          const numericStock = rawStock === null || rawStock === undefined || rawStock === ''
            ? null
            : Number(rawStock);
          const stock = numericStock !== null && Number.isFinite(numericStock)
            ? Math.max(0, numericStock)
            : null;
          const supplierPriceNaira = positiveNumber(item?.price_ngn);
          return {
            server: text(item?.server),
            serverName: text(item?.server_name ?? item?.server),
            supplierPriceNaira,
            customerPriceNaira: supplierPriceNaira === null
              ? null
              : Math.ceil(supplierPriceNaira * (1 + MARKUP_PERCENT / 100)),
            stock,
            stockStatus: stock === null ? 'unknown' : stock > 0 ? 'available' : 'zero',
            priceStatus: supplierPriceNaira === null ? 'missing' : 'available'
          };
        });
      }

      return res.json({
        success: true,
        provider: 'SocioSMS',
        checkedAt,
        markupPercent: MARKUP_PERCENT,
        serviceCount: services.length,
        services,
        selectedService: service || null,
        countryCount: countries.length,
        countryCounts: {
          available: countries.filter(item => item.stockStatus === 'available').length,
          zero: countries.filter(item => item.stockStatus === 'zero').length,
          unknown: countries.filter(item => item.stockStatus === 'unknown').length
        },
        countries,
        selectedCountry: country || null,
        serverCount: offers.length,
        serverCounts: {
          available: offers.filter(item => item.stockStatus === 'available').length,
          zero: offers.filter(item => item.stockStatus === 'zero').length,
          unknown: offers.filter(item => item.stockStatus === 'unknown').length,
          missingPrice: offers.filter(item => item.priceStatus === 'missing').length
        },
        offers
      });
    } catch (error: any) {
      console.error('SOCIOSMS ADMIN DIAGNOSTICS ERROR:', error);
      return res.status(502).json({
        success: false,
        error: 'SOCIOSMS_DIAGNOSTICS_FAILED',
        message: text(error?.message) || 'SocioSMS supplier request failed.',
        checkedAt: new Date().toISOString()
      });
    }
  }
);
