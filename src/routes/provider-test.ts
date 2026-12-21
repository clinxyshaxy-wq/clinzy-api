import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  getCountries,
  getRentalProducts,
  getRentalPricing
} from '../providers/smspool';

export const providerTestRouter = Router();

providerTestRouter.get(
  '/smspool',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const [countries, products, pricing] = await Promise.all([
        getCountries(),
        getRentalProducts(),
        getRentalPricing()
      ]);

      res.json({
        ok: true,
        provider: 'SMSPool',
        countries,
        rentalProducts: products,
        rentalPricing: pricing
      });
    } catch (error) {
      next(error);
    }
  }
);
