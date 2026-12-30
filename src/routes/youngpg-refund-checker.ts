import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';

export const youngPgRefundCheckerRouter = Router();

function tokenMatches(supplied: string | undefined, expected: string): boolean {
  if (!supplied) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function supplierRefundConfirmed(payload: any): boolean {
  const data = payload?.data?.order ?? payload?.data ?? payload?.order ?? payload ?? {};
  const refund = data?.refund && typeof data.refund === 'object' ? data.refund : {};
  const statuses = [
    data?.refund_status, data?.refundStatus, refund?.status,
    data?.status, data?.order_status, data?.state
  ].map(value => String(value ?? '').trim().toLowerCase());
  return data?.refunded === true ||
    refund?.refunded === true ||
    Boolean(data?.refunded_at || data?.refundedAt || refund?.refunded_at || refund?.refundedAt) ||
    Boolean(data?.refund_id || data?.refundId || refund?.id) ||
    statuses.includes('refunded');
}

async function fetchSupplierOrder(orderId: string) {
  const key = String(process.env.YOUNGPG_API_KEY ?? '').trim();
  if (!key) throw new Error('YOUNGPG_API_KEY_NOT_CONFIGURED');
  const response = await fetch('https://youngpgmedia.com.ng/api/v1/orders/' + encodeURIComponent(orderId), {
    headers: { Accept: 'application/json', 'X-API-Key': key },
    signal: AbortSignal.timeout(20000)
  });
  const body: any = await response.json().catch(() => null);
  if (!response.ok || body?.success === false) {
    throw new Error('YOUNGPG_ORDER_LOOKUP_FAILED_' + response.status);
  }
  return body;
}

async function creditCustomerOnce(orderId: string, requestType: 'refund' | 'cancellation', supplierPayload: any) {
  const orderRef = db.collection('youngpg_orders').doc(orderId);
  const refundRef = db.collection('wallet_transactions').doc(orderId + '_supplier_refund');
  const reserveRef = db.collection('wallet_transactions').doc(orderId + '_reserve');

  return db.runTransaction(async tx => {
    const orderSnap = await tx.get(orderRef);
    const refundSnap = await tx.get(refundRef);
    if (!orderSnap.exists) return 'missing';
    const order = orderSnap.data()!;
    const requestPending = requestType === 'refund'
      ? order.refundRequestStatus === 'pending_review'
      : order.cancellationRequestStatus === 'pending_review';
    if (refundSnap.exists || order.status === 'refunded' || order.reservationStatus === 'released') return 'already';
    if (!requestPending || !['held', 'captured'].includes(String(order.reservationStatus))) return 'not_pending';

    const uid = String(order.userId ?? '');
    const amountKobo = Number(order.amountKobo);
    if (!uid || !Number.isSafeInteger(amountKobo) || amountKobo <= 0) throw new Error('INVALID_CUSTOMER_REFUND');
    const walletRef = db.collection('wallets').doc(uid);
    const [walletSnap, reserveSnap] = await Promise.all([tx.get(walletRef), tx.get(reserveRef)]);
    const balance = Number(walletSnap.data()?.balanceKobo ?? 0);
    if (!Number.isSafeInteger(balance) || balance < 0) throw new Error('INVALID_CUSTOMER_WALLET');

    tx.set(walletRef, {
      currency: 'NGN',
      balanceKobo: balance + amountKobo,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    tx.create(refundRef, {
      userId: uid,
      type: 'account_purchase_refund',
      status: 'success',
      supplier: 'youngpg',
      source: 'supplier_confirmed_auto_check',
      requestType,
      reference: orderId,
      amountKobo,
      amountNaira: amountKobo / 100,
      currency: 'NGN',
      supplierOrderId: String(order.supplierOrderId),
      createdAt: FieldValue.serverTimestamp()
    });
    if (reserveSnap.exists) tx.update(reserveRef, {
      status: 'refunded',
      refundedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    const patch: Record<string, any> = {
      status: 'refunded',
      reservationStatus: 'released',
      refundRequestStatus: 'approved',
      refundApprovedAt: FieldValue.serverTimestamp(),
      refundedAt: FieldValue.serverTimestamp(),
      refundSource: 'youngpg_supplier_confirmation',
      supplierRefundConfirmed: true,
      supplierRefundConfirmedAt: FieldValue.serverTimestamp(),
      supplierRefundResponse: supplierPayload,
      updatedAt: FieldValue.serverTimestamp()
    };
    if (requestType === 'cancellation') {
      patch.cancellationRequestStatus = 'approved';
      patch.cancellationApprovedAt = FieldValue.serverTimestamp();
    }
    tx.update(orderRef, patch);
    return 'credited';
  });
}

youngPgRefundCheckerRouter.post('/youngpg-refund-check', async (req, res) => {
  const expected = String(process.env.YOUNGPG_REFUND_CHECK_TOKEN ?? '');
  if (!expected) return res.status(503).json({ success: false, error: 'YOUNGPG_REFUND_CHECK_NOT_CONFIGURED' });
  if (!tokenMatches(req.header('x-clinzy-refund-token'), expected)) {
    return res.status(401).json({ success: false, error: 'INVALID_REFUND_CHECK_TOKEN' });
  }

  let checked = 0;
  let credited = 0;
  let alreadyCredited = 0;
  let waiting = 0;
  let errors = 0;
  try {
    const [refunds, cancellations] = await Promise.all([
      db.collection('youngpg_orders').where('refundRequestStatus', '==', 'pending_review').limit(15).get(),
      db.collection('youngpg_orders').where('cancellationRequestStatus', '==', 'pending_review').limit(15).get()
    ]);
    const candidates = new Map<string, { data: any; type: 'refund' | 'cancellation' }>();
    for (const doc of refunds.docs) candidates.set(doc.id, { data: doc.data(), type: 'refund' });
    for (const doc of cancellations.docs) {
      const prior = candidates.get(doc.id);
      candidates.set(doc.id, { data: doc.data(), type: prior?.type ?? 'cancellation' });
    }

    for (const [id, candidate] of candidates) {
      const order = candidate.data;
      if (!order.supplierOrderId || !order.userId) { waiting += 1; continue; }
      checked += 1;
      try {
        const supplierPayload = await fetchSupplierOrder(String(order.supplierOrderId));
        const data = supplierPayload?.data?.order ?? supplierPayload?.data ?? supplierPayload?.order ?? supplierPayload;
        const status = String(data?.refund_status ?? data?.refundStatus ?? data?.status ?? data?.order_status ?? data?.state ?? 'unknown').slice(0, 80);
        await db.collection('youngpg_orders').doc(id).set({
          supplierStatus: status,
          supplierLastCheckedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        }, { merge: true });

        if (!supplierRefundConfirmed(supplierPayload)) { waiting += 1; continue; }
        const outcome = await creditCustomerOnce(id, candidate.type, supplierPayload);
        if (outcome === 'credited') credited += 1;
        else if (outcome === 'already') alreadyCredited += 1;
        else waiting += 1;
      } catch (error) {
        errors += 1;
        console.error('YoungPG automatic refund check failed for order', id, error);
      }
    }
    return res.json({ success: true, checked, credited, alreadyCredited, waiting, errors, candidates: candidates.size });
  } catch (error) {
    console.error('YoungPG refund checker failed:', error);
    return res.status(500).json({ success: false, error: 'YOUNGPG_REFUND_CHECK_FAILED' });
  }
});
