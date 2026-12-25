
import { Router } from 'express';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';

export const walletRouter = Router();

/**
 * GET WALLET BALANCE
 * Returns the user's wallet balance in Kobo and Naira.
 */
walletRouter.get('/', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;

    const wallet = await db
      .collection('wallets')
      .doc(uid)
      .get();

    const data = wallet.data();

    const balanceKobo = Number(data?.balanceKobo ?? 0);
    const balanceNaira = balanceKobo / 100;

    res.json({
      ok: true,
      currency: 'NGN',
      balanceKobo,
      balanceNaira
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET WALLET TRANSACTIONS
 * Returns the latest 50 transactions belonging to the logged-in user.
 */
walletRouter.get('/transactions', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;

    const transactions = await db
      .collection('wallet_transactions')
      .where('userId', '==', uid)
      .orderBy('createdAt', 'desc')
      .limit(50)
      .get();

    res.json({
      ok: true,
      transactions: transactions.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }))
    });
  } catch (error) {
    next(error);
  }
});
