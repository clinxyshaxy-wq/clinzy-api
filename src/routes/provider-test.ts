
import { Router } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
import {
  getCountries,
  getRentalProducts
} from '../providers/smspool';

export const providerTestRouter = Router();

providerTestRouter.get(
  '/smspool',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const [countries, products] = await Promise.all([
        getCountries(),
        getRentalProducts()
      ]);

      res.json({
        ok: true,
        provider: 'SMSPool',
        countries,
        rentalProducts: products
      });
    } catch (error) {
      next(error);
    }
  }
);
