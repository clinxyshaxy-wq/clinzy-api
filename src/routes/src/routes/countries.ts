import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { db } from '../firebase';

export const countriesRouter = Router();

countriesRouter.get('/', requireAuth, async (_req, res, next) => {
  try {
    const snap = await db.collection('countries')
      .where('enabled', '==', true)
      .get();

    res.json({
      countries: snap.docs.map(d => ({
        id: d.id,
        ...d.data()
      }))
    });
  } catch (e) {
    next(e);
  }
});
