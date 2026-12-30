import { Router } from 'express';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const youngPgAdminRouter = Router();
youngPgAdminRouter.use(requireAuth, requireAdmin);

youngPgAdminRouter.get('/refund-requests', async (_req, res) => {
  try {
    const [refunds, cancellations] = await Promise.all([
      db.collection('youngpg_orders').where('refundRequestStatus', '==', 'pending_review').limit(100).get(),
      db.collection('youngpg_orders').where('cancellationRequestStatus', '==', 'pending_review').limit(100).get()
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
    return res.json({ success: true, requests, automation: 'supplier_confirmed_auto_refund' });
  } catch (error) {
    console.error('YoungPG admin request list failed:', error);
    return res.status(500).json({ success: false, error: 'ADMIN_REQUESTS_UNAVAILABLE' });
  }
});
