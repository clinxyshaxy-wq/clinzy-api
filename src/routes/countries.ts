
import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { getCountries } from '../providers/smspool';

export const countriesRouter = Router();

countriesRouter.get('/', requireAuth, async (_req, res, next) => {
  try {
    const countries = await getCountries();

    res.json({
      success: true,
      provider: 'smspool',
      countries
    });
  } catch (error) {
    next(error);
  }
});
