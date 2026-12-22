import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  getRentalProducts,
  getRentalStock
} from '../providers/smspool';

export const rentalsRouter = Router();

// Rental catalogue
rentalsRouter.get(
  '/catalogue',
  requireAuth,
  async (_req, res, next) => {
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
  }
);

// Check rental availability
rentalsRouter.post(
  '/stock',
  requireAuth,
  async (req, res, next) => {
    try {
      const { productId, days } = req.body;

      if (
        typeof productId !== 'string' ||
        !Number.isInteger(days) ||
        days < 1
      ) {
        return res.status(400).json({
          error: 'INVALID_RENTAL_SELECTION'
        });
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
  }
);

// Purchases are protected until wallet debit,
// supplier balance and refund handling are verified.
rentalsRouter.post(
  '/purchase',
  requireAuth,
  async (_req, res) => {
    return res.status(503).json({
      success: false,
      error: 'PURCHASES_NOT_ENABLED',
      message: 'Number purchases are being prepared. No wallet funds have been deducted.'
    });
  }
);
