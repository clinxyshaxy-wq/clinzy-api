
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

export const rentalsRouter = Router();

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

// Check stock
rentalsRouter.post('/stock', requireAuth, async (req, res, next) => {
  try {
    const { productId, days } = req.body;

    if (
      typeof productId !== 'string' ||
      !Number.isInteger(days) ||
      days < 1
    ) {
      return res.status(400).json({ error: 'INVALID_RENTAL_SELECTION' });
    }

    const stock = await getRentalStock(productId, days);

    return res.json({
      success: true,
      provider: 'SMSPool',
      productId,
      days,
      stock
    });
  } catch (error) {
    next(error);
  }
});

// Admin-only seven-day test purchase.
// Charges SMSPool supplier balance, not customer wallet.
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

      // Prevent accidental repeat test purchases.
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
      next(error);
    }
  }
);

// List the signed-in user's numbers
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
      return res.status(404).json({ error: 'RENTAL_NOT_FOUND' });
    }

    const rentalCode = doc.data()?.rentalCode;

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
    next(error);
  }
});
