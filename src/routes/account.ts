import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';

export const accountRouter = Router();

/**
 * Submit an account-deletion request for manual safety review.
 * Account access and financial/rental records are not deleted by this endpoint.
 * A reviewer must resolve active rentals, refunds and balances before personal
 * profile data is removed. Essential financial records remain retained.
 */
accountRouter.post('/deletion-request', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const requestRef = db.collection('account_deletion_requests').doc(uid);

    const result = await db.runTransaction(async transaction => {
      const existing = await transaction.get(requestRef);

      if (existing.exists) {
        const data = existing.data() || {};
        if (data.status === 'pending_review' || data.status === 'processing') {
          return { alreadyPending: true, status: data.status };
        }
      }

      transaction.set(requestRef, {
        uid,
        email: req.user!.email || null,
        status: 'pending_review',
        requestedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        reviewChecklist: {
          activeRentals: 'pending',
          pendingRefunds: 'pending',
          walletBalance: 'pending',
          personalDataErasure: 'pending',
          financialRecordsRetention: 'retain'
        }
      });

      return { alreadyPending: false, status: 'pending_review' };
    });

    return res.status(202).json({
      success: true,
      status: result.status,
      alreadyPending: result.alreadyPending,
      message: 'Your account deletion request has been received. CLINZY will review active rentals, refunds and wallet balances before removing personal profile data. Essential financial records will be retained where required. Your account remains accessible until the review is completed.'
    });
  } catch (error) {
    return next(error);
  }
});
