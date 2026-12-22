
import { Router } from 'express';
import {
  requireAuth,
  requireAdmin
} from '../middleware/auth';

import {
  getCountries,
  getRentalProducts,
  getRentalStock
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

providerTestRouter.get(
  '/stock',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const productId = String(req.query.id || '');
      const days = Number(req.query.days);

      if (
        !productId ||
        !Number.isInteger(days) ||
        days < 1
      ) {
        res.status(400).json({
          error: 'PRODUCT_AND_DURATION_REQUIRED'
        });
        return;
      }

      const stock = await getRentalStock(productId, days);

      res.json({
        ok: true,
        provider: 'SMSPool',
        productId,
        days,
        stock
      });
    } catch (error) {
      next(error);
    }
  }
);
