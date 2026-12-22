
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
      const products = await getRentalProducts();
      const countries = await getCountries();

      res.json({
        ok: true,
        provider: 'SMSPool',
        rentalProducts: products,
        countryCount: countries.length
      });
    } catch (error) {
      next(error);
    }
  }
);
