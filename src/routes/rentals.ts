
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
  getSocioServices,
  getSocioCountries,
  getSocioPrices,
  purchaseSocioNumber,
  getSocioRental,
  cancelSocioRental
} from '../providers/sociosms';

import {
  getRentNumberServices,
  getRentNumberCountries,
  getRentNumberPrices,
  purchaseRentNumber,
  getRentNumberMessages,
  cancelRentNumber
} from '../providers/rentnumber';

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

function calculateOtpPrice(providerNaira: number): number {
  if (!Number.isFinite(providerNaira) || providerNaira <= 0) {
    throw new Error('Invalid OTP provider price.');
  }

  return Math.ceil(providerNaira * (1 + OTP_MARKUP_PERCENT / 100) * 100);
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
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

function isConfirmedSocioSMSRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  try {
    const details = JSON.parse(error.message);

    if (details.provider !== 'SocioSMS') return false;

    const status = Number(details.status);
    const code = String(details.response?.error?.code || '');

    const confirmedRejections: Record<number, string[]> = {
      400: ['service_unsupported', 'country_unsupported'],
      402: ['insufficient_funds'],
      409: ['price_changed'],
      503: ['no_numbers']
    };

    return confirmedRejections[status]?.includes(code) === true;
  } catch {
    return false;
  }
}

// Only refund RentNumber purchases when the API returned a definitive
// client-side rejection. Network failures and server errors remain pending.
function isConfirmedRentNumberRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  try {
    const details = JSON.parse(error.message);

    return (
      details.provider === 'RentNumber' &&
      Number(details.status) >= 400 &&
      Number(details.status) < 500 &&
      details.response?.success === false
    );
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

// ======================================================
// RENTNUMBER HELPERS
// ======================================================

async function findRentNumberCountry(countryInput: string): Promise<any | null> {
  const result = await getRentNumberCountries();
  const countries = getArray(result, 'data');

  return countries.find(country =>
    String(country.id) === countryInput ||
    String(country.iso_code || '').toUpperCase() === countryInput.toUpperCase()
  ) || null;
}

function rentNumberPriceRows(result: any): any[] {
  return getArray(result, 'data');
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
// OTP SERVICES - RENTNUMBER
// ======================================================

rentalsRouter.get('/otp/services', requireAuth, async (_req, res, next) => {
  try {
    const result = await getRentNumberServices();
    const services = getArray(result, 'data');

    return res.json({
      success: true,
      provider: 'RentNumber',
      services: services.map(service => ({
        ...service,
        id: service.id,
        slug: service.slug,
        name: service.name,
        provider_count: service.provider_count,
        min_price: service.min_price
      }))
    });
  } catch (error) {
    console.error('CLINZY RENTNUMBER SERVICES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// OTP COUNTRIES - RENTNUMBER
// ======================================================

rentalsRouter.get('/otp/countries', requireAuth, async (_req, res, next) => {
  try {
    const result = await getRentNumberCountries();
    const countries = getArray(result, 'data');

    return res.json({
      success: true,
      provider: 'RentNumber',
      countries: countries.map(country => ({
        id: String(country.id),
        country_id: country.id,
        iso_code: country.iso_code,
        name: country.name,
        country_name: country.name,
        flag: country.flag || null,
        stock: null,
        final_price: null,
        customer_price_naira: null
      }))
    });
  } catch (error) {
    console.error('CLINZY RENTNUMBER COUNTRIES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// LIVE OTP PRICES - RENTNUMBER
// ======================================================

rentalsRouter.get('/otp/prices', requireAuth, async (req, res, next) => {
  try {
    const service = String(req.query.service || '').trim();
    const countryInput = String(req.query.countryId || '').trim();

    if (
      !/^[a-z0-9-]{1,80}$/i.test(service) ||
      !/^[a-z0-9]{2,12}$/i.test(countryInput)
    ) {
      return res.status(400).json({
        error: 'INVALID_OTP_SELECTION'
      });
    }

    const country = await findRentNumberCountry(countryInput);

    if (!country) {
      return res.status(404).json({
        error: 'OTP_COUNTRY_NOT_FOUND'
      });
    }

    const countryNumericId = Number(country.id);

    if (!Number.isInteger(countryNumericId) || countryNumericId < 1) {
      return res.status(502).json({
        error: 'INVALID_PROVIDER_COUNTRY_ID'
      });
    }

    const result = await getRentNumberPrices(service, countryNumericId);
    const rows = rentNumberPriceRows(result);

    const prices = rows.map(item => {
      const supplierPrice = Number(item.final_price);

      return {
        id: String(item.id),
        pricingId: String(item.id),
        providerName: item.provider_name || null,
        server: item.provider_name || '',
        final_price: supplierPrice,
        stock: item.stock ?? 0,
        rental_type: item.rental_type || 'short',
        customer_price_naira:
          Number.isFinite(supplierPrice) && supplierPrice > 0
            ? calculateOtpPrice(supplierPrice) / 100
            : null,
        markup_percent: OTP_MARKUP_PERCENT
      };
    });

    return res.json({
      success: true,
      provider: 'RentNumber',
      service,
      countryId: String(country.iso_code || country.id),
      countryNumericId,
      prices
    });
  } catch (error) {
    console.error('CLINZY RENTNUMBER PRICE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// PURCHASE OTP NUMBER - RENTNUMBER
// ======================================================

rentalsRouter.post('/otp/purchase', requireAuth, async (req, res, next) => {
  const uid = req.user!.uid;

  try {
    const serviceSlug = String(req.body?.serviceSlug || '').trim();
    const countryId = String(req.body?.countryId || '').trim();
    const pricingId = String(req.body?.pricingId || '').trim();
    const idempotencyKey = String(req.body?.idempotencyKey || '');

    if (
      !/^[a-z0-9-]{1,80}$/i.test(serviceSlug) ||
      !/^[a-z0-9]{2,12}$/i.test(countryId) ||
      !/^\d{1,20}$/.test(pricingId) ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey)
    ) {
      return res.status(400).json({
        error: 'INVALID_OTP_PURCHASE_DETAILS'
      });
    }

    const country = await findRentNumberCountry(countryId);

    if (!country) {
      return res.status(404).json({ error: 'OTP_COUNTRY_NOT_FOUND' });
    }

    const countryNumericId = Number(country.id);
    const selectedPricingId = Number(pricingId);

    if (
      !Number.isInteger(countryNumericId) ||
      countryNumericId < 1 ||
      !Number.isInteger(selectedPricingId) ||
      selectedPricingId < 1
    ) {
      return res.status(400).json({ error: 'INVALID_OTP_PURCHASE_DETAILS' });
    }

    // Recheck supplier prices and stock before charging the customer.
    const priceResult = await getRentNumberPrices(serviceSlug, countryNumericId);
    const availablePrices = rentNumberPriceRows(priceResult);

    const selectedPrice = availablePrices.find(
      item => Number(item.id) === selectedPricingId
    );

    if (!selectedPrice) {
      return res.status(409).json({
        error: 'OTP_PRICE_NO_LONGER_AVAILABLE',
        message: 'This number price is no longer available. Refresh prices.'
      });
    }

    const supplierPrice = Number(selectedPrice.final_price);
    const stock = selectedPrice.stock;

    if (!Number.isFinite(supplierPrice) || supplierPrice <= 0) {
      return res.status(502).json({
        error: 'OTP_PROVIDER_PRICE_UNAVAILABLE'
      });
    }

    if (stock !== null && stock !== undefined && Number(stock) < 1) {
      return res.status(409).json({ error: 'OTP_OUT_OF_STOCK' });
    }

    const chargeKobo = calculateOtpPrice(supplierPrice);
    const orderId = `otp_${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions').doc(`${orderId}_debit`);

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
        amountKobo: chargeKobo,
        status: 'completed',
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.create(orderRef, {
        userId: uid,
        provider: 'rentnumber',
        serviceSlug,
        countryId: String(country.iso_code || country.id),
        countryNumericId,
        pricingId: String(selectedPricingId),
        providerPriceNaira: supplierPrice,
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
        phoneNumber: existing.phoneNumber || null,
        message: 'This OTP purchase request has already been submitted.'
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
      // max_price is a supplier-side cap in NGN.
      providerResult = await purchaseRentNumber(
        selectedPricingId,
        supplierPrice
      );
    } catch (providerError) {
      const errorMessage = getErrorMessage(providerError);

      console.error('CLINZY RENTNUMBER PURCHASE ERROR:', errorMessage);

      if (isConfirmedRentNumberRejection(providerError)) {
        let safelyRefunded = false;

        try {
          await db.runTransaction(async transaction => {
            const refundRef = db.collection('wallet_transactions')
              .doc(`${orderId}_refund`);

            const orderDoc = await transaction.get(orderRef);
            const walletDoc = await transaction.get(walletRef);
            const refundDoc = await transaction.get(refundRef);

            if (!orderDoc.exists || !walletDoc.exists) {
              throw new Error('REFUND_RECORD_MISSING');
            }

            if (
              orderDoc.data()?.status === 'refunded' ||
              refundDoc.exists
            ) {
              safelyRefunded = true;
              return;
            }

            if (orderDoc.data()?.status !== 'processing') {
              throw new Error('ORDER_NOT_PROCESSING');
            }

            const currentBalance = Number(walletDoc.data()?.balanceKobo ?? 0);

            if (!Number.isFinite(currentBalance) || currentBalance < 0) {
              throw new Error('INVALID_WALLET_BALANCE');
            }

            transaction.update(walletRef, {
              balanceKobo: currentBalance + chargeKobo,
              updatedAt: FieldValue.serverTimestamp()
            });

            transaction.create(refundRef, {
              userId: uid,
              orderId,
              amountKobo: chargeKobo,
              type: 'otp_refund',
              status: 'completed',
              provider: 'RentNumber',
              createdAt: FieldValue.serverTimestamp()
            });

            transaction.update(orderRef, {
              status: 'refunded',
              failureReason: errorMessage.slice(0, 1000),
              refundedAt: FieldValue.serverTimestamp(),
              updatedAt: FieldValue.serverTimestamp()
            });

            safelyRefunded = true;
          });
        } catch (refundError) {
          console.error(
            'CLINZY RENTNUMBER REFUND ERROR:',
            getErrorMessage(refundError)
          );
        }

        if (safelyRefunded) {
          return res.status(502).json({
            success: false,
            orderId,
            status: 'refunded',
            refunded: true,
            message: 'RentNumber rejected the purchase. Your CLINZY wallet has been refunded.'
          });
        }
      }

      await orderRef.set({
        status: 'pending_review',
        failureReason: errorMessage.slice(0, 1000),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        refunded: false,
        message: 'Purchase status needs review. Your wallet has not been automatically refunded.'
      });
    }

    const rentRentalId = providerResult?.rental_id;
    const phoneNumber = providerResult?.phone;
    const actualCost = Number(providerResult?.cost);

    if (
      rentRentalId === undefined ||
      rentRentalId === null ||
      !phoneNumber ||
      !Number.isFinite(actualCost) ||
      actualCost <= 0
    ) {
      await orderRef.set({
        status: 'pending_review',
        failureReason: 'RentNumber returned an incomplete purchase response.',
        providerResponse: providerResult || null,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        refunded: false,
        message: 'Supplier response requires review. Do not retry this order.'
      });
    }

    const rentalRef = db.collection('rentals').doc();

    await db.runTransaction(async transaction => {
      transaction.create(rentalRef, {
        userId: uid,
        provider: 'rentnumber',
        providerRentalId: String(rentRentalId),
        phoneNumber: String(phoneNumber),
        serviceSlug,
        countryId: String(country.iso_code || country.id),
        countryNumericId,
        pricingId: String(selectedPricingId),
        providerPriceNaira: actualCost,
        amountKobo: chargeKobo,
        status: providerResult.status || 'waiting',
        expiresAt: providerResult.expires_at || null,
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.update(orderRef, {
        status: 'completed',
        rentalId: rentalRef.id,
        phoneNumber: String(phoneNumber),
        providerRentalId: String(rentRentalId),
        providerActualCostNaira: actualCost,
        completedAt: FieldValue.serverTimestamp()
      });
    });

    return res.json({
      success: true,
      provider: 'RentNumber',
      orderId,
      rentalId: rentalRef.id,
      providerRentalId: String(rentRentalId),
      phoneNumber: String(phoneNumber),
      status: providerResult.status || 'waiting',
      expiresAt: providerResult.expires_at || null,
      supplierPriceNaira: actualCost,
      chargedNaira: chargeKobo / 100,
      currency: 'NGN'
    });

  } catch (error) {
    console.error('CLINZY OTP PURCHASE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// LEGACY SOCIOSMS SERVICE/CATALOGUE ROUTES
// Kept for old SocioSMS rental records and compatibility.
// ======================================================

rentalsRouter.get('/otp/legacy/sociosms/services', requireAuth, async (_req, res, next) => {
  try {
    const result = await getSocioServices();

    return res.json({
      success: true,
      provider: 'SocioSMS',
      services: getArray(result, 'services')
    });
  } catch (error) {
    next(error);
  }
});

rentalsRouter.get('/otp/legacy/sociosms/countries', requireAuth, async (req, res, next) => {
  try {
    const service = String(req.query.service || 'whatsapp');

    if (!/^[a-zA-Z0-9_-]{1,80}$/.test(service)) {
      return res.status(400).json({ error: 'INVALID_OTP_SERVICE' });
    }

    const result = await getSocioCountries(service);
    const countries = getArray(result, 'countries');

    return res.json({
      success: true,
      provider: 'SocioSMS',
      service,
      countries: countries.map(country => ({
        ...country,
        id: country.country_code,
        country_id: country.country_code,
        iso_code: country.country_code,
        name: country.country_name,
        country_name: country.country_name,
        flag: country.flag || null,
        stock: country.stock ?? 0,
        final_price: country.price_ngn ?? null,
        customer_price_naira:
          Number(country.price_ngn) > 0
            ? calculateOtpPrice(Number(country.price_ngn)) / 100
            : null
      }))
    });
  } catch (error) {
    next(error);
  }
});

rentalsRouter.get('/otp/legacy/sociosms/prices', requireAuth, async (req, res, next) => {
  try {
    const service = String(req.query.service || '');
    const country = String(req.query.countryId || '');

    if (
      !/^[a-zA-Z0-9_-]{1,80}$/.test(service) ||
      !/^[a-zA-Z]{2,3}$/.test(country)
    ) {
      return res.status(400).json({ error: 'INVALID_OTP_SELECTION' });
    }

    const result = await getSocioPrices(service, country.toUpperCase());
    const servers = getArray(result, 'servers');

    return res.json({
      success: true,
      provider: 'SocioSMS',
      service,
      countryId: country.toUpperCase(),
      prices: servers.map(item => {
        const supplierPrice = Number(item.price_ngn);
        const server = String(item.server || '');

        return {
          ...item,
          id: server,
          pricingId: server,
          server,
          final_price: supplierPrice,
          stock: item.stock ?? 0,
          customer_price_naira:
            Number.isFinite(supplierPrice) && supplierPrice > 0
              ? calculateOtpPrice(supplierPrice) / 100
              : null,
          markup_percent: OTP_MARKUP_PERCENT
        };
      })
    });
  } catch (error) {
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
// Supports RentNumber, legacy SocioSMS and SMSPool.
// ======================================================

rentalsRouter.get('/:rentalId/messages', requireAuth, async (req, res, next) => {
  try {
    const doc = await db.collection('rentals')
      .doc(req.params.rentalId)
      .get();

    if (!doc.exists || doc.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ error: 'RENTAL_NOT_FOUND' });
    }

    const rental = doc.data()!;

    if (rental.provider === 'rentnumber') {
      if (!rental.providerRentalId) {
        return res.status(400).json({ error: 'PROVIDER_RENTAL_ID_MISSING' });
      }

      const result = await getRentNumberMessages(
        String(rental.providerRentalId)
      );

      const rentRental = result?.rental || result;
      const update: Record<string, any> = {};

      if (rentRental?.status) update.status = rentRental.status;
      if (rentRental?.code) update.code = String(rentRental.code);
      if (rentRental?.sms) update.message = String(rentRental.sms);

      if (Object.keys(update).length > 0) {
        update.updatedAt = FieldValue.serverTimestamp();
        await db.collection('rentals').doc(req.params.rentalId).update(update);
      }

      return res.json({
        success: true,
        provider: 'RentNumber',
        status: rentRental?.status || rental.status || null,
        phoneNumber: rentRental?.phone || rental.phoneNumber,
        code: rentRental?.code || null,
        message: rentRental?.sms || null,
        sms: rentRental?.sms || null,
        expiresAt: rentRental?.expires_at || rental.expiresAt || null
      });
    }

    if (rental.provider === 'sociosms') {
      if (!rental.providerRentalId) {
        return res.status(400).json({ error: 'PROVIDER_RENTAL_ID_MISSING' });
      }

      const result = await getSocioRental(String(rental.providerRentalId));
      const socioRental = result?.rental || result;
      const update: Record<string, any> = {};

      if (socioRental?.status) update.status = socioRental.status;
      if (socioRental?.code) update.code = String(socioRental.code);

      if (Object.keys(update).length > 0) {
        update.updatedAt = FieldValue.serverTimestamp();
        await db.collection('rentals').doc(req.params.rentalId).update(update);
      }

      return res.json({
        success: true,
        provider: 'SocioSMS',
        status: socioRental?.status || rental.status || null,
        phoneNumber: socioRental?.phone || rental.phoneNumber,
        code: socioRental?.code || null,
        message: socioRental?.message || null,
        sms: socioRental?.message || null,
        expiresAt: socioRental?.expires_at || rental.expiresAt || null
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
// CANCEL OTP AND REFUND ONLY AFTER PROVIDER CONFIRMATION
// Supports RentNumber and legacy SocioSMS.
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

    if (
      !['rentnumber', 'sociosms'].includes(String(rental.provider)) ||
      !rental.providerRentalId
    ) {
      return res.status(400).json({
        error: 'CANCELLATION_NOT_SUPPORTED_FOR_THIS_RENTAL'
      });
    }

    if (rental.status === 'refunded') {
      return res.json({
        success: true,
        refunded: true,
        message: 'This OTP rental has already been refunded.'
      });
    }

    let providerRefundConfirmed = false;
    let providerStatus: string | null = null;

    if (rental.provider === 'rentnumber') {
      const result = await cancelRentNumber(String(rental.providerRentalId));

      providerStatus = result?.status || null;
      providerRefundConfirmed =
        result?.success === true &&
        result?.refunded === true &&
        Number(result?.amount) > 0;

      if (!providerRefundConfirmed) {
        return res.status(409).json({
          success: false,
          refunded: false,
          status: providerStatus,
          message: 'RentNumber has not confirmed the refund. Your wallet has not been credited.'
        });
      }
    } else {
      const result = await cancelSocioRental(String(rental.providerRentalId));

      providerStatus = result?.status || null;

      if (result?.queued === true || result?.status === 'cancelling') {
        await rentalRef.update({
          status: 'cancelling',
          updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(202).json({
          success: false,
          refunded: false,
          status: 'cancelling',
          message: 'Cancellation is queued. Your wallet will only be credited after the supplier confirms the refund.'
        });
      }

      providerRefundConfirmed =
        result?.ok === true &&
        Number(result?.refunded_ngn) > 0;

      if (!providerRefundConfirmed) {
        return res.status(409).json({
          success: false,
          refunded: false,
          status: providerStatus,
          message: 'SocioSMS has not confirmed a refund. Your wallet has not been credited.'
        });
      }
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
        provider: rental.provider,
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
      provider: rental.provider
    });

  } catch (error) {
    console.error('CLINZY OTP CANCELLATION ERROR:', getErrorMessage(error));
    next(error);
  }
});
