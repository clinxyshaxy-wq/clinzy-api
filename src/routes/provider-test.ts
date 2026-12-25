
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

import {
  getBeRealBalance,
  getBeRealServers,
  getBeRealCountries,
  getBeRealServices
} from '../providers/berealsms';

export const providerTestRouter = Router();

providerTestRouter.get(
  '/smspool',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const [products, countries] = await Promise.all([
        getRentalProducts(),
        getCountries()
      ]);

      res.json({
        ok: true,
        provider: 'SMSPool',
        products,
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

      if (!productId || !Number.isInteger(days) || days < 1) {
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

providerTestRouter.get(
  '/berealsms',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const balance = await getBeRealBalance();

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        balance
      });
    } catch (error) {
      next(error);
    }
  }
);

providerTestRouter.get(
  '/berealsms/servers',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const servers = await getBeRealServers();

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        servers
      });
    } catch (error) {
      next(error);
    }
  }
);

providerTestRouter.get(
  '/berealsms/countries',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const server = String(req.query.server || 'b');
      const countries = await getBeRealCountries(server);

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        server,
        countries
      });
    } catch (error) {
      next(error);
    }
  }
);

providerTestRouter.get(
  '/berealsms/services',
  requireAuth,
  requireAdmin,
  async (req, res, next) => {
    try {
      const server = String(req.query.server || 'b');
      const country = String(req.query.country || '');

      if (!country) {
        res.status(400).json({
          error: 'COUNTRY_REQUIRED'
        });
        return;
      }

      const services = await getBeRealServices(
        server,
        country
      );

      res.json({
        ok: true,
        provider: 'BeReal SMS',
        server,
        country,
        services
      });
    } catch (error) {
      next(error);
    }
  }
);
