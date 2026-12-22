
import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { randomUUID } from 'crypto';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

import {
  getRentalProducts,
  getRentalStock,
  purchaseRental,
  getRentalMessages
} from '../providers/smspool';

export const rentalsRouter = Router();

const MARKUP_PERCENT = 20;

function getExchangeRate(): number {
  const rate = Number(process.env.RENTAL_USD_NGN_RATE);

  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error('RENTAL_USD_NGN_RATE is not configured in Render.');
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

// Product catalogue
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
    next(error);
  }
});

// Check stock and show customer price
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
    next(error);
  }
});

// Customer purchase using CLINZY wallet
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

    // Confirm current supplier stock and price.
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

    // Stable order ID prevents duplicate purchases on request retries.
    const orderId = `${uid}_${idempotencyKey}`;
    const orderRef = db.collection('rental_orders').doc(orderId);
    const walletRef = db.collection('wallets').doc(uid);
    const debitRef = db.collection('wallet_transactions')
      .doc(`${orderId}_debit`);

    // Reserve customer funds exactly once.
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

      transaction.update(walletRef, {
        balanceKobo: balanceKobo - chargeKobo,
        updatedAt: FieldValue.serverTimestamp()
      });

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

    if (reservation.insufficient) {
      return res.status(400).json({
        error: 'INSUFFICIENT_WALLET_BALANCE',
        balanceNaira: reservation.balanceKobo / 100,
        requiredNaira: chargeKobo / 100
      });
    }

    // Contact SMSPool after wallet funds have been reserved.
    let providerResult: any;

    try {
      providerResult = await purchaseRental(productId, days);
    } catch (providerError) {
      if (isConfirmedProviderRejection(providerError)) {
        // Refund only when SMSPool explicitly rejects the request.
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
            failureReason: providerError instanceof Error
              ? providerError.message
              : 'Provider rejected purchase',
            refundedAt: FieldValue.serverTimestamp()
          });
        });

        return res.status(502).json({
          error: 'PROVIDER_REJECTED_PURCHASE',
          refunded: true,
          message: 'SMSPool rejected the purchase. Your wallet was refunded.'
        });
      }

      // Network errors and server errors can have uncertain outcomes.
      // Keep the debit reserved until the supplier outcome is checked.
      await orderRef.update({
        status: 'pending_review',
        failureReason: providerError instanceof Error
          ? providerError.message
          : 'Uncertain provider response',
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(202).json({
        success: false,
        orderId,
        status: 'pending_review',
        message: 'Purchase outcome is being checked. Do not retry this order.'
      });
    }

    // Save the number and complete the order.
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
    next(error);
  }
});

// Admin-only seven-day test purchase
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
      next(error);
    }
  }
);

// List signed-in user's numbers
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
        days: data.days,
        status: data.status,
        createdAt: data.createdAt
      };
    });

    return res.json({ success: true, rentals });
  } catch (error) {
    next(error);
  }
});

// Retrieve SMS for one of the signed-in user's numbers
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

    const rentalCode = doc.data()?.rentalCode;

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
    next(error);
  }
});
