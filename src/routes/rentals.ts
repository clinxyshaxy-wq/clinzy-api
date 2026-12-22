
import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

import {
  getRentalProducts,
  getRentalStock,
  purchaseRental,
  getRentalMessages
} from '../providers/smspool';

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

  return Math.ceil(
    providerUsd * rate * (1 + MARKUP_PERCENT / 100) * 100
  );
}

function calculateOtpPrice(providerNaira: number): number {
  if (!Number.isFinite(providerNaira) || providerNaira <= 0) {
    throw new Error('Invalid RentNumber OTP price.');
  }

  return Math.ceil(
    providerNaira * (1 + OTP_MARKUP_PERCENT / 100) * 100
  );
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function getDataArray(result: any): any[] {
  if (Array.isArray(result)) return result;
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

// SMSPOOL: CHECK STOCK AND CUSTOMER PRICE

rentalsRouter.post('/stock', requireAuth, async (req, res, next) => {
  try {
    const productId = String(req.body?.productId || '');
    const days = Number(req.body?.days);

    if (!productId || !Number.isInteger(days) || days < 1) {
      return res.status(400).json({
        error: 'INVALID_RENTAL_SELECTION'
      });
    }

    const stock = await getRentalStock(productId, days);
    const providerPriceUsd = Number(stock.price);

    if (!Number.isFinite(providerPriceUsd) || providerPriceUsd <= 0) {
      return res.status(502).json({
        error: 'PROVIDER_PRICE_UNAVAILABLE'
      });
    }

    const rate = getExchangeRate();
    const customerPriceKobo = calculatePrice(providerPriceUsd, rate);

    return res.json({
      success: true,
      provider: 'SMSPool',
      productId,
      days,
      stock: {
        count: Number(stock.count ?? 0),
        price: providerPriceUsd
      },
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

// SMSPOOL: CUSTOMER PURCHASE

rentalsRouter.post('/purchase', requireAuth, async (req, res, next) => {
  const uid = req.user!.uid;

  try {
    const productId = String(req.body?.productId || '');
    const days = Number(req.body?.days);
    const idempotencyKey = String(req.body?.idempotencyKey || '');

    if (
      !productId ||
      !Number.isInteger(days) ||
      days < 1 ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey)
    ) {
      return res.status(400).json({
        error: 'INVALID_PURCHASE_DETAILS'
      });
    }

    const rate = getExchangeRate();
    const stock = await getRentalStock(productId, days);
    const available = Number(stock.count ?? 0);
    const providerPriceUsd = Number(stock.price);

    if (available < 1) {
      return res.status(409).json({
        error: 'NO_STOCK_AVAILABLE'
      });
    }

    if (!Number.isFinite(providerPriceUsd) || providerPriceUsd <= 0) {
      return res.status(502).json({
        error: 'PROVIDER_PRICE_UNAVAILABLE'
      });
    }

    const chargeKobo = calculatePrice(providerPriceUsd, rate);

    const orderId = `${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions')
      .doc(`${orderId}_debit`);

    const reservation = await db.runTransaction(async transaction => {
      const orderDoc = await transaction.get(orderRef);

      if (orderDoc.exists) {
        return {
          existing: true,
          order: orderDoc.data()
        };
      }

      const walletDoc = await transaction.get(walletRef);
      const balanceKobo = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (balanceKobo < chargeKobo) {
        return {
          insufficient: true,
          balanceKobo
        };
      }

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
        providerPriceUsd,
        exchangeRate: rate,
        markupPercent: MARKUP_PERCENT,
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
        message: 'This purchase request has already been submitted.'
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
      providerResult = await purchaseRental(productId, days);
    } catch (providerError) {
      const errorMessage = getErrorMessage(providerError);

      console.error('CLINZY SMSPOOL PURCHASE ERROR:', errorMessage);

      if (isConfirmedProviderRejection(providerError)) {
        await db.runTransaction(async transaction => {
          const orderDoc = await transaction.get(orderRef);

          if (!orderDoc.exists) return;
          if (orderDoc.data()?.status !== 'processing') return;

          const walletDoc = await transaction.get(walletRef);
          const currentBalance = Number(
            walletDoc.data()?.balanceKobo ?? 0
          );

          transaction.set(walletRef, {
            balanceKobo: currentBalance + chargeKobo,
            updatedAt: FieldValue.serverTimestamp()
          }, { merge: true });

          transaction.create(
            db.collection('wallet_transactions')
              .doc(`${orderId}_refund`),
            {
              userId: uid,
              type: 'rental_refund',
              amountKobo: chargeKobo,
              status: 'completed',
              orderId,
              createdAt: FieldValue.serverTimestamp()
            }
          );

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
// RENTNUMBER: TEMPORARY OTP NUMBERS
// ======================================================

// GET OTP SERVICES

rentalsRouter.get('/otp/services', requireAuth, async (_req, res, next) => {
  try {
    const result = await getRentNumberServices();

    return res.json({
      success: true,
      provider: 'RentNumber',
      services: getDataArray(result)
    });
  } catch (error) {
    console.error('CLINZY OTP SERVICES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// GET OTP COUNTRIES

rentalsRouter.get('/otp/countries', requireAuth, async (_req, res, next) => {
  try {
    const result = await getRentNumberCountries();

    return res.json({
      success: true,
      provider: 'RentNumber',
      countries: getDataArray(result)
    });
  } catch (error) {
    console.error('CLINZY OTP COUNTRIES ERROR:', getErrorMessage(error));
    next(error);
  }
});

// CHECK LIVE OTP PRICES

rentalsRouter.get('/otp/prices', requireAuth, async (req, res, next) => {
  try {
    const serviceSlug = String(req.query.service || '');
    const countryId = req.query.countryId
      ? String(req.query.countryId)
      : undefined;

    if (
      !/^[a-zA-Z0-9_-]{1,80}$/.test(serviceSlug) ||
      (countryId && !/^[0-9]{1,12}$/.test(countryId))
    ) {
      return res.status(400).json({
        error: 'INVALID_OTP_SELECTION'
      });
    }

    // FIX: RENTNUMBER WRAPPER EXPECTS A NUMBER
    const result = await getRentNumberPrices(
      serviceSlug,
      countryId ? Number(countryId) : undefined
    );

    const prices = getDataArray(result).map(item => {
      const supplierPrice = Number(item.final_price);

      return {
        ...item,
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
      service: serviceSlug,
      countryId: countryId || null,
      prices
    });
  } catch (error) {
    console.error('CLINZY OTP PRICE ERROR:', getErrorMessage(error));
    next(error);
  }
});

// PURCHASE OTP NUMBER

rentalsRouter.post('/otp/purchase', requireAuth, async (req, res, next) => {
  const uid = req.user!.uid;

  try {
    const serviceSlug = String(req.body?.serviceSlug || '');
    const countryId = String(req.body?.countryId || '');
    const pricingId = String(req.body?.pricingId || '');
    const idempotencyKey = String(req.body?.idempotencyKey || '');

    if (
      !/^[a-zA-Z0-9_-]{1,80}$/.test(serviceSlug) ||
      !/^[0-9]{1,12}$/.test(countryId) ||
      !/^[0-9]{1,20}$/.test(pricingId) ||
      !/^[a-zA-Z0-9_-]{12,80}$/.test(idempotencyKey)
    ) {
      return res.status(400).json({
        error: 'INVALID_OTP_PURCHASE_DETAILS'
      });
    }

    // RECHECK SUPPLIER PRICE ON THE SERVER

    const priceResult = await getRentNumberPrices(
      serviceSlug,
      Number(countryId)
    );

    const availablePrices = getDataArray(priceResult);

    const selectedPrice = availablePrices.find(
      item => String(item.id) === pricingId
    );

    if (!selectedPrice) {
      return res.status(409).json({
        error: 'OTP_PRICE_NO_LONGER_AVAILABLE',
        message: 'Please refresh the available OTP prices.'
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
      return res.status(409).json({
        error: 'OTP_OUT_OF_STOCK'
      });
    }

    const chargeKobo = calculateOtpPrice(supplierPrice);

    const orderId = `otp_${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions')
      .doc(`${orderId}_debit`);

    // RESERVE CUSTOMER WALLET FUNDS

    const reservation = await db.runTransaction(async transaction => {
      const orderDoc = await transaction.get(orderRef);

      if (orderDoc.exists) {
        return {
          existing: true,
          order: orderDoc.data()
        };
      }

      const walletDoc = await transaction.get(walletRef);
      const balanceKobo = Number(walletDoc.data()?.balanceKobo ?? 0);

      if (balanceKobo < chargeKobo) {
        return {
          insufficient: true,
          balanceKobo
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
        countryId,
        pricingId,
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

    // CONTACT RENTNUMBER

    let providerResult: any;

    try {
      providerResult = await purchaseRentNumber(
        Number(pricingId),
        supplierPrice
      );
    } catch (providerError) {
      const errorMessage = getErrorMessage(providerError);

      console.error('CLINZY RENTNUMBER PURCHASE ERROR:', errorMessage);

      await orderRef.update({
        status: 'pending_review',
        failureReason: errorMessage,
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'The supplier response is being checked. Do not retry this order.'
      });
    }

    if (
      providerResult?.success !== true ||
      !providerResult?.rental_id ||
      !providerResult?.phone
    ) {
      await orderRef.update({
        status: 'pending_review',
        failureReason: 'RentNumber returned an incomplete purchase response.',
        providerResponse: providerResult || null,
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'Supplier response requires review. Do not retry this order.'
      });
    }

    // SAVE OTP NUMBER

    const rentalRef = db.collection('rentals').doc();

    await db.runTransaction(async transaction => {
      transaction.create(rentalRef, {
        userId: uid,
        provider: 'rentnumber',
        providerRentalId: String(providerResult.rental_id),
        phoneNumber: String(providerResult.phone),
        serviceSlug,
        countryId,
        pricingId,
        providerPriceNaira: supplierPrice,
        amountKobo: chargeKobo,
        status: 'active',
        expiresAt: providerResult.expires_at || null,
        orderId,
        createdAt: FieldValue.serverTimestamp()
      });

      transaction.update(orderRef, {
        status: 'completed',
        rentalId: rentalRef.id,
        phoneNumber: String(providerResult.phone),
        providerRentalId: String(providerResult.rental_id),
        completedAt: FieldValue.serverTimestamp()
      });
    });

    return res.json({
      success: true,
      provider: 'RentNumber',
      orderId,
      rentalId: rentalRef.id,
      providerRentalId: String(providerResult.rental_id),
      phoneNumber: String(providerResult.phone),
      expiresAt: providerResult.expires_at || null,
      supplierPriceNaira: supplierPrice,
      chargedNaira: chargeKobo / 100,
      currency: 'NGN'
    });

  } catch (error) {
    console.error('CLINZY OTP PURCHASE ERROR:', getErrorMessage(error));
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
        return res.status(409).json({
          error: 'NO_STOCK_AVAILABLE'
        });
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
// RETRIEVE INCOMING SMS FROM EITHER PROVIDER
// ======================================================

rentalsRouter.get('/:rentalId/messages', requireAuth, async (req, res, next) => {
  try {
    const doc = await db.collection('rentals')
      .doc(req.params.rentalId)
      .get();

    if (!doc.exists || doc.data()?.userId !== req.user!.uid) {
      return res.status(404).json({
        error: 'RENTAL_NOT_FOUND'
      });
    }

    const rental = doc.data()!;

    if (rental.provider === 'rentnumber') {
      if (!rental.providerRentalId) {
        return res.status(400).json({
          error: 'PROVIDER_RENTAL_ID_MISSING'
        });
      }

      const result = await getRentNumberMessages(
        String(rental.providerRentalId)
      );

      return res.json({
        success: true,
        provider: 'RentNumber',
        status: result.status || null,
        phoneNumber: result.phone || rental.phoneNumber,
        code: result.code || null,
        sms: result.sms || null,
        expiresAt: result.expires_at || rental.expiresAt || null
      });
    }

    const rentalCode = rental.rentalCode;

    if (!rentalCode) {
      return res.status(400).json({
        error: 'RENTAL_CODE_MISSING'
      });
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
// CANCEL RENTNUMBER OTP AND REFUND WHEN SUPPLIER CONFIRMS
// ======================================================

rentalsRouter.post('/:rentalId/cancel', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const rentalRef = db.collection('rentals').doc(req.params.rentalId);
    const rentalDoc = await rentalRef.get();

    if (!rentalDoc.exists || rentalDoc.data()?.userId !== uid) {
      return res.status(404).json({
        error: 'RENTAL_NOT_FOUND'
      });
    }

    const rental = rentalDoc.data()!;

    if (rental.provider !== 'rentnumber' || !rental.providerRentalId) {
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

    const result = await cancelRentNumber(
      String(rental.providerRentalId)
    );

    if (result?.refunded !== true) {
      return res.status(409).json({
        success: false,
        refunded: false,
        status: result?.status || null,
        message: 'RentNumber has not confirmed a refund. Your wallet has not been credited.'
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
    const refundRef = db.collection('wallet_transactions')
      .doc(`${orderId}_refund`);

    const orderRef = rental.orderId
      ? db.collection('rental_orders').doc(String(rental.orderId))
      : null;

    const refundResult = await db.runTransaction(async transaction => {
      const latestRental = await transaction.get(rentalRef);
      const existingRefund = await transaction.get(refundRef);
      const walletDoc = await transaction.get(walletRef);

      // READ ORDER BEFORE WRITING, AND ALLOW IT TO BE MISSING
      const orderDoc = orderRef
        ? await transaction.get(orderRef)
        : null;

      if (!latestRental.exists) {
        return { refunded: false, reason: 'RENTAL_NOT_FOUND' };
      }

      if (
        existingRefund.exists ||
        latestRental.data()?.status === 'refunded'
      ) {
        return { refunded: true, alreadyRefunded: true };
      }

      const currentBalance = Number(
        walletDoc.data()?.balanceKobo ?? 0
      );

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
      refundedNaira: amountKobo / 100
    });

  } catch (error) {
    console.error('CLINZY OTP CANCELLATION ERROR:', getErrorMessage(error));
    next(error);
  }
});
