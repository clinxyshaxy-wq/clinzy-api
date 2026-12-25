
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';

import {
  getBeRealServers,
  getBeRealCountries,
  getBeRealServices
} from '../providers/berealsms';

export const berealMarketplaceRouter = Router();

const MARKUP_PERCENT = 20;

// ================================================
// SHORT-LIVED BEREAL API CACHE
// ================================================

const berealCache = new Map<
  string,
  { expiresAt: number; promise: Promise<any> }
>();

function cachedRequest<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const existing = berealCache.get(key);

  if (existing && existing.expiresAt > Date.now()) {
    return existing.promise;
  }

  const promise = loader().catch(error => {
    berealCache.delete(key);
    throw error;
  });

  berealCache.set(key, {
    expiresAt: Date.now() + ttlMs,
    promise
  });

  return promise;
}

// ================================================
// RESPONSE HELPERS
// ================================================

function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
  if (Array.isArray(result?.data)) return result.data;
  return [];
}

function serverId(item: any): string {
  return String(item?.id ?? item?.server ?? item?.code ?? '')
    .trim()
    .toLowerCase();
}

function countryCode(item: any): string {
  return String(
    item?.code ?? item?.id ?? item?.country ?? item?.slug ?? ''
  ).trim();
}

function countryName(item: any): string {
  return String(
    item?.name ?? item?.country_name ?? item?.country ?? item?.code ?? ''
  ).trim();
}

function countryKey(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '');
}

function countryFlag(item: any): string {
  const supplied = String(
    item?.flag ?? item?.emoji ?? item?.country_flag ?? ''
  ).trim();

  if (supplied) return supplied;

  const code = String(
    item?.iso2 ?? item?.iso ?? item?.alpha2 ?? ''
  ).trim().toUpperCase();

  if (/^[A-Z]{2}$/.test(code)) {
    return String.fromCodePoint(
      ...[...code].map(char => 127397 + char.charCodeAt(0))
    );
  }

  return '🌐';
}

// ================================================
// PLATFORM MATCHING
// ================================================

const PLATFORM_ALIASES: Record<string, string[]> = {
  facebook: ['facebook', 'fb'],
  instagram: ['instagram', 'ig'],
  whatsapp: ['whatsapp', 'wa'],
  tiktok: ['tiktok'],
  telegram: ['telegram', 'tg'],
  x: ['twitter'],
  bereal: ['bereal'],
  snapchat: ['snapchat', 'snap'],
  youtube: ['youtube', 'yt'],
  discord: ['discord'],
  signal: ['signal'],
  reddit: ['reddit'],
  linkedin: ['linkedin']
};

function serviceMatches(item: any, platform: string): boolean {
  const aliases = PLATFORM_ALIASES[platform] || [];

  const code = String(
    item?.code ?? item?.service ?? item?.id ?? ''
  ).toLowerCase();

  const name = String(
    item?.name ?? item?.title ?? ''
  ).toLowerCase();

  const haystack = ` ${code} ${name} `
    .replace(/[^a-z0-9]+/g, ' ');

  return aliases.some(alias =>
    haystack.includes(` ${alias} `)
  );
}

function serviceCode(item: any): string {
  return String(
    item?.code ?? item?.service ?? item?.id ?? ''
  ).trim();
}

// ================================================
// PRICE CALCULATION
// BeReal your_price_cents is already in KOBO.
// ================================================

function supplierPriceKobo(item: any): number {
  const kobo = Number(item?.your_price_cents);

  if (Number.isFinite(kobo) && kobo > 0) {
    return Math.round(kobo);
  }

  const naira = Number(item?.your_price_ngn);

  if (Number.isFinite(naira) && naira > 0) {
    return Math.round(naira * 100);
  }

  return 0;
}

function customerPriceKobo(item: any): number | null {
  const supplier = supplierPriceKobo(item);

  if (!supplier) return null;

  return Math.ceil(supplier * (1 + MARKUP_PERCENT / 100));
}

function stockCount(item: any): number | null {
  const value = Number(item?.count ?? item?.stock);

  if (
    !Number.isFinite(value) ||
    !Number.isInteger(value) ||
    value < 0
  ) {
    return null;
  }

  return value;
}

// ================================================
// CACHED PROVIDER REQUESTS
// ================================================

async function getAvailableServers(): Promise<any[]> {
  return cachedRequest(
    'bereal:servers',
    60_000,
    async () => {
      const result = await getBeRealServers();

      return getArray(result, 'servers')
        .map(item => ({
          id: serverId(item),
          name: String(
            item?.name ?? item?.title ?? serverId(item)
          )
        }))
        .filter(item => /^[a-h]$/.test(item.id));
    }
  );
}

function getCachedCountries(server: string): Promise<any> {
  return cachedRequest(
    `bereal:countries:${server}`,
    60_000,
    () => getBeRealCountries(server)
  );
}

function getCachedServices(
  server: string,
  country: string
): Promise<any> {
  return cachedRequest(
    `bereal:services:${server}:${country}`,
    10_000,
    () => getBeRealServices(server, country)
  );
}

// ================================================
// LIVE COUNTRY CATALOGUE
// ================================================

berealMarketplaceRouter.get(
  '/bereal/marketplace/countries',
  requireAuth,
  async (_req, res, next) => {
    try {
      const servers = await getAvailableServers();

      if (!servers.length) {
        return res.status(502).json({
          success: false,
          error: 'NO_BEREAL_SERVERS_AVAILABLE'
        });
      }

      const results = await Promise.all(
        servers.map(async server => {
          try {
            const response = await getCachedCountries(server.id);

            return {
              server,
              countries: getArray(response, 'countries')
            };
          } catch (error) {
            console.warn(
              'BEREAL COUNTRY SERVER ERROR:',
              server.id,
              error
            );

            return {
              server,
              countries: []
            };
          }
        })
      );

      const merged = new Map<string, any>();

      for (const result of results) {
        for (const country of result.countries) {
          const name = countryName(country);
          const code = countryCode(country);
          const key = countryKey(name);

          if (!name || !code || !key) continue;

          const existing = merged.get(key) || {
            key,
            name,
            flag: countryFlag(country),
            serverCount: 0
          };

          existing.serverCount += 1;

          if (
            existing.flag === '🌐' &&
            countryFlag(country) !== '🌐'
          ) {
            existing.flag = countryFlag(country);
          }

          merged.set(key, existing);
        }
      }

      const countries = [...merged.values()]
        .sort((a, b) => a.name.localeCompare(b.name));

      return res.json({
        success: true,
        live: true,
        provider: 'BeReal SMS',
        serversChecked: servers.length,
        countries
      });
    } catch (error) {
      console.error('BEREAL MARKETPLACE COUNTRIES:', error);
      next(error);
    }
  }
);

// ================================================
// LIVE PLATFORM OFFERS
// Automatically checks every available server.
// ================================================

berealMarketplaceRouter.get(
  '/bereal/marketplace/offers',
  requireAuth,
  async (req, res, next) => {
    try {
      const platform = String(
        req.query.platform ?? ''
      ).trim().toLowerCase();

      const selectedCountry = countryKey(req.query.country);

      if (
        !PLATFORM_ALIASES[platform] ||
        !selectedCountry
      ) {
        return res.status(400).json({
          success: false,
          error: 'INVALID_PLATFORM_OR_COUNTRY'
        });
      }

      const servers = await getAvailableServers();

      const results = await Promise.all(
        servers.map(async server => {
          try {
            const countryResponse =
              await getCachedCountries(server.id);

            const countries = getArray(
              countryResponse,
              'countries'
            );

            const selected = countries.find(
              (item: any) =>
                countryKey(countryName(item)) === selectedCountry
            );

            if (!selected) return [];

            const actualCountryCode = countryCode(selected);

            const serviceResponse = await getCachedServices(
              server.id,
              actualCountryCode
            );

            const services = getArray(
              serviceResponse,
              'services'
            );

            return services
              .filter((item: any) =>
                serviceMatches(item, platform)
              )
              .map((item: any) => {
                const code = serviceCode(item);
                const stock = stockCount(item);
                const supplier = supplierPriceKobo(item);
                const price = customerPriceKobo(item);

                return {
                  platform,
                  server: server.id,
                  serverName: server.name,
                  country: actualCountryCode,
                  countryName: countryName(selected),
                  service: code,
                  serviceName: String(
                    item?.name ?? code
                  ),
                  stock,
                  supplierPriceKobo: supplier,
                  customerPriceKobo: price,
                  customerPriceNaira:
                    price !== null ? price / 100 : null,
                  markupPercent: MARKUP_PERCENT
                };
              })
              .filter((offer: any) =>
                offer.service &&
                offer.stock !== null &&
                offer.stock > 0 &&
                offer.customerPriceKobo !== null &&
                offer.customerPriceKobo > 0
              );
          } catch (error) {
            console.warn(
              'BEREAL OFFER SERVER ERROR:',
              server.id,
              error
            );

            return [];
          }
        })
      );

      const offers = results
        .flat()
        .sort(
          (a: any, b: any) =>
            a.customerPriceKobo - b.customerPriceKobo
        );

      return res.json({
        success: true,
        live: true,
        provider: 'BeReal SMS',
        platform,
        country: selectedCountry,
        checkedAt: new Date().toISOString(),
        serversChecked: servers.length,
        offers
      });
    } catch (error) {
      console.error('BEREAL MARKETPLACE OFFERS:', error);
      next(error);
    }
  }
);
