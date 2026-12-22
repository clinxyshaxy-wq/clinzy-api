
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { getRentalProducts } from '../providers/smspool';

export const rentalsRouter = Router();

rentalsRouter.get(
  '/catalogue',
  requireAuth,
  async (_req, res, next) => {
    try {
      const result = await getRentalProducts();

      if (
        !result ||
        result.success !== 1 ||
        !Array.isArray(result.data)
      ) {
        throw new Error('SMSPool returned an invalid rental catalogue.');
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
