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
  getRentNumberBalance,
  getRentNumberServices,
  getRentNumberCountries
} from '../providers/rentnumber';

import {
  getBeRealBalance,
  getBeRealServers,
  getBeRealCountries,
  getBeRealServices
} from '../providers/berealsms';

export const providerTestRouter = Router();

// SMSPOOL CONNECTION TEST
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

// SMSPOOL STOCK TEST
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

// RENTNUMBER CONNECTION TEST
providerTestRouter.get(
  '/rentnumber',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const balance = await getRentNumberBalance();

      res.json({
        ok: true,
        provider: 'RentNumber',
        balance: balance.balance,
        currency: balance.currency,
        message: 'RentNumber connection successful'
      });
    } catch (error) {
      next(error);
    }
  }
);

// RENTNUMBER CATALOGUE TEST
providerTestRouter.get(
  '/rentnumber/catalogue',
  requireAuth,
  requireAdmin,
  async (_req, res, next) => {
    try {
      const [services, countries] = await Promise.all([
        getRentNumberServices(),
        getRentNumberCountries()
      ]);

      res.json({
        ok: true,
        provider: 'RentNumber',
        services: services.data || [],
        countries: countries.data || [],
        serviceCount: (services.data || []).length,
        countryCount: (countries.data || []).length
      });
    } catch (error) {
      next(error);
    }
  }
);

// BEREAL BALANCE TEST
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

// BEREAL SERVERS TEST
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

// BEREAL COUNTRIES TEST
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

// BEREAL SERVICES TEST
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
