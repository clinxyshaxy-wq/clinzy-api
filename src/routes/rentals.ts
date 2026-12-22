
import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  getRentalProducts,
  getRentalStock,
  purchaseRental
} from '../providers/smspool';

export const rentalsRouter = Router();

// Catalogue
rentalsRouter.get('/catalogue', requireAuth, async (_req, res, next) => {
  try {
    const result = await getRentalProducts();

    if (!result || result.success !== 1 || !Array.isArray(result.data)) {
      throw new Error('Invalid SMSPool catalogue response.');
    }

    res.json({
      success: true,
      provider: 'SMSPool',
      currency: 'USD',
      products: result.data
    });
  } catch (error) {
    next(error);
  }
});

// Stock check
rentalsRouter.post('/stock', requireAuth, async (req, res, next) => {
  try {
    const { productId, days } = req.body;

    if (typeof productId !== 'string' || !Number.isInteger(days) || days < 1) {
      return res.status(400).json({ error: 'INVALID_RENTAL_SELECTION' });
    }

    const result = await getRentalStock(productId, days);

    return res.json({
      success: true,
      provider: 'SMSPool',
      productId,
      days,
      stock: result
    });
  } catch (error) {
    next(error);
  }
});

// Admin-only one-number test purchase.
// Charges the SMSPool supplier balance, NOT the customer wallet.
rentalsRouter.post(
  '/test-purchase',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const productId = String(req.body?.productId || '11');
      const days = Number(req.body?.days || 1);

      if (!Number.isInteger(days) || days < 1) {
        return res.status(400).json({ error: 'INVALID_RENTAL_DURATION' });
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
        message: 'Test number purchased successfully.',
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
