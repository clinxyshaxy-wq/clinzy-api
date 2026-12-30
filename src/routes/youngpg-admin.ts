import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const youngPgAdminRouter = Router();
youngPgAdminRouter.use(requireAuth, requireAdmin);

const orders = db.collection('youngpg_orders');

youngPgAdminRouter.get('/refund-requests', async (_req, res) => {
  try {
    const [refunds, cancellations] = await Promise.all([
      orders.where('refundRequestStatus', '==', 'pending_review').limit(100).get(),
      orders.where('cancellationRequestStatus', '==', 'pending_review').limit(100).get()
    ]);
    const rows = new Map<string, any>();
    for (const doc of [...refunds.docs, ...cancellations.docs]) {
      rows.set(doc.id, { id: doc.id, ...doc.data() });
    }
    const requests = [...rows.values()].sort((a, b) => {
      const time = (v: any) => v?.toMillis ? v.toMillis() : v?._seconds ? v._seconds * 1000 : 0;
      return Math.max(time(b.refundRequestedAt), time(b.cancellationRequestedAt)) -
        Math.max(time(a.refundRequestedAt), time(a.cancellationRequestedAt));
    });
    return res.json({ success: true, requests });
  } catch (error) {
    console.error('YoungPG admin request list failed:', error);
    return res.status(500).json({ success: false, error: 'ADMIN_REQUESTS_UNAVAILABLE' });
  }
});

async function approveWalletReturn(orderId: string, adminUid: string, requestType: 'refund' | 'cancellation', supplierOutcomeConfirmed: boolean) {
  if (!supplierOutcomeConfirmed) {
    const error: any = new Error('SUPPLIER_OUTCOME_NOT_CONFIRMED');
    error.status = 400;
    throw error;
  }
  const orderRef = orders.doc(orderId);
  const walletLedgerRef = db.collection('wallet_transactions').doc(orderId + '_admin_refund');
  const reserveLedgerRef = db.collection('wallet_transactions').doc(orderId + '_reserve');

  await db.runTransaction(async tx => {
    const [orderSnap, ledgerSnap] = await Promise.all([
      tx.get(orderRef),
      tx.get(walletLedgerRef)
    ]);
    if (!orderSnap.exists) {
      const error: any = new Error('ORDER_NOT_FOUND'); error.status = 404; throw error;
    }
    const order = orderSnap.data()!;
    const pending = requestType === 'refund'
      ? order.refundRequestStatus === 'pending_review'
      : order.cancellationRequestStatus === 'pending_review';
    if (!pending) {
      const error: any = new Error('REQUEST_NOT_PENDING'); error.status = 409; throw error;
    }
    if (ledgerSnap.exists || order.reservationStatus === 'released' || order.status === 'refunded') {
      const error: any = new Error('ORDER_ALREADY_SETTLED'); error.status = 409; throw error;
    }
    if (!['held', 'captured'].includes(String(order.reservationStatus))) {
      const error: any = new Error('NO_ACTIVE_CUSTOMER_PAYMENT'); error.status = 409; throw error;
    }
    const amountKobo = Number(order.amountKobo);
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0 || !order.userId) {
      const error: any = new Error('INVALID_ORDER_PAYMENT'); error.status = 409; throw error;
    }
    const walletRef = db.collection('wallets').doc(String(order.userId));
    const [walletSnap, reserveSnap] = await Promise.all([
      tx.get(walletRef),
      tx.get(reserveLedgerRef)
    ]);
    const balance = Number(walletSnap.data()?.balanceKobo ?? 0);
    if (!Number.isSafeInteger(balance) || balance < 0) {
      const error: any = new Error('INVALID_WALLET_BALANCE'); error.status = 409; throw error;
    }
    tx.set(walletRef, {
      currency: 'NGN',
      balanceKobo: balance + amountKobo,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    if (reserveSnap.exists) {
      tx.update(reserveLedgerRef, {
        status: 'refunded',
        refundedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    }
    tx.create(walletLedgerRef, {
      userId: String(order.userId),
      type: requestType === 'refund' ? 'account_purchase_refund' : 'account_purchase_cancellation',
      status: 'success',
      reference: orderId,
      amountKobo,
      amountNaira: amountKobo / 100,
      currency: 'NGN',
      supplierOutcomeConfirmed: true,
      approvedBy: adminUid,
      createdAt: FieldValue.serverTimestamp()
    });
    const patch: Record<string, any> = {
      status: 'refunded',
      reservationStatus: 'released',
      refundApprovedBy: adminUid,
      refundedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    if (requestType === 'refund') {
      patch.refundRequestStatus = 'approved';
      patch.refundApprovedAt = FieldValue.serverTimestamp();
    } else {
      patch.cancellationRequestStatus = 'approved';
      patch.cancellationApprovedAt = FieldValue.serverTimestamp();
    }
    tx.update(orderRef, patch);
  });
}

youngPgAdminRouter.post('/orders/:id/refund/approve', async (req, res) => {
  try {
    await approveWalletReturn(String(req.params.id), req.user!.uid, 'refund', req.body?.supplierOutcomeConfirmed === true);
    return res.json({ success: true, status: 'refunded', message: 'Refund credited to the customer CLINZY wallet.' });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('YoungPG refund approval failed:', error);
    return res.status(status).json({
      success: false,
      error: String(error?.message ?? 'REFUND_APPROVAL_FAILED'),
      message: error?.message === 'SUPPLIER_OUTCOME_NOT_CONFIRMED'
        ? 'Confirm that YoungPG has refunded the supplier payment or confirmed that the order was not fulfilled before approving.'
        : undefined
    });
  }
});

youngPgAdminRouter.post('/orders/:id/cancellation/approve', async (req, res) => {
  try {
    await approveWalletReturn(String(req.params.id), req.user!.uid, 'cancellation', req.body?.supplierOutcomeConfirmed === true);
    return res.json({ success: true, status: 'refunded', message: 'Cancellation confirmed and the customer wallet has been credited.' });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('YoungPG cancellation approval failed:', error);
    return res.status(status).json({
      success: false,
      error: String(error?.message ?? 'CANCELLATION_APPROVAL_FAILED'),
      message: error?.message === 'SUPPLIER_OUTCOME_NOT_CONFIRMED'
        ? 'Confirm that YoungPG cancelled or refunded the supplier order before approving.'
        : undefined
    });
  }
});

youngPgAdminRouter.post('/orders/:id/request/reject', async (req, res) => {
  try {
    const orderRef = orders.doc(String(req.params.id));
    const note = String(req.body?.note ?? '').trim().slice(0, 500);
    const type = req.body?.type === 'cancellation' ? 'cancellation' : 'refund';
    await db.runTransaction(async tx => {
      const snap = await tx.get(orderRef);
      if (!snap.exists) {
        const error: any = new Error('ORDER_NOT_FOUND'); error.status = 404; throw error;
      }
      const order = snap.data()!;
      const field = type === 'refund' ? 'refundRequestStatus' : 'cancellationRequestStatus';
      if (order[field] !== 'pending_review') {
        const error: any = new Error('REQUEST_NOT_PENDING'); error.status = 409; throw error;
      }
      tx.update(orderRef, {
        [field]: 'rejected',
        refundReviewNote: note || null,
        requestRejectedBy: req.user!.uid,
        requestRejectedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    });
    return res.json({ success: true, status: 'rejected' });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    if (status === 500) console.error('YoungPG request rejection failed:', error);
    return res.status(status).json({ success: false, error: String(error?.message ?? 'REQUEST_REJECTION_FAILED') });
  }
});
