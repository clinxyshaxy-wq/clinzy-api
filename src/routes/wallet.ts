
import { Router } from 'express';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';

export const walletRouter = Router();

walletRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;

    const wallet = await db.collection('wallets').doc(uid).get();

    const data = wallet.data();

    res.json({
      currency: 'NGN',
      balanceKobo: data?.balanceKobo ?? 0,
      balanceNaira: (data?.balanceKobo ?? 0) / 100
    });
  } catch (error) {
    next(error);
  }
});

walletRouter.get('/transactions', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;

    const transactions = await db.collection('wallet_transactions')
      .where('userId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();

    res.json({
      transactions: transactions.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }))
    });
  } catch (error) {
    next(error);
  }
});
