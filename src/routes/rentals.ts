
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
  cancelSocioRental,
  finishSocioRental
} from '../providers/sociosms';

export const rentalsRouter = Router();

const MARKUP_PERCENT = 20;
const RENTAL_QUOTE_LIFETIME_MS = 5 * 60 * 1000;

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function getArray(result: any, key: string): any[] {
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.[key])) return result[key];
  if (Array.isArray(result?.data?.[key])) return result.data[key];
  if (Array.isArray(result?.data)) return result.data;
  return [];
}

function getExchangeRate(): number {
  const raw = process.env.RENTAL_USD_NGN_RATE;
  const rate = Number(raw);

  if (!raw || !Number.isFinite(rate) || rate <= 0) {
    throw new Error('RENTAL_USD_NGN_RATE is missing or invalid in Render.');
  }

  return rate;
}

function calculateSmsPoolPrice(providerUsd: number, rate: number): number {
  if (!Number.isFinite(providerUsd) || providerUsd <= 0) {
    throw new Error('Invalid SMSPool rental price.');
  }

  return Math.ceil(
    providerUsd * rate * (1 + MARKUP_PERCENT / 100) * 100
  );
}

function calculateSocioPrice(providerNgn: number): number {
  if (!Number.isFinite(providerNgn) || providerNgn <= 0) {
    throw new Error('Invalid SocioSMS price.');
  }

  return Math.ceil(providerNgn * 100 * (1 + MARKUP_PERCENT / 100));
}

function validStockCount(value: unknown): number | null {
  const count = Number(value);

  if (!Number.isInteger(count) || !Number.isFinite(count) || count < 0) {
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

function isConfirmedSmsPoolRejection(error: unknown): boolean {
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

function getSocioRentalObject(result: any): any {
  return (
    result?.rental ||
    result?.data?.rental ||
    result?.data?.data?.rental ||
    result?.data ||
    result?.result?.rental ||
    result?.result ||
    result ||
    {}
  );
}

function getSocioRentalId(result: any): string | null {
  const rental = getSocioRentalObject(result);
  const value = rental?.id ?? rental?.rental_id ?? rental?.rentalId;

  if (value === undefined || value === null || String(value).trim() === '') {
    return null;
  }

  return String(value).trim();
}

function getSocioPhone(result: any): string | null {
  const rental = getSocioRentalObject(result);
  const value =
    rental?.phone ??
    rental?.phone_number ??
    rental?.phoneNumber ??
    rental?.number ??
    rental?.msisdn;

  if (value === undefined || value === null || !String(value).trim()) {
    return null;
  }

  return String(value).trim();
}

function getSocioStatus(result: any): string {
  const rental = getSocioRentalObject(result);
  return String(rental?.status || 'waiting').toLowerCase();
}

function getSocioCode(result: any): string | null {
  const rental = getSocioRentalObject(result);
  const value = rental?.code ?? rental?.otp ?? rental?.sms_code;

  return value ? String(value) : null;
}

function getSocioMessage(result: any): string | null {
  const rental = getSocioRentalObject(result);
  const value = rental?.message ?? rental?.sms ?? rental?.sms_text;

  return value ? String(value) : null;
}

function getSocioPrice(result: any): number {
  const rental = getSocioRentalObject(result);
  const value = Number(rental?.price_ngn ?? rental?.price ?? 0);

  return Number.isFinite(value) && value > 0 ? value : 0;
}

function getSocioProviderRejection(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  try {
    const details = JSON.parse(error.message);

    return (
      details.provider === 'SocioSMS' &&
      [400, 401, 402, 403, 404, 422].includes(Number(details.status))
    );
  } catch {
    return false;
  }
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
    const customerPriceKobo = calculateSmsPoolPrice(providerPriceUsd, rate);
    const now = Date.now();
    const expiresAt = now + RENTAL_QUOTE_LIFETIME_MS;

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
        expiresAt: Timestamp.fromMillis(expiresAt)
      });

      quoteId = quoteRef.id;
    }

    return res.json({
      success: true,
      provider: 'SMSPool',
      productId,
      days,
      quoteId,
      expiresAt: quoteId ? new Date(expiresAt).toISOString() : null,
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

    const previous = await orderRef.get();

    if (previous.exists) {
      const data = previous.data() || {};

      return res.json({
        success: data.status === 'completed',
        orderId,
        status: data.status,
        phoneNumber: data.phoneNumber || null,
        message: 'This purchase request has already been submitted.'
      });
    }

    const quoteDoc = await quoteRef.get();

    if (!quoteDoc.exists) {
      return res.status(409).json({ error: 'PRICE_CONFIRMATION_REQUIRED' });
    }

    const quote = quoteDoc.data()!;

    if (
      quote.userId !== uid ||
      quote.provider !== 'smspool' ||
      quote.status !== 'active' ||
      quoteHasExpired(quote)
    ) {
      return res.status(409).json({ error: 'PRICE_CONFIRMATION_REQUIRED' });
    }

    const productId = String(quote.productId || '');
    const days = Number(quote.days);
    const stock = await getRentalStock(productId, days);
    const stockCount = validStockCount(stock?.count);
    const providerPriceUsd = Number(stock?.price);

    if (
      stockCount === null ||
      stockCount < 1 ||
      !Number.isFinite(providerPriceUsd) ||
      providerPriceUsd <= 0
    ) {
      return res.status(409).json({
        error: 'SUPPLIER_STOCK_OR_PRICE_CHANGED'
      });
    }

    const rate = getExchangeRate();
    const chargeKobo = calculateSmsPoolPrice(providerPriceUsd, rate);

    if (
      quoteHasExpired(quote) ||
      Number(quote.stockCount) !== stockCount ||
      Number(quote.providerPriceUsd) !== providerPriceUsd ||
      Number(quote.exchangeRate) !== rate ||
      Number(quote.amountKobo) !== chargeKobo
    ) {
      return res.status(409).json({
        error: 'PRICE_CONFIRMATION_REQUIRED',
        message: 'Supplier price or stock changed. Please refresh your quote.'
      });
    }

    const reservation = await db.runTransaction(async transaction => {
      const orderDoc = await transaction.get(orderRef);
      const currentQuote = await transaction.get(quoteRef);
      const walletDoc = await transaction.get(walletRef);

      if (orderDoc.exists) {
        return { existing: true, order: orderDoc.data() };
      }

      if (
        !currentQuote.exists ||
        currentQuote.data()?.status !== 'active' ||
        quoteHasExpired(currentQuote.data())
      ) {
        return { invalid: true };
      }

      const balance = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (!Number.isFinite(balance) || balance < chargeKobo) {
        return { insufficient: true, balance };
      }

      transaction.update(quoteRef, {
        status: 'consumed',
        consumedAt: FieldValue.serverTimestamp(),
        orderId
      });

      transaction.set(walletRef, {
        balanceKobo: balance - chargeKobo,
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
        amountKobo: chargeKobo,
        status: 'processing',
        createdAt: FieldValue.serverTimestamp()
      });

      return { insufficient: false };
    });

    if (reservation.existing) {
      const data = reservation.order || {};

      return res.json({
        success: data.status === 'completed',
        orderId,
        status: data.status,
        phoneNumber: data.phoneNumber || null
      });
    }

    if (reservation.invalid) {
      return res.status(409).json({ error: 'PRICE_CONFIRMATION_REQUIRED' });
    }

    if (reservation.insufficient) {
      return res.status(400).json({
        error: 'INSUFFICIENT_WALLET_BALANCE',
        balanceNaira: reservation.balance / 100,
        requiredNaira: chargeKobo / 100
      });
    }

    let providerResult: any;

    try {
      providerResult = await purchaseRental(productId, days);
    } catch (providerError) {
      const message = getErrorMessage(providerError);

      if (isConfirmedSmsPoolRejection(providerError)) {
        await db.runTransaction(async transaction => {
          const orderDoc = await transaction.get(orderRef);
          const walletDoc = await transaction.get(walletRef);
          const refundRef = db.collection('wallet_transactions').doc(`${orderId}_refund`);
          const refundDoc = await transaction.get(refundRef);

          if (
            !orderDoc.exists ||
            orderDoc.data()?.status !== 'processing' ||
            refundDoc.exists
          ) return;

          const balance = Number(walletDoc.data()?.balanceKobo ?? 0);

          transaction.set(walletRef, {
            balanceKobo: balance + chargeKobo,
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
            failureReason: message,
            refundedAt: FieldValue.serverTimestamp()
          });
        });

        return res.status(502).json({
          error: 'PROVIDER_REJECTED_PURCHASE',
          refunded: true
        });
      }

      await orderRef.update({
        status: 'pending_review',
        failureReason: message,
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'Purchase outcome is being checked. Do not retry.'
      });
    }

    if (!providerResult?.phonenumber || !providerResult?.rental_code) {
      await orderRef.update({
        status: 'pending_review',
        providerResponse: providerResult || null,
        failureReason: 'Incomplete SMSPool purchase response.',
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'Supplier response requires review. Do not retry.'
      });
    }

    const rentalRef = db.collection('rentals').doc(orderId);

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
        amountKobo: chargeKobo,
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
    console.error('CLINZY SMSPOOL PURCHASE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// SOCIOSMS: SERVICES
// ======================================================

rentalsRouter.get('/sociosms/services', requireAuth, async (_req, res, next) => {
  try {
    const result = await getSocioServices();

    return res.json({
      success: true,
      provider: 'SocioSMS',
      services: getArray(result, 'services')
    });
  } catch (error) {
    console.error('SOCIOSMS SERVICES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// SOCIOSMS: COUNTRIES FOR A SERVICE
// ======================================================

rentalsRouter.get('/sociosms/countries', requireAuth, async (req, res, next) => {
  try {
    const service = String(req.query.service || '').trim();

    if (!service || service.length > 100) {
      return res.status(400).json({ error: 'SERVICE_REQUIRED' });
    }

    const result = await getSocioCountries(service);

    return res.json({
      success: true,
      provider: 'SocioSMS',
      service,
      countries: getArray(result, 'countries')
    });
  } catch (error) {
    console.error('SOCIOSMS COUNTRIES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// SOCIOSMS: PRICES AND SERVERS
// ======================================================

rentalsRouter.get('/sociosms/prices', requireAuth, async (req, res, next) => {
  try {
    const service = String(req.query.service || '').trim();
    const country = String(req.query.country || '').trim();

    if (!service || !country) {
      return res.status(400).json({
        error: 'SERVICE_AND_COUNTRY_REQUIRED'
      });
    }

    const result = await getSocioPrices(service, country);
    const servers = getArray(result, 'servers').map((item: any) => {
      const supplierPrice = Number(item.price_ngn ?? 0);
      const customerPriceKobo =
        supplierPrice > 0 ? calculateSocioPrice(supplierPrice) : null;

      return {
        ...item,
        currency: 'NGN',
        customer_price_ngn:
          customerPriceKobo !== null ? customerPriceKobo / 100 : null,
        markup_percent: MARKUP_PERCENT
      };
    });

    return res.json({
      success: true,
      provider: 'SocioSMS',
      service,
      country,
      currency: 'NGN',
      servers
    });
  } catch (error) {
    console.error('SOCIOSMS PRICES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// SOCIOSMS: CUSTOMER PURCHASE
// ======================================================

rentalsRouter.post('/sociosms/purchase', requireAuth, async (req, res, next) => {
  const uid = req.user!.uid;

  try {
    const service = String(req.body?.service || '').trim();
    const country = String(req.body?.country || '').trim();
    const server = String(req.body?.server || '').trim();
    const idempotencyKey = String(req.body?.idempotencyKey || '');
    const maxPriceNgn =
      req.body?.maxPriceNgn === undefined
        ? undefined
        : Number(req.body.maxPriceNgn);

    if (
      !service ||
      !country ||
      service.length > 100 ||
      country.length > 20 ||
      (server && !/^[A-F]$/i.test(server)) ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey) ||
      (maxPriceNgn !== undefined &&
        (!Number.isFinite(maxPriceNgn) || maxPriceNgn <= 0))
    ) {
      return res.status(400).json({ error: 'INVALID_PURCHASE_DETAILS' });
    }

    const orderId = `${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions').doc(`${orderId}_debit`);
    const rentalRef = db.collection('rentals').doc(orderId);

    // Idempotency check: never submit a second supplier purchase for the same key.
    const previous = await orderRef.get();

    if (previous.exists) {
      const data = previous.data() || {};

      return res.status(200).json({
        success: data.status === 'completed',
        orderId,
        status: data.status,
        rentalId: data.rentalId || null,
        phoneNumber: data.phoneNumber || null,
        message: 'This purchase request has already been submitted. Do not retry with a new key.'
      });
    }

    // Get the current supplier offer before creating the local order.
    const priceResult = await getSocioPrices(service, country);
    const offers = getArray(priceResult, 'servers');

    const selectedOffer = offers.find((item: any) =>
      server
        ? String(item.server || '').toUpperCase() === server.toUpperCase()
        : true
    );

    if (!selectedOffer) {
      return res.status(409).json({
        error: 'SOCIOSMS_OFFER_UNAVAILABLE'
      });
    }

    const supplierPriceNgn = Number(selectedOffer.price_ngn);

    if (!Number.isFinite(supplierPriceNgn) || supplierPriceNgn <= 0) {
      return res.status(502).json({
        error: 'SOCIOSMS_PRICE_UNAVAILABLE'
      });
    }

    if (
      maxPriceNgn !== undefined &&
      supplierPriceNgn > maxPriceNgn
    ) {
      return res.status(409).json({
        error: 'PRICE_LIMIT_EXCEEDED',
        supplierPriceNgn
      });
    }

    const chargeKobo = calculateSocioPrice(supplierPriceNgn);

    // Check available customer balance and create a pending order.
    // No customer money is deducted at this stage.
    const reservation = await db.runTransaction(async transaction => {
      const orderDoc = await transaction.get(orderRef);
      const walletDoc = await transaction.get(walletRef);

      if (orderDoc.exists) {
        return { existing: true, order: orderDoc.data() };
      }

      const balance = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (!Number.isFinite(balance) || balance < chargeKobo) {
        return {
          insufficient: true,
          balance: Number.isFinite(balance) ? balance : 0
        };
      }

      transaction.create(orderRef, {
        userId: uid,
        provider: 'sociosms',
        serviceSlug: service,
        countryId: country,
        server: server || selectedOffer.server || null,
        providerPriceNgn: supplierPriceNgn,
        markupPercent: MARKUP_PERCENT,
        amountKobo: chargeKobo,
        status: 'supplier_processing',
        createdAt: FieldValue.serverTimestamp()
      });

      return { insufficient: false };
    });

    if (reservation.existing) {
      const data = reservation.order || {};

      return res.status(200).json({
        success: data.status === 'completed',
        orderId,
        status: data.status,
        rentalId: data.rentalId || null,
        phoneNumber: data.phoneNumber || null
      });
    }

    if (reservation.insufficient) {
      return res.status(400).json({
        error: 'INSUFFICIENT_WALLET_BALANCE',
        balanceNaira: reservation.balance / 100,
        requiredNaira: chargeKobo / 100
      });
    }

    // Submit exactly one supplier request.
    let providerResult: any;

    try {
      providerResult = await purchaseSocioNumber(
        service,
        country,
        server || String(selectedOffer.server || ''),
        maxPriceNgn
      );
    } catch (providerError) {
      const message = getErrorMessage(providerError);

      console.error('SOCIOSMS PURCHASE ERROR:', message);

      if (getSocioProviderRejection(providerError)) {
        await orderRef.update({
          status: 'failed',
          failureReason: message.slice(0, 1000),
          updatedAt: FieldValue.serverTimestamp()
        });

        return res.status(502).json({
          success: false,
          orderId,
          status: 'failed',
          charged: false,
          message: 'SocioSMS rejected the purchase. Your CLINZY wallet was not charged.'
        });
      }

      // Timeout/network errors may mean the supplier created the number.
      // Never automatically retry or charge the customer in this situation.
      await orderRef.update({
        status: 'pending_review',
        failureReason: message.slice(0, 1000),
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        charged: false,
        message: 'The supplier response is uncertain. Your wallet has not been charged. Please do not retry.'
      });
    }

    const providerRentalId = getSocioRentalId(providerResult);
    const phoneNumber = getSocioPhone(providerResult);
    const providerRental = getSocioRentalObject(providerResult);
    const actualSupplierPrice = getSocioPrice(providerResult);
    const finalSupplierPrice =
      actualSupplierPrice > 0 ? actualSupplierPrice : supplierPriceNgn;
    const finalChargeKobo = calculateSocioPrice(finalSupplierPrice);

    // A successful response must include both the supplier rental ID and phone.
    if (!providerRentalId || !phoneNumber) {
      await orderRef.update({
        status: 'pending_review',
        providerRentalId: providerRentalId || null,
        phoneNumber: phoneNumber || null,
        providerResponse: providerResult || null,
        failureReason: 'SocioSMS returned an incomplete rental response.',
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        charged: false,
        message: 'Supplier response needs checking. Your wallet has not been charged. Do not retry.'
      });
    }

    // Supplier created a number. Now atomically debit the customer and save it.
    const completion = await db.runTransaction(async transaction => {
      const latestOrder = await transaction.get(orderRef);
      const latestWallet = await transaction.get(walletRef);
      const existingRental = await transaction.get(rentalRef);
      const existingDebit = await transaction.get(debitRef);

      if (!latestOrder.exists) {
        throw new Error('SOCIOSMS_LOCAL_ORDER_NOT_FOUND');
      }

      const currentOrder = latestOrder.data() || {};

      if (currentOrder.status === 'completed' && existingRental.exists) {
        return {
          completed: true,
          alreadyCompleted: true
        };
      }

      const balance = Number(latestWallet.data()?.balanceKobo ?? 0);

      // If the wallet changed while the supplier request was processing,
      // keep the supplier number recorded for manual reconciliation.
      if (!existingDebit.exists && (!Number.isFinite(balance) || balance < finalChargeKobo)) {
        if (!existingRental.exists) {
          transaction.create(rentalRef, {
            userId: uid,
            provider: 'sociosms',
            providerRentalId,
            serviceSlug: service,
            countryId: country,
            server: server || selectedOffer.server || null,
            phoneNumber,
            providerPriceNgn: finalSupplierPrice,
            amountKobo: finalChargeKobo,
            status: 'pending_review',
            orderId,
            createdAt: FieldValue.serverTimestamp()
          });
        }

        transaction.update(orderRef, {
          status: 'pending_review',
          rentalId: rentalRef.id,
          providerRentalId,
          phoneNumber,
          providerResponse: providerResult,
          failureReason: 'Customer wallet balance changed before debit.',
          updatedAt: FieldValue.serverTimestamp()
        });

        return {
          completed: false,
          insufficient: true,
          balance: Number.isFinite(balance) ? balance : 0
        };
      }

      if (!existingDebit.exists) {
        transaction.set(walletRef, {
          balanceKobo: balance - finalChargeKobo,
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        transaction.create(debitRef, {
          userId: uid,
          type: 'otp_purchase',
          provider: 'sociosms',
          amountKobo: finalChargeKobo,
          status: 'completed',
          orderId,
          createdAt: FieldValue.serverTimestamp()
        });
      }

      if (!existingRental.exists) {
        transaction.create(rentalRef, {
          userId: uid,
          provider: 'sociosms',
          providerRentalId,
          serviceSlug: service,
          countryId: country,
          server: server || selectedOffer.server || null,
          phoneNumber,
          providerPriceNgn: finalSupplierPrice,
          amountKobo: finalChargeKobo,
          status: getSocioStatus(providerResult),
          orderId,
          createdAt: FieldValue.serverTimestamp()
        });
      }

      transaction.update(orderRef, {
        status: 'completed',
        rentalId: rentalRef.id,
        providerRentalId,
        phoneNumber,
        providerPriceNgn: finalSupplierPrice,
        amountKobo: finalChargeKobo,
        providerResponse: providerResult,
        completedAt: FieldValue.serverTimestamp()
      });

      return {
        completed: true,
        alreadyCompleted: false
      };
    });

    if (completion.insufficient) {
      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        rentalId: rentalRef.id,
        phoneNumber,
        charged: false,
        message: 'The supplier created the number, but your wallet balance changed. The order needs review.'
      });
    }

    return res.json({
      success: true,
      provider: 'SocioSMS',
      orderId,
      rentalId: rentalRef.id,
      providerRentalId,
      phoneNumber,
      status: getSocioStatus(providerResult),
      supplierPriceNgn: finalSupplierPrice,
      chargedKobo: finalChargeKobo,
      chargedNaira: finalChargeKobo / 100,
      currency: 'NGN'
    });
  } catch (error) {
    console.error('CLINZY SOCIOSMS PURCHASE ROUTE ERROR:', getErrorMessage(error));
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

      if (!result?.phonenumber || !result?.rental_code) {
        return res.status(502).json({
          error: 'INCOMPLETE_PROVIDER_RESPONSE'
        });
      }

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
// Supports SocioSMS and SMSPool.
// ======================================================

rentalsRouter.get('/:rentalId/messages', requireAuth, async (req, res, next) => {
  try {
    const rentalRef = db.collection('rentals').doc(req.params.rentalId);
    const doc = await rentalRef.get();

    if (!doc.exists || doc.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ error: 'RENTAL_NOT_FOUND' });
    }

    const rental = doc.data()!;

    if (rental.provider === 'sociosms') {
      if (!rental.providerRentalId) {
        return res.status(400).json({
          error: 'PROVIDER_RENTAL_ID_MISSING'
        });
      }

      const result = await getSocioRental(String(rental.providerRentalId));
      const current = getSocioRentalObject(result);
      const code = getSocioCode(result);
      const message = getSocioMessage(result);
      const status = getSocioStatus(result);

      const update: Record<string, any> = {
        status,
        updatedAt: FieldValue.serverTimestamp()
      };

      if (code) update.code = code;
      if (message) update.message = message;

      await rentalRef.update(update);

      return res.json({
        success: true,
        provider: 'SocioSMS',
        status,
        phoneNumber: getSocioPhone(result) || rental.phoneNumber,
        code,
        message,
        sms: message,
        expiresAt: current?.expires_at || null
      });
    }

    if (rental.provider === 'smspool') {
      if (!rental.rentalCode) {
        return res.status(400).json({ error: 'RENTAL_CODE_MISSING' });
      }

      const result = await getRentalMessages(rental.rentalCode);

      return res.json({
        success: true,
        provider: 'SMSPool',
        messages: result.data ?? result.messages ?? result
      });
    }

    return res.status(400).json({
      error: 'UNSUPPORTED_RENTAL_PROVIDER'
    });
  } catch (error) {
    console.error('CLINZY SMS RETRIEVAL ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// CANCEL SOCIOSMS NUMBER
// Credit customer wallet only after supplier confirms.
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

    if (rental.provider !== 'sociosms' || !rental.providerRentalId) {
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

    const result = await cancelSocioRental(String(rental.providerRentalId));
    const current = getSocioRentalObject(result);
    const providerStatus = String(
      current?.status || result?.status || ''
    ).toLowerCase();

    // "queued", "pending", and cancel-lock responses are NOT refunds.
    if (providerStatus !== 'cancelled') {
      return res.status(409).json({
        success: false,
        refunded: false,
        status: providerStatus || 'pending',
        message: 'SocioSMS has not confirmed cancellation. Your CLINZY wallet has not been credited.'
      });
    }

    const amountKobo = Number(rental.amountKobo);

    if (!Number.isFinite(amountKobo) || amountKobo <= 0) {
      return res.status(500).json({
        error: 'INVALID_RENTAL_REFUND_AMOUNT'
      });
    }

    const walletRef = db.collection('wallets').doc(uid);
    const orderId = String(rental.orderId || rentalRef.id);
    const refundRef = db.collection('wallet_transactions').doc(`${orderId}_refund`);
    const orderRef = db.collection('rental_orders').doc(orderId);

    const refundResult = await db.runTransaction(async transaction => {
      const latestRental = await transaction.get(rentalRef);
      const existingRefund = await transaction.get(refundRef);
      const walletDoc = await transaction.get(walletRef);
      const orderDoc = await transaction.get(orderRef);

      if (!latestRental.exists) {
        return { refunded: false };
      }

      if (existingRefund.exists || latestRental.data()?.status === 'refunded') {
        return { refunded: true, alreadyRefunded: true };
      }

      const balance = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (!Number.isFinite(balance) || balance < 0) {
        throw new Error('INVALID_WALLET_BALANCE');
      }

      transaction.set(walletRef, {
        balanceKobo: balance + amountKobo,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });

      transaction.create(refundRef, {
        userId: uid,
        type: 'otp_refund',
        provider: 'sociosms',
        amountKobo,
        status: 'completed',
        orderId,
        rentalId: rentalRef.id,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.update(rentalRef, {
        status: 'refunded',
        refundedAt: FieldValue.serverTimestamp()
      });

      if (orderDoc.exists) {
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
      provider: 'SocioSMS'
    });
  } catch (error) {
    console.error('CLINZY SOCIOSMS CANCELLATION ERROR:', getErrorMessage(error));
    next(error);
  }
});

// ======================================================
// FINISH SOCIOSMS NUMBER
// Finishing a number does not refund the customer.
// ======================================================

rentalsRouter.post('/:rentalId/finish', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const rentalRef = db.collection('rentals').doc(req.params.rentalId);
    const rentalDoc = await rentalRef.get();

    if (!rentalDoc.exists || rentalDoc.data()?.userId !== uid) {
      return res.status(404).json({ error: 'RENTAL_NOT_FOUND' });
    }

    const rental = rentalDoc.data()!;

    if (rental.provider !== 'sociosms' || !rental.providerRentalId) {
      return res.status(400).json({
        error: 'FINISH_NOT_SUPPORTED_FOR_THIS_RENTAL'
      });
    }

    const result = await finishSocioRental(String(rental.providerRentalId));
    const current = getSocioRentalObject(result);
    const status = String(current?.status || result?.status || 'completed');

    await rentalRef.update({
      status,
      finishedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    return res.json({
      success: true,
      provider: 'SocioSMS',
      status,
      refunded: false,
      message: 'Number marked as finished. Finishing does not refund the wallet.'
    });
  } catch (error) {
    console.error('CLINZY SOCIOSMS FINISH ERROR:', getErrorMessage(error));
    next(error);
  }
});
