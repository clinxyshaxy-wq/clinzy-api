import { Router } from 'express';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

import {
  getRentalProducts,
  getRentalStock,
  purchaseRental,
  getRentalMessages
} from '../providers/smspool';

import {
  getBeRealServers,
  getBeRealCountries,
  getBeRealServices,
  purchaseBeRealNumber,
  getBeRealOrder,
  cancelBeRealOrder
} from '../providers/berealsms';

export const rentalsRouter = Router();

const MARKUP_PERCENT = 20;
const OTP_MARKUP_PERCENT = 20;
const RENTAL_QUOTE_LIFETIME_MS = 5 * 60 * 1000;

function getExchangeRate(): number {
  const rawRate = process.env.RENTAL_USD_NGN_RATE;
  const rate = Number(rawRate);

  if (!rawRate || !Number.isFinite(rate) || rate <= 0) {
    throw new Error('RENTAL_USD_NGN_RATE is missing or invalid in Render.');
  }

  return rate;
}

function calculatePrice(providerUsd: number, rate: number): number {
  if (!Number.isFinite(providerUsd) || providerUsd <= 0) {
    throw new Error('Invalid SMSPool rental price.');
  }

  return Math.ceil(providerUsd * rate * (1 + MARKUP_PERCENT / 100) * 100);
}

function calculateOtpPrice(providerKobo: number): number {
  if (!Number.isFinite(providerKobo) || providerKobo <= 0) {
    throw new Error('Invalid BeReal provider price.');
  }

  return Math.ceil(providerKobo * (1 + OTP_MARKUP_PERCENT / 100));
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
  if (Array.isArray(result?.data)) return result.data;
  return [];
}

function isConfirmedProviderRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  try {
    const details = JSON.parse(error.message);

    return (
      details.provider === 'SMSPool' &&
      Number(details.status) >= 400 &&
      Number(details.status) < 500
    );
  } catch {
    return false;
  }
}

/**
 * Only refund when BeReal has returned a definite client-side rejection.
 * HTTP 502 is deliberately excluded because the supplier may have
 * completed the purchase even if the response failed.
 */
function isConfirmedBeRealRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  try {
    const details = JSON.parse(error.message);

    if (details.provider !== 'BeReal SMS') return false;

    const status = Number(details.status);

    return [400, 401, 402, 403, 404].includes(status);
  } catch {
    return false;
  }
}

function validStockCount(value: unknown): number | null {
  const count = Number(value);

  if (!Number.isFinite(count) || !Number.isInteger(count) || count < 0) {
    return null;
  }

  return count;
}

/**
 * BeReal documents your_price_cents in kobo.
 * Prefer that value; use your_price_ngn only as a fallback.
 */
function getBeRealSupplierPriceKobo(item: any): number {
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

function getBeRealServiceCode(item: any): string {
  return String(item?.code ?? item?.service ?? item?.id ?? '').trim();
}

function quoteHasExpired(quote: any): boolean {
  const expiresAt = quote?.expiresAt;

  if (!expiresAt || typeof expiresAt.toMillis !== 'function') {
    return true;
  }

  return Date.now() >= expiresAt.toMillis();
}

function rentalQuoteMatchesLiveData(
  quote: any,
  productId: string,
  days: number,
  stockCount: number,
  providerPriceUsd: number,
  exchangeRate: number,
  amountKobo: number
): boolean {
  return (
    quote?.provider === 'smspool' &&
    quote?.productId === productId &&
    Number(quote?.days) === days &&
    Number(quote?.stockCount) === stockCount &&
    Number(quote?.providerPriceUsd) === providerPriceUsd &&
    Number(quote?.exchangeRate) === exchangeRate &&
    Number(quote?.markupPercent) === MARKUP_PERCENT &&
    Number(quote?.amountKobo) === amountKobo
  );
}

/**
 * BeReal responses may wrap order information differently.
 * Inspect known response containers without assuming one exact shape.
 */
function getBeRealOrderCandidates(result: any): any[] {
  if (!result || typeof result !== 'object') return [];

  return [
    result?.order,
    result?.data?.order,
    result?.data?.data?.order,
    result?.data,
    result?.result?.order,
    result?.result?.data,
    result?.result,
    result
  ].filter(
    item => item && typeof item === 'object' && !Array.isArray(item)
  );
}

function getBeRealOrderId(result: any): string | null {
  const candidates = getBeRealOrderCandidates(result);

  for (const item of candidates) {
    const value =
      item.id ??
      item.order_id ??
      item.orderId ??
      item.activation_id ??
      item.activationId;

    if (
      value !== undefined &&
      value !== null &&
      String(value).trim() !== ''
    ) {
      return String(value).trim();
    }
  }

  return null;
}

function getBeRealPhoneNumber(result: any): string | null {
  const candidates = getBeRealOrderCandidates(result);

  for (const item of candidates) {
    const value =
      item.phone_number ??
      item.phoneNumber ??
      item.number ??
      item.msisdn ??
      item.phone;

    if (value !== undefined && value !== null && String(value).trim()) {
      return String(value).trim();
    }
  }

  return null;
}

function getBeRealOrderStatus(result: any): string {
  const candidates = getBeRealOrderCandidates(result);

  for (const item of candidates) {
    if (item.status !== undefined && item.status !== null) {
      return String(item.status);
    }
  }

  return 'waiting';
}

function getBeRealActualCostKobo(result: any): number {
  const candidates = getBeRealOrderCandidates(result);

  for (const item of candidates) {
    const value =
      item.cost_cents ??
      item.costCents ??
      item.price_cents ??
      item.priceCents ??
      item.your_price_cents;

    const amount = Number(value);

    if (Number.isFinite(amount) && amount > 0) {
      return Math.round(amount);
    }
  }

  return 0;
}

// ======================================================
// SMSPOOL: PRIVATE NUMBER CATALOGUE
// ======================================================

rentalsRouter.get('/catalogue', requireAuth, async (_req, res, next) => {
  try {
    const result = await getRentalProducts();

    if (!result || result.success !== 1 || !Array.isArray(result.data)) {
      throw new Error('Invalid SMSPool catalogue response.');
    }

    return res.json({
      success: true,
      provider: 'SMSPool',
      currency: 'USD',
      products: result.data
    });
  } catch (error) {
    console.error('CLINZY CATALOGUE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// SMSPOOL: CHECK STOCK AND CREATE FIVE-MINUTE QUOTE
// ======================================================

rentalsRouter.post('/stock', requireAuth, async (req, res, next) => {
  try {
    const productId = String(req.body?.productId || '').trim();
    const days = Number(req.body?.days);

    if (
      !productId ||
      productId.length > 80 ||
      !Number.isInteger(days) ||
      days < 1 ||
      days > 365
    ) {
      return res.status(400).json({ error: 'INVALID_RENTAL_SELECTION' });
    }

    const stock = await getRentalStock(productId, days);
    const stockCount = validStockCount(stock?.count);
    const providerPriceUsd = Number(stock?.price);

    if (stockCount === null) {
      return res.status(502).json({ error: 'PROVIDER_STOCK_UNAVAILABLE' });
    }

    if (!Number.isFinite(providerPriceUsd) || providerPriceUsd <= 0) {
      return res.status(502).json({ error: 'PROVIDER_PRICE_UNAVAILABLE' });
    }

    const rate = getExchangeRate();
    const customerPriceKobo = calculatePrice(providerPriceUsd, rate);
    const now = Date.now();
    const quoteExpiresAtMs = now + RENTAL_QUOTE_LIFETIME_MS;

    let quoteId: string | null = null;

    if (stockCount > 0) {
      const quoteRef = db.collection('rentalQuotes').doc();

      await quoteRef.create({
        userId: req.user!.uid,
        provider: 'smspool',
        productId,
        days,
        providerPriceUsd,
        exchangeRate: rate,
        markupPercent: MARKUP_PERCENT,
        stockCount,
        amountKobo: customerPriceKobo,
        status: 'active',
        createdAt: Timestamp.fromMillis(now),
        expiresAt: Timestamp.fromMillis(quoteExpiresAtMs)
      });

      quoteId = quoteRef.id;
    }

    return res.json({
      success: true,
      provider: 'SMSPool',
      productId,
      days,
      quoteId,
      expiresAt: quoteId ? new Date(quoteExpiresAtMs).toISOString() : null,
      quoteExpiresInSeconds: quoteId ? 300 : null,
      stock: { count: stockCount, price: providerPriceUsd },
      pricing: {
        providerPriceUsd,
        exchangeRate: rate,
        markupPercent: MARKUP_PERCENT,
        customerPriceKobo,
        customerPriceNaira: customerPriceKobo / 100,
        currency: 'NGN'
      }
    });
  } catch (error) {
    console.error('CLINZY STOCK CHECK ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// SMSPOOL: CUSTOMER PURCHASE
// ======================================================

rentalsRouter.post('/purchase', requireAuth, async (req, res, next) => {
  const uid = req.user!.uid;

  try {
    const quoteId = String(req.body?.quoteId || '').trim();
    const idempotencyKey = String(req.body?.idempotencyKey || '');

    if (
      !quoteId ||
      quoteId.length > 150 ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey)
    ) {
      return res.status(400).json({ error: 'INVALID_PURCHASE_DETAILS' });
    }

    const orderId = `${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const quoteRef = db.collection('rentalQuotes').doc(quoteId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions').doc(`${orderId}_debit`);

    const previousOrder = await orderRef.get();

    if (previousOrder.exists) {
      const existing = previousOrder.data() || {};

      return res.status(200).json({
        success: existing.status === 'completed',
        orderId,
        status: existing.status,
        phoneNumber: existing.phoneNumber || null,
        message: 'This purchase request has already been submitted.'
      });
    }

    const quoteSnapshot = await quoteRef.get();

    if (!quoteSnapshot.exists) {
      return res.status(409).json({
        error: 'PRICE_CONFIRMATION_REQUIRED',
        message: 'Your price confirmation is unavailable. Refresh and confirm again.'
      });
    }

    const quote = quoteSnapshot.data()!;

    if (
      quote.userId !== uid ||
      quote.provider !== 'smspool' ||
      quote.status !== 'active' ||
      quoteHasExpired(quote)
    ) {
      return res.status(409).json({
        error: 'PRICE_CONFIRMATION_REQUIRED',
        message: 'Your price confirmation has expired or is no longer valid.'
      });
    }

    const productId = String(quote.productId || '');
    const days = Number(quote.days);

    if (!productId || !Number.isInteger(days) || days < 1 || days > 365) {
      return res.status(409).json({ error: 'PRICE_CONFIRMATION_REQUIRED' });
    }

    const liveStock = await getRentalStock(productId, days);
    const liveStockCount = validStockCount(liveStock?.count);
    const liveProviderPriceUsd = Number(liveStock?.price);

    if (
      liveStockCount === null ||
      !Number.isFinite(liveProviderPriceUsd) ||
      liveProviderPriceUsd <= 0 ||
      liveStockCount < 1
    ) {
      return res.status(409).json({
        error: 'PRICE_CONFIRMATION_REQUIRED',
        message: 'Supplier stock or price is no longer available.'
      });
    }

    const liveRate = getExchangeRate();
    const liveChargeKobo = calculatePrice(liveProviderPriceUsd, liveRate);

    if (
      quoteHasExpired(quote) ||
      !rentalQuoteMatchesLiveData(
        quote,
        productId,
        days,
        liveStockCount,
        liveProviderPriceUsd,
        liveRate,
        liveChargeKobo
      )
    ) {
      return res.status(409).json({
        error: 'PRICE_CONFIRMATION_REQUIRED',
        message: 'The supplier price or stock has changed. Refresh and confirm again.'
      });
    }

    const chargeKobo = liveChargeKobo;
    const providerPriceUsd = liveProviderPriceUsd;
    const rate = liveRate;

    const reservation = await db.runTransaction(async transaction => {
      const orderDoc = await transaction.get(orderRef);
      const currentQuoteDoc = await transaction.get(quoteRef);
      const walletDoc = await transaction.get(walletRef);

      if (orderDoc.exists) {
        return { existing: true, order: orderDoc.data() };
      }

      if (!currentQuoteDoc.exists) return { quoteInvalid: true };

      const currentQuote = currentQuoteDoc.data()!;

      if (
        currentQuote.userId !== uid ||
        currentQuote.provider !== 'smspool' ||
        currentQuote.status !== 'active' ||
        quoteHasExpired(currentQuote) ||
        !rentalQuoteMatchesLiveData(
          currentQuote,
          productId,
          days,
          liveStockCount,
          providerPriceUsd,
          rate,
          chargeKobo
        )
      ) {
        return { quoteInvalid: true };
      }

      const balanceKobo = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (!Number.isFinite(balanceKobo) || balanceKobo < chargeKobo) {
        return {
          insufficient: true,
          balanceKobo: Number.isFinite(balanceKobo) ? balanceKobo : 0
        };
      }

      transaction.update(quoteRef, {
        status: 'consumed',
        consumedAt: FieldValue.serverTimestamp(),
        orderId
      });

      transaction.set(walletRef, {
        balanceKobo: balanceKobo - chargeKobo,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      transaction.create(debitRef, {
        userId: uid,
        type: 'rental_purchase',
        amountKobo: chargeKobo,
        status: 'completed',
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.create(orderRef, {
        userId: uid,
        productId,
        days,
        provider: 'smspool',
        quoteId,
        providerPriceUsd,
        exchangeRate: rate,
        markupPercent: MARKUP_PERCENT,
        stockCount: liveStockCount,
        amountKobo: chargeKobo,
        status: 'processing',
        createdAt: FieldValue.serverTimestamp()
      });

      return { existing: false, balanceKobo: balanceKobo - chargeKobo };
    });

    if (reservation.existing) {
      const existing = reservation.order || {};

      return res.status(200).json({
        success: existing.status === 'completed',
        orderId,
        status: existing.status,
        phoneNumber: existing.phoneNumber || null,
        message: 'This purchase request has already been submitted.'
      });
    }

    if ('quoteInvalid' in reservation && reservation.quoteInvalid) {
      return res.status(409).json({ error: 'PRICE_CONFIRMATION_REQUIRED' });
    }

    if ('insufficient' in reservation && reservation.insufficient) {
      return res.status(400).json({
        error: 'INSUFFICIENT_WALLET_BALANCE',
        balanceNaira: reservation.balanceKobo / 100,
        requiredNaira: chargeKobo / 100
      });
    }

    let providerResult: any;

    try {
      providerResult = await purchaseRental(productId, days);
    } catch (providerError) {
      const errorMessage = getErrorMessage(providerError);

      console.error('CLINZY SMSPOOL PURCHASE ERROR:', errorMessage);

      if (isConfirmedProviderRejection(providerError)) {
        await db.runTransaction(async transaction => {
          const orderDoc = await transaction.get(orderRef);
          const walletDoc = await transaction.get(walletRef);
          const refundRef = db.collection('wallet_transactions').doc(`${orderId}_refund`);
          const refundDoc = await transaction.get(refundRef);

          if (!orderDoc.exists || orderDoc.data()?.status !== 'processing' || refundDoc.exists) {
            return;
          }

          const currentBalance = Number(walletDoc.data()?.balanceKobo ?? 0);

          transaction.set(walletRef, {
            balanceKobo: currentBalance + chargeKobo,
            updatedAt: FieldValue.serverTimestamp()
          }, { merge: true });

          transaction.create(refundRef, {
            userId: uid,
            type: 'rental_refund',
            amountKobo: chargeKobo,
            status: 'completed',
            orderId,
            createdAt: FieldValue.serverTimestamp()
          });

          transaction.update(orderRef, {
            status: 'refunded',
            failureReason: errorMessage,
            refundedAt: FieldValue.serverTimestamp()
          });
        });

        return res.status(502).json({
          error: 'PROVIDER_REJECTED_PURCHASE',
          refunded: true,
          message: 'SMSPool rejected the purchase. Your wallet was refunded.'
        });
      }

      await orderRef.update({
        status: 'pending_review',
        failureReason: errorMessage,
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'Purchase outcome is being checked. Do not retry this order.'
      });
    }

    if (!providerResult?.phonenumber || !providerResult?.rental_code) {
      await orderRef.update({
        status: 'pending_review',
        providerResponse: providerResult || null,
        failureReason: 'SMSPool returned an incomplete purchase response.',
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'Supplier response requires manual review. Do not retry.'
      });
    }

    const rentalRef = db.collection('rentals').doc();

    await db.runTransaction(async transaction => {
      transaction.create(rentalRef, {
        userId: uid,
        provider: 'smspool',
        productId,
        days,
        phoneNumber: providerResult.phonenumber,
        rentalCode: providerResult.rental_code,
        status: 'active',
        testPurchase: false,
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.update(orderRef, {
        status: 'completed',
        rentalId: rentalRef.id,
        phoneNumber: providerResult.phonenumber,
        completedAt: FieldValue.serverTimestamp()
      });
    });

    return res.json({
      success: true,
      orderId,
      rentalId: rentalRef.id,
      phoneNumber: providerResult.phonenumber,
      days,
      chargedNaira: chargeKobo / 100,
      provider: 'SMSPool'
    });

  } catch (error) {
    console.error('CLINZY PURCHASE ROUTE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// BEREAL SMS: SERVERS
// ======================================================

rentalsRouter.get('/bereal/servers', requireAuth, async (_req, res, next) => {
  try {
    const result = await getBeRealServers();

    return res.json({
      success: true,
      provider: 'BeReal SMS',
      servers: getArray(result, 'servers')
    });
  } catch (error) {
    console.error('CLINZY BEREAL SERVERS ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// BEREAL SMS: COUNTRIES
// ======================================================

rentalsRouter.get('/bereal/countries', requireAuth, async (req, res, next) => {
  try {
    const server = String(req.query.server || '').trim().toLowerCase();

    console.info('CLINZY BEREAL COUNTRIES REQUEST:', JSON.stringify({ server }));

    if (!/^[a-h]$/.test(server)) {
      return res.status(400).json({ error: 'INVALID_BEREAL_SERVER' });
    }

    const result = await getBeRealCountries(server);
    const countries = getArray(result, 'countries');

    console.info('CLINZY BEREAL COUNTRIES RESPONSE:', JSON.stringify({
      server,
      responseKeys: result && typeof result === 'object' ? Object.keys(result) : [],
      countryCount: countries.length
    }));

    return res.json({
      success: true,
      provider: 'BeReal SMS',
      server,
      countries
    });
  } catch (error) {
    console.error('CLINZY BEREAL COUNTRIES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// BEREAL SMS: SERVICES AND LIVE PRICES
// ======================================================

rentalsRouter.get('/bereal/services', requireAuth, async (req, res, next) => {
  try {
    const server = String(req.query.server || '').trim().toLowerCase();
    const country = String(req.query.country || '').trim();

    console.info('CLINZY BEREAL SERVICES REQUEST:', JSON.stringify({
      server,
      country
    }));

    if (!/^[a-h]$/.test(server)) {
      return res.status(400).json({ error: 'INVALID_BEREAL_SERVER' });
    }

    if (server !== 'a' && !/^[a-z0-9_-]{1,80}$/i.test(country)) {
      return res.status(400).json({ error: 'INVALID_BEREAL_COUNTRY' });
    }

    const result = await getBeRealServices(server, country || 'all');
    const services = getArray(result, 'services');

    console.info('CLINZY BEREAL SERVICES RESPONSE:', JSON.stringify({
      server,
      country: country || 'all',
      responseKeys: result && typeof result === 'object' ? Object.keys(result) : [],
      serviceCount: services.length,
      firstService: services[0] ? {
        code: services[0].code ?? null,
        name: services[0].name ?? null,
        price_ngn: services[0].price_ngn ?? null,
        your_price_ngn: services[0].your_price_ngn ?? null,
        your_price_cents: services[0].your_price_cents ?? null,
        count: services[0].count ?? null
      } : null
    }));

    const formatted = services.map((item: any) => {
      const serviceCode = getBeRealServiceCode(item);
      const supplierPriceKobo = getBeRealSupplierPriceKobo(item);
      const stock = validStockCount(item.count);
      const customerPriceKobo =
        supplierPriceKobo > 0
          ? calculateOtpPrice(supplierPriceKobo)
          : null;

      return {
        service: serviceCode,
        id: serviceCode,
        code: serviceCode,
        name: item.name || serviceCode,
        price_ngn: item.price_ngn ?? null,
        your_price_ngn: item.your_price_ngn ?? null,
        your_price_cents: item.your_price_cents ?? null,
        supplier_price_kobo: supplierPriceKobo > 0
          ? supplierPriceKobo
          : null,
        stock,
        customer_price_kobo: customerPriceKobo,
        customer_price_naira: customerPriceKobo !== null
          ? customerPriceKobo / 100
          : null,
        markup_percent: OTP_MARKUP_PERCENT
      };
    });

    return res.json({
      success: true,
      provider: 'BeReal SMS',
      server,
      country: country || null,
      currency: 'NGN',
      services: formatted
    });
  } catch (error) {
    console.error('CLINZY BEREAL SERVICES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// BEREAL SMS: PURCHASE NUMBER
// ======================================================

rentalsRouter.post('/bereal/purchase', requireAuth, async (req, res, next) => {
  const uid = req.user!.uid;

  try {
    const server = String(req.body?.server || '').trim().toLowerCase();
    const service = String(req.body?.service || '').trim();
    const country = String(req.body?.country || '').trim();
    const operator = String(req.body?.operator || 'any').trim();
    const idempotencyKey = String(req.body?.idempotencyKey || '').trim();

    if (
      !/^[a-h]$/.test(server) ||
      !/^[a-z0-9_-]{1,80}$/i.test(service) ||
      (server !== 'a' && !/^[a-z0-9_-]{1,80}$/i.test(country)) ||
      !/^[a-z0-9_-]{1,80}$/i.test(operator) ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey)
    ) {
      return res.status(400).json({
        error: 'INVALID_BEREAL_PURCHASE_DETAILS'
      });
    }

    const orderId = `bereal_${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions').doc(`${orderId}_debit`);

    // Check idempotency before contacting the supplier or charging again.
    const previousOrder = await orderRef.get();

    if (previousOrder.exists) {
      const existing = previousOrder.data() || {};

      return res.status(200).json({
        success: existing.status === 'completed',
        orderId,
        status: existing.status,
        rentalId: existing.rentalId || null,
        providerOrderId: existing.providerOrderId || null,
        phoneNumber: existing.phoneNumber || null,
        refunded: existing.status === 'refunded',
        message: 'This BeReal purchase request has already been submitted.'
      });
    }

    // Fetch fresh services before charging the customer's wallet.
    const serviceResult = await getBeRealServices(server, country || 'all');
    const services = getArray(serviceResult, 'services');

    const selected = services.find((item: any) =>
      getBeRealServiceCode(item).toLowerCase() === service.toLowerCase()
    );

    if (!selected) {
      return res.status(409).json({
        error: 'BEREAL_SERVICE_UNAVAILABLE'
      });
    }

    const supplierPriceKobo = getBeRealSupplierPriceKobo(selected);
    const stock = validStockCount(selected.count);

    if (!Number.isFinite(supplierPriceKobo) || supplierPriceKobo <= 0) {
      return res.status(502).json({
        error: 'BEREAL_PROVIDER_PRICE_UNAVAILABLE'
      });
    }

    if (stock !== null && stock < 1) {
      return res.status(409).json({
        error: 'BEREAL_OUT_OF_STOCK'
      });
    }

    const chargeKobo = calculateOtpPrice(supplierPriceKobo);

    // Reserve the order and debit the wallet exactly once.
    const reservation = await db.runTransaction(async transaction => {
      const orderDoc = await transaction.get(orderRef);

      if (orderDoc.exists) {
        return { existing: true, order: orderDoc.data() };
      }

      const walletDoc = await transaction.get(walletRef);
      const balanceKobo = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (!Number.isFinite(balanceKobo) || balanceKobo < chargeKobo) {
        return {
          insufficient: true,
          balanceKobo: Number.isFinite(balanceKobo) ? balanceKobo : 0
        };
      }

      transaction.set(walletRef, {
        balanceKobo: balanceKobo - chargeKobo,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      transaction.create(debitRef, {
        userId: uid,
        type: 'otp_purchase',
        provider: 'berealsms',
        amountKobo: chargeKobo,
        status: 'completed',
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.create(orderRef, {
        userId: uid,
        provider: 'berealsms',
        server,
        serviceSlug: service,
        countryId: country || null,
        operator,
        providerPriceKobo: supplierPriceKobo,
        markupPercent: OTP_MARKUP_PERCENT,
        amountKobo: chargeKobo,
        status: 'processing',
        createdAt: FieldValue.serverTimestamp()
      });

      return {
        existing: false,
        balanceKobo: balanceKobo - chargeKobo
      };
    });

    if (reservation.existing) {
      const existing = reservation.order || {};

      return res.status(200).json({
        success: existing.status === 'completed',
        orderId,
        status: existing.status,
        rentalId: existing.rentalId || null,
        providerOrderId: existing.providerOrderId || null,
        phoneNumber: existing.phoneNumber || null,
        refunded: existing.status === 'refunded',
        message: 'This BeReal purchase request has already been submitted.'
      });
    }

    if ('insufficient' in reservation && reservation.insufficient) {
      return res.status(400).json({
        error: 'INSUFFICIENT_WALLET_BALANCE',
        balanceNaira: reservation.balanceKobo / 100,
        requiredNaira: chargeKobo / 100
      });
    }

    let providerResult: any;

    try {
      providerResult = await purchaseBeRealNumber(
        server,
        service,
        country || 'all',
        operator
      );
    } catch (providerError) {
      const errorMessage = getErrorMessage(providerError);

      console.error('CLINZY BEREAL PURCHASE ERROR:', errorMessage);

      if (isConfirmedBeRealRejection(providerError)) {
        await db.runTransaction(async transaction => {
          const orderDoc = await transaction.get(orderRef);
          const walletDoc = await transaction.get(walletRef);
          const refundRef = db.collection('wallet_transactions').doc(`${orderId}_refund`);
          const refundDoc = await transaction.get(refundRef);

          if (
            !orderDoc.exists ||
            orderDoc.data()?.status !== 'processing' ||
            refundDoc.exists
          ) {
            return;
          }

          const currentBalance = Number(walletDoc.data()?.balanceKobo ?? 0);

          if (!Number.isFinite(currentBalance) || currentBalance < 0) {
            throw new Error('INVALID_WALLET_BALANCE');
          }

          transaction.set(walletRef, {
            balanceKobo: currentBalance + chargeKobo,
            updatedAt: FieldValue.serverTimestamp()
          }, { merge: true });

          transaction.create(refundRef, {
            userId: uid,
            type: 'otp_refund',
            provider: 'berealsms',
            amountKobo: chargeKobo,
            status: 'completed',
            orderId,
            createdAt: FieldValue.serverTimestamp()
          });

          transaction.update(orderRef, {
            status: 'refunded',
            failureReason: errorMessage.slice(0, 1000),
            refundedAt: FieldValue.serverTimestamp()
          });
        });

        return res.status(502).json({
          success: false,
          orderId,
          status: 'refunded',
          refunded: true,
          message: 'BeReal rejected the purchase. Your CLINZY wallet was refunded.'
        });
      }

      // Network errors and HTTP 502 are ambiguous.
      // Do not refund automatically and do not submit another supplier order.
      await orderRef.update({
        status: 'pending_review',
        failureReason: errorMessage.slice(0, 1000),
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        refunded: false,
        message: 'Purchase status needs review. Do not retry this order.'
      });
    }

    // Extract the supplier order ID and phone number from supported response shapes.
    let providerOrderId = getBeRealOrderId(providerResult);
    let phoneNumber = getBeRealPhoneNumber(providerResult);
    let finalProviderResult = providerResult;

    // If the purchase response includes an order ID but not the number,
    // retrieve that exact order from BeReal once.
    if (providerOrderId && !phoneNumber) {
      try {
        const orderDetails = await getBeRealOrder(providerOrderId);

        finalProviderResult = {
          purchaseResponse: providerResult,
          orderDetails
        };

        phoneNumber = getBeRealPhoneNumber(orderDetails) || phoneNumber;
        providerOrderId = getBeRealOrderId(orderDetails) || providerOrderId;
      } catch (lookupError) {
        console.error(
          'CLINZY BEREAL ORDER LOOKUP ERROR:',
          getErrorMessage(lookupError)
        );
      }
    }

    const actualCostKobo = getBeRealActualCostKobo(finalProviderResult);
    const finalPriceKobo =
      actualCostKobo > 0 ? actualCostKobo : supplierPriceKobo;
    const orderStatus = getBeRealOrderStatus(finalProviderResult);

    // Without both values, do not create an unusable My Numbers entry.
    // Keep the supplier response and order ID for safe reconciliation.
    if (!providerOrderId || !phoneNumber) {
      await orderRef.update({
        status: 'pending_review',
        providerOrderId: providerOrderId || null,
        phoneNumber: phoneNumber || null,
        providerResponse: finalProviderResult || null,
        failureReason: 'BeReal returned an incomplete purchase response.',
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        providerOrderId: providerOrderId || null,
        phoneNumber: phoneNumber || null,
        refunded: false,
        message: 'Supplier response requires review. Do not retry this order.'
      });
    }

    /*
     * Use a deterministic rental document ID based on the customer's
     * idempotency order ID. This prevents duplicate rental records.
     */
    const rentalRef = db.collection('rentals').doc(orderId);

    await db.runTransaction(async transaction => {
      const latestOrder = await transaction.get(orderRef);
      const existingRental = await transaction.get(rentalRef);

      if (!latestOrder.exists) {
        throw new Error('BEREAL_LOCAL_ORDER_NOT_FOUND');
      }

      const currentOrder = latestOrder.data() || {};

      if (currentOrder.status === 'refunded') {
        throw new Error('BEREAL_ORDER_ALREADY_REFUNDED');
      }

      if (existingRental.exists) {
        const savedRental = existingRental.data() || {};

        if (savedRental.userId !== uid) {
          throw new Error('BEREAL_RENTAL_OWNERSHIP_CONFLICT');
        }

        transaction.update(orderRef, {
          status: 'completed',
          rentalId: rentalRef.id,
          providerOrderId: String(providerOrderId),
          phoneNumber: String(phoneNumber),
          completedAt: FieldValue.serverTimestamp()
        });

        return;
      }

      transaction.create(rentalRef, {
        userId: uid,
        provider: 'berealsms',
        providerOrderId: String(providerOrderId),
        server,
        serviceSlug: service,
        countryId: country || null,
        operator,
        phoneNumber: String(phoneNumber),
        providerPriceKobo: finalPriceKobo,
        amountKobo: chargeKobo,
        status: orderStatus || 'waiting',
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.update(orderRef, {
        status: 'completed',
        rentalId: rentalRef.id,
        providerOrderId: String(providerOrderId),
        phoneNumber: String(phoneNumber),
        providerResponse: finalProviderResult || null,
        completedAt: FieldValue.serverTimestamp()
      });
    });

    return res.json({
      success: true,
      provider: 'BeReal SMS',
      orderId,
      rentalId: rentalRef.id,
      providerOrderId: String(providerOrderId),
      phoneNumber: String(phoneNumber),
      status: orderStatus || 'waiting',
      supplierPriceKobo: finalPriceKobo,
      chargedKobo: chargeKobo,
      chargedNaira: chargeKobo / 100,
      currency: 'NGN'
    });

  } catch (error) {
    console.error('CLINZY BEREAL PURCHASE ROUTE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// ADMIN TEST PURCHASE: SMSPOOL
// ======================================================

rentalsRouter.post(
  '/test-purchase',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const productId = String(req.body?.productId || '');
      const days = Number(req.body?.days);

      if (!productId || days !== 7) {
        return res.status(400).json({
          error: 'TEST_PURCHASE_REQUIRES_PRODUCT_AND_7_DAYS'
        });
      }

      const previous = await db.collection('rentals')
        .where('userId', '==', req.user!.uid)
        .limit(50)
        .get();

      const existing = previous.docs.find(doc => {
        const data = doc.data();
        return data.testPurchase === true && data.status === 'active';
      });

      if (existing) {
        return res.status(409).json({
          error: 'TEST_NUMBER_ALREADY_PURCHASED',
          rentalId: existing.id,
          phoneNumber: existing.data().phoneNumber
        });
      }

      const stock = await getRentalStock(productId, days);

      if (Number(stock.count ?? 0) < 1) {
        return res.status(409).json({ error: 'NO_STOCK_AVAILABLE' });
      }

      const result = await purchaseRental(productId, days);

      const rental = {
        userId: req.user!.uid,
        provider: 'smspool',
        productId,
        days,
        phoneNumber: result.phonenumber,
        rentalCode: result.rental_code,
        status: 'active',
        testPurchase: true,
        createdAt: FieldValue.serverTimestamp()
      };

      const saved = await db.collection('rentals').add(rental);

      return res.json({
        success: true,
        message: 'Seven-day test number purchased.',
        rentalId: saved.id,
        phoneNumber: result.phonenumber,
        days,
        provider: 'SMSPool'
      });
    } catch (error) {
      console.error('CLINZY TEST PURCHASE ERROR:', getErrorMessage(error));
      next(error);
    }
  }
);

// ======================================================
// LIST CUSTOMER NUMBERS
// ======================================================

rentalsRouter.get('/mine', requireAuth, async (req, res, next) => {
  try {
    const snapshot = await db.collection('rentals')
      .where('userId', '==', req.user!.uid)
      .limit(50)
      .get();

    const rentals = snapshot.docs.map(doc => {
      const data = doc.data();

      return {
        id: doc.id,
        phoneNumber: data.phoneNumber,
        provider: data.provider,
        serviceSlug: data.serviceSlug || null,
        countryId: data.countryId || null,
        days: data.days || null,
        status: data.status,
        expiresAt: data.expiresAt || null,
        createdAt: data.createdAt
      };
    });

    return res.json({ success: true, rentals });
  } catch (error) {
    console.error('CLINZY MY NUMBERS ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// RETRIEVE INCOMING SMS
// Supports BeReal SMS and SMSPool.
// ======================================================

rentalsRouter.get('/:rentalId/messages', requireAuth, async (req, res, next) => {
  try {
    const rentalRef = db.collection('rentals').doc(req.params.rentalId);
    const doc = await rentalRef.get();

    if (!doc.exists || doc.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ error: 'RENTAL_NOT_FOUND' });
    }

    const rental = doc.data()!;

    if (rental.provider === 'berealsms') {
      if (!rental.providerOrderId) {
        return res.status(400).json({ error: 'PROVIDER_ORDER_ID_MISSING' });
      }

      const result = await getBeRealOrder(String(rental.providerOrderId));
      const order = result?.order || result?.data?.order || result?.data || result;
      const code = order?.sms_code || order?.code || order?.otp || null;
      const message = order?.sms_text || order?.message || order?.sms || null;

      const update: Record<string, any> = {};

      if (order?.status) update.status = String(order.status);
      if (code) update.code = String(code);
      if (message) update.message = String(message);

      if (Object.keys(update).length > 0) {
        update.updatedAt = FieldValue.serverTimestamp();
        await rentalRef.update(update);
      }

      return res.json({
        success: true,
        provider: 'BeReal SMS',
        status: order?.status || rental.status || null,
        phoneNumber: order?.phone_number || order?.phoneNumber || rental.phoneNumber,
        code: code ? String(code) : null,
        message: message ? String(message) : null,
        sms: message ? String(message) : null
      });
    }

    const rentalCode = rental.rentalCode;

    if (!rentalCode) {
      return res.status(400).json({ error: 'RENTAL_CODE_MISSING' });
    }

    const result = await getRentalMessages(rentalCode);

    return res.json({
      success: true,
      provider: 'SMSPool',
      messages: result.data ?? result.messages ?? result
    });
  } catch (error) {
    console.error('CLINZY SMS RETRIEVAL ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// CANCEL BEREAL OTP AND REFUND AFTER PROVIDER CONFIRMATION
// ======================================================

rentalsRouter.post('/:rentalId/cancel', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const rentalRef = db.collection('rentals').doc(req.params.rentalId);
    const rentalDoc = await rentalRef.get();

    if (!rentalDoc.exists || rentalDoc.data()?.userId !== uid) {
      return res.status(404).json({ error: 'RENTAL_NOT_FOUND' });
    }

    const rental = rentalDoc.data()!;

    if (rental.provider !== 'berealsms' || !rental.providerOrderId) {
      return res.status(400).json({
        error: 'CANCELLATION_NOT_SUPPORTED_FOR_THIS_RENTAL'
      });
    }

    if (rental.status === 'refunded') {
      return res.json({
        success: true,
        refunded: true,
        message: 'This number has already been refunded.'
      });
    }

    const result = await cancelBeRealOrder(String(rental.providerOrderId));
    const order = result?.order || result?.data?.order || result?.data || {};
    const providerStatus = String(order?.status || result?.status || '');
    const refundedCents = Number(
      result?.refunded_cents ?? result?.data?.refunded_cents ?? 0
    );

    const providerRefundConfirmed =
      providerStatus.toLowerCase() === 'cancelled' &&
      Number.isFinite(refundedCents) &&
      refundedCents > 0;

    if (!providerRefundConfirmed) {
      return res.status(409).json({
        success: false,
        refunded: false,
        status: providerStatus || null,
        message: 'BeReal has not confirmed the cancellation and refund. Your wallet has not been credited.'
      });
    }

    const amountKobo = Number(rental.amountKobo);

    if (!Number.isFinite(amountKobo) || amountKobo <= 0) {
      return res.status(500).json({ error: 'INVALID_RENTAL_REFUND_AMOUNT' });
    }

    const walletRef = db.collection('wallets').doc(uid);
    const orderId = String(rental.orderId || rentalRef.id);
    const refundRef = db.collection('wallet_transactions').doc(`${orderId}_refund`);
    const orderRef = rental.orderId
      ? db.collection('rental_orders').doc(String(rental.orderId))
      : null;

    const refundResult = await db.runTransaction(async transaction => {
      const latestRental = await transaction.get(rentalRef);
      const existingRefund = await transaction.get(refundRef);
      const walletDoc = await transaction.get(walletRef);
      const orderDoc = orderRef ? await transaction.get(orderRef) : null;

      if (!latestRental.exists) {
        return { refunded: false, reason: 'RENTAL_NOT_FOUND' };
      }

      if (
        existingRefund.exists ||
        latestRental.data()?.status === 'refunded'
      ) {
        return { refunded: true, alreadyRefunded: true };
      }

      const currentBalance = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (!Number.isFinite(currentBalance) || currentBalance < 0) {
        throw new Error('INVALID_WALLET_BALANCE');
      }

      transaction.set(walletRef, {
        balanceKobo: currentBalance + amountKobo,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      transaction.create(refundRef, {
        userId: uid,
        type: 'otp_refund',
        amountKobo,
        status: 'completed',
        orderId,
        rentalId: rentalRef.id,
        provider: 'berealsms',
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.update(rentalRef, {
        status: 'refunded',
        refundedAt: FieldValue.serverTimestamp()
      });

      if (orderRef && orderDoc?.exists) {
        transaction.update(orderRef, {
          status: 'refunded',
          refundedAt: FieldValue.serverTimestamp()
        });
      }

      return { refunded: true, alreadyRefunded: false };
    });

    return res.json({
      success: true,
      refunded: refundResult.refunded,
      alreadyRefunded: refundResult.alreadyRefunded || false,
      refundedNaira: amountKobo / 100,
      provider: 'BeReal SMS'
    });

  } catch (error) {
    console.error('CLINZY BEREAL CANCELLATION ERROR:', getErrorMessage(error));
    next(error);
  }
});
