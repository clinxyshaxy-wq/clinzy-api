import { Router } from 'express';
import { createHash, randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';
import { supplierOrderPause } from './supplier-management';

export const youngPgPurchaseRouter = Router();
youngPgPurchaseRouter.use(requireAuth);

const BASE_URL = 'https://youngpgmedia.com.ng/api/v1';

function apiKey(): string {
  return String(process.env.YOUNGPG_API_KEY ?? '').trim();
}

async function supplierRequest(path: string, init: RequestInit = {}) {
  const key = apiKey();
  if (!key) {
    const error: any = new Error('YoungPG supplier is not configured.');
    error.status = 503;
    throw error;
  }
  const response = await fetch(`${BASE_URL}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'X-API-Key': key,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    },
    signal: AbortSignal.timeout(20000)
  });
  const body: any = await response.json().catch(() => null);
  if (!response.ok || body?.success === false) {
    const error: any = new Error(String(body?.message ?? 'YoungPG request failed.'));
    error.status = response.status || 502;
    error.upstream = body;
    throw error;
  }
  return body;
}

function unwrapListing(payload: any) {
  let value = payload?.data ?? payload;
  if (value?.listing) value = value.listing;
  return value;
}

function safeDelivery(payload: any): string[] {
  const data = payload?.data ?? payload;
  const rows = Array.isArray(data?.accounts) ? data.accounts :
    Array.isArray(data?.credentials) ? data.credentials :
    Array.isArray(data?.delivered_accounts) ? data.delivered_accounts :
    Array.isArray(data?.account_details) ? data.account_details :
    data?.account && typeof data.account === 'object' ? [data.account] :
    data?.credential && typeof data.credential === 'object' ? [data.credential] :
    (data?.username != null || data?.email != null) ? [data] : [];
  return rows.map((item: any) => {
    if (typeof item === 'string') return item;
    if (item && typeof item === 'object') return Object.entries(item)
      .filter(([key, value]) => !/token|secret|api.?key/i.test(key) && value != null)
      .map(([key, value]) => `${key}: ${String(value)}`).join(' | ');
    return String(item ?? '');
  }).filter(Boolean);
}

function orderRefFor(uid: string, key: string) {
  const hash = createHash('sha256').update(uid + ':' + key).digest('hex');
  return db.collection('youngpg_orders').doc(hash);
}

async function releaseReservation(orderRef: FirebaseFirestore.DocumentReference, uid: string, amountKobo: number, reason: string) {
  const walletRef = db.collection('wallets').doc(uid);
  const ledgerRef = db.collection('wallet_transactions').doc(orderRef.id + '_release');
  const reserveLedgerRef = db.collection('wallet_transactions').doc(orderRef.id + '_reserve');
  await db.runTransaction(async tx => {
    const order = await tx.get(orderRef);
    const wallet = await tx.get(walletRef);
    const ledger = await tx.get(ledgerRef);
    const reserveLedger = await tx.get(reserveLedgerRef);
    if (!order.exists || order.data()?.reservationStatus !== 'held' || ledger.exists) return;
    const balance = Number(wallet.data()?.balanceKobo ?? 0);
    tx.set(walletRef, { currency: 'NGN', balanceKobo: balance + amountKobo, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    if (reserveLedger.exists) tx.update(reserveLedgerRef, { status: 'released', updatedAt: FieldValue.serverTimestamp() });
    tx.create(ledgerRef, {
      userId: uid, type: 'account_purchase_release', status: 'success',
      reference: orderRef.id, amountKobo, amountNaira: amountKobo / 100,
      currency: 'NGN', reason, createdAt: FieldValue.serverTimestamp()
    });
    tx.update(orderRef, { status: 'supplier_rejected', reservationStatus: 'released', failureReason: reason, updatedAt: FieldValue.serverTimestamp() });
  });
}

youngPgPurchaseRouter.post('/purchase', async (req, res) => {
  const uid = req.user!.uid;
  const slug = String(req.body?.slug ?? '').trim();
  const quantity = Number(req.body?.quantity ?? 1);
  const idempotencyKey = String(req.body?.idempotencyKey ?? '').trim();
  if (!slug || slug.length > 180 || !/^[a-zA-Z0-9._-]+$/.test(slug)) {
    return res.status(400).json({ success: false, error: 'INVALID_LISTING' });
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 5) {
    return res.status(400).json({ success: false, error: 'INVALID_QUANTITY', message: 'Quantity must be between 1 and 5.' });
  }
  if (!idempotencyKey || idempotencyKey.length > 120) {
    return res.status(400).json({ success: false, error: 'IDEMPOTENCY_KEY_REQUIRED' });
  }

  const orderRef = orderRefFor(uid, idempotencyKey);
  try {
    const existing = await orderRef.get();
    if (existing.exists) {
      const order = existing.data()!;
      if (order.status === 'delivered') return res.json({ success: true, order: { id: orderRef.id, ...order } });
      return res.status(order.status === 'pending_review' || order.status === 'supplier_processing' ? 202 : 409)
        .json({ success: false, error: order.status === 'pending_review' ? 'PURCHASE_PENDING_REVIEW' : 'PURCHASE_ALREADY_PROCESSED', orderId: orderRef.id, status: order.status, message: 'This purchase request has already been processed. Do not submit it again.' });
    }

    const detail = await supplierRequest('/listings/' + encodeURIComponent(slug));
    const listing = unwrapListing(detail);
    const supplierPrice = Number(listing?.price_ngn);
    const stock = listing?.available_stock == null || listing.available_stock === '' ? NaN : Number(listing.available_stock);
    if (!Number.isFinite(supplierPrice) || supplierPrice <= 0) {
      return res.status(409).json({ success: false, error: 'LISTING_PRICE_UNAVAILABLE', message: 'YoungPG did not return a valid live price for this listing.' });
    }
    if (!Number.isFinite(stock) || stock < quantity) {
      return res.status(409).json({ success: false, error: 'INSUFFICIENT_STOCK', message: 'YoungPG does not report enough available stock for this purchase.' });
    }
    if (await supplierOrderPause('youngpg')) {
      return res.status(503).json({ success: false, error: 'SUPPLIER_LOW_BALANCE', message: 'YoungPG supplier funds are critically low. New purchases are paused until the balance is topped up and verified.' });
    }
    const unitPriceNaira = Math.ceil(supplierPrice * 1.2 * 100) / 100;
    const amountKobo = Math.round(unitPriceNaira * quantity * 100);
    if (!Number.isSafeInteger(amountKobo) || amountKobo <= 0) {
      return res.status(400).json({ success: false, error: 'INVALID_ORDER_AMOUNT' });
    }

    const walletRef = db.collection('wallets').doc(uid);
    const reserveLedgerRef = db.collection('wallet_transactions').doc(orderRef.id + '_reserve');
    let balanceAfter = 0;
    await db.runTransaction(async tx => {
      const orderSnap = await tx.get(orderRef);
      const walletSnap = await tx.get(walletRef);
      const ledgerSnap = await tx.get(reserveLedgerRef);
      if (orderSnap.exists || ledgerSnap.exists) {
        const error: any = new Error('DUPLICATE_PURCHASE_REQUEST');
        error.status = 409;
        throw error;
      }
      const balance = Number(walletSnap.data()?.balanceKobo ?? 0);
      if (!Number.isSafeInteger(balance) || balance < amountKobo) {
        const error: any = new Error('INSUFFICIENT_CLINZY_WALLET_BALANCE');
        error.status = 402;
        throw error;
      }
      balanceAfter = balance - amountKobo;
      tx.set(walletRef, { currency: 'NGN', balanceKobo: balanceAfter, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      tx.create(reserveLedgerRef, {
        userId: uid, type: 'account_purchase_reserve', status: 'held',
        reference: orderRef.id, amountKobo, amountNaira: amountKobo / 100,
        currency: 'NGN', createdAt: FieldValue.serverTimestamp()
      });
      tx.create(orderRef, {
        userId: uid, supplier: 'youngpg', supplierSlug: slug,
        title: String(listing?.title ?? listing?.name ?? slug).slice(0, 240),
        category: listing?.category?.name ?? listing?.category_name ?? null,
        quantity, supplierUnitPriceNaira: supplierPrice,
        customerUnitPriceNaira: unitPriceNaira, amountKobo,
        amountNaira: amountKobo / 100, currency: 'NGN',
        status: 'supplier_processing', reservationStatus: 'held',
        idempotencyKeyHash: createHash('sha256').update(idempotencyKey).digest('hex'),
        createdAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
    });

    let purchased: any;
    try {
      purchased = await supplierRequest('/purchase', {
        method: 'POST',
        body: JSON.stringify({ slug, quantity })
      });
    } catch (error: any) {
      const status = Number(error?.status) || 0;
      const definitelyRejected = [400, 401, 403, 404, 422, 429].includes(status);
      if (definitelyRejected) {
        await releaseReservation(orderRef, uid, amountKobo, String(error?.message ?? 'Supplier rejected purchase').slice(0, 300));
        return res.status(status === 429 ? 429 : 409).json({
          success: false, error: 'SUPPLIER_REJECTED_PURCHASE',
          message: status === 400 ? 'YoungPG rejected the order. Your CLINZY wallet reservation has been released.' : 'YoungPG could not accept this order. Your CLINZY wallet reservation has been released.'
        });
      }
      await orderRef.update({
        status: 'pending_review', supplierError: String(error?.message ?? 'Unconfirmed supplier response').slice(0, 300),
        updatedAt: FieldValue.serverTimestamp()
      });
      return res.status(202).json({
        success: false, error: 'PURCHASE_PENDING_REVIEW', orderId: orderRef.id,
        message: 'YoungPG has not confirmed the result. Your wallet amount is held safely; do not try this purchase again.'
      });
    }

    const supplierData = purchased?.data ?? purchased;
    const delivery = safeDelivery(purchased);
    const supplierOrderId = String(supplierData?.order_id ?? supplierData?.id ?? '');
    // A successful HTTP response or supplier order ID alone is not proof that
    // the customer received the account credentials. Keep funds reserved until
    // the complete requested quantity is actually present in the response.
    if (delivery.length < quantity) {
      await orderRef.update({
        status: 'pending_review',
        supplierOrderId: supplierOrderId || null,
        supplierConfirmed: true,
        delivery,
        deliveryCount: delivery.length,
        expectedDeliveryCount: quantity,
        supplierResponseFields: supplierData && typeof supplierData === 'object' ? Object.keys(supplierData).slice(0, 30) : [],
        failureReason: 'Supplier accepted the request but did not return the full account credentials.',
        updatedAt: FieldValue.serverTimestamp()
      });
      return res.status(202).json({
        success: false, error: 'PURCHASE_PENDING_REVIEW', orderId: orderRef.id,
        status: 'pending_review',
        message: 'YoungPG responded, but CLINZY has not received all account credentials. Your wallet amount remains reserved while the order is checked. Do not purchase again.'
      });
    }
    try {
      const reserveLedgerRef = db.collection('wallet_transactions').doc(orderRef.id + '_reserve');
      await reserveLedgerRef.update({
        type: 'account_purchase', status: 'success',
        supplier: 'youngpg', supplierOrderId: supplierOrderId || null,
        capturedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp()
      });
      await orderRef.update({
        status: 'delivered', reservationStatus: 'captured',
        supplierOrderId: supplierOrderId || null,
        supplierAmountNaira: Number.isFinite(Number(supplierData?.amount_ngn)) ? Number(supplierData.amount_ngn) : null,
        supplierBalanceNaira: supplierData?.new_balance_ngn ?? null,
        delivery, deliveredAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    } catch (finalizeError) {
      console.error('YoungPG delivered order needs finalization:', finalizeError);
      await orderRef.update({
        status: 'pending_review', supplierOrderId: supplierOrderId || null,
        delivery, supplierConfirmed: true, updatedAt: FieldValue.serverTimestamp()
      }).catch(() => undefined);
      return res.status(202).json({
        success: false, error: 'PURCHASE_PENDING_REVIEW', orderId: orderRef.id,
        message: 'YoungPG confirmed the purchase, but CLINZY is finishing the order record. Do not purchase again.'
      });
    }
    return res.status(201).json({
      success: true,
      order: {
        id: orderRef.id, status: 'delivered', title: String(listing?.title ?? listing?.name ?? slug),
        quantity, amountNaira: amountKobo / 100, currency: 'NGN',
        supplierOrderId: supplierOrderId || null, delivery
      }
    });
  } catch (error: any) {
    const status = Number(error?.status) || 500;
    if (error?.message === 'INSUFFICIENT_CLINZY_WALLET_BALANCE') {
      return res.status(402).json({ success: false, error: 'INSUFFICIENT_CLINZY_WALLET_BALANCE', message: 'Your CLINZY wallet balance is too low for this purchase.' });
    }
    if (error?.message === 'DUPLICATE_PURCHASE_REQUEST') {
      return res.status(409).json({ success: false, error: 'PURCHASE_ALREADY_PROCESSED', message: 'This purchase request has already been submitted.' });
    }
    console.error('YoungPG customer purchase failed:', error);
    return res.status(status >= 400 && status <= 599 ? status : 500).json({
      success: false, error: status === 503 ? 'SUPPLIER_NOT_CONFIGURED' : 'PURCHASE_REQUEST_FAILED',
      message: status === 503 ? 'YoungPG is not configured on CLINZY.' : 'Could not prepare this purchase. No wallet amount was taken.'
    });
  }
});

youngPgPurchaseRouter.get('/orders', async (req, res) => {
  try {
    // Avoid requiring a Firestore composite index for userId + createdAt.
    // Fetch this customer's orders, then sort the capped result in memory.
    const snapshot = await db.collection('youngpg_orders')
      .where('userId', '==', req.user!.uid)
      .limit(50).get();
    const orders = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as any[];
    const timestamp = (value: any): number => {
      if (value?.toMillis) return value.toMillis();
      if (value?._seconds) return value._seconds * 1000;
      const parsed = value ? new Date(value).getTime() : 0;
      return Number.isFinite(parsed) ? parsed : 0;
    };
    orders.sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
    return res.json({ success: true, orders });
  } catch (error) {
    console.error('YoungPG order history failed:', error);
    return res.status(500).json({ success: false, error: 'ORDER_HISTORY_UNAVAILABLE' });
  }
});

youngPgPurchaseRouter.post('/orders/:id/track', async (req, res) => {
  try {
    const orderRef = db.collection('youngpg_orders').doc(String(req.params.id));
    const snap = await orderRef.get();
    if (!snap.exists || snap.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ success: false, error: 'ORDER_NOT_FOUND' });
    }
    const order = snap.data()!;
    if (!order.supplierOrderId) {
      return res.json({ success: true, order: { id: snap.id, ...order }, tracking: 'awaiting_supplier_reference' });
    }
    const supplierOrder = await supplierRequest('/orders/' + encodeURIComponent(String(order.supplierOrderId)));
    const supplierData = supplierOrder?.data ?? supplierOrder?.order ?? supplierOrder;
    const supplierStatus = String(supplierData?.status ?? supplierData?.order_status ?? supplierData?.state ?? 'unknown').slice(0, 80);
    const updated = {
      supplierStatus,
      supplierLastCheckedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    };
    await orderRef.set(updated, { merge: true });
    const fresh = await orderRef.get();
    return res.json({ success: true, order: { id: fresh.id, ...fresh.data() }, tracking: 'updated' });
  } catch (error: any) {
    const status = Number(error?.status) || 502;
    console.error('YoungPG order tracking failed:', error);
    return res.status(status >= 400 && status <= 599 ? status : 502).json({
      success: false, error: 'ORDER_TRACKING_UNAVAILABLE',
      message: 'Could not refresh the supplier status. Your order record has not been changed.'
    });
  }
});

youngPgPurchaseRouter.post('/orders/:id/refund-request', async (req, res) => {
  try {
    const orderRef = db.collection('youngpg_orders').doc(String(req.params.id));
    const snap = await orderRef.get();
    if (!snap.exists || snap.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ success: false, error: 'ORDER_NOT_FOUND' });
    }
    const order = snap.data()!;
    if (['refunded', 'supplier_rejected', 'cancelled'].includes(String(order.status)) || order.reservationStatus === 'released') {
      return res.status(409).json({ success: false, error: 'ORDER_NOT_REFUNDABLE', message: 'This order has already been cancelled, rejected or refunded.' });
    }
    if (!['held', 'captured'].includes(String(order.reservationStatus))) {
      return res.status(409).json({ success: false, error: 'ORDER_NOT_REFUNDABLE', message: 'This order has no active wallet payment to review.' });
    }
    if (order.refundRequestStatus === 'pending_review' || order.refundRequestStatus === 'approved') {
      return res.status(409).json({ success: false, error: 'REFUND_ALREADY_REQUESTED', message: 'A refund request is already being reviewed for this order.' });
    }
    const reason = String(req.body?.reason ?? '').trim().slice(0, 1000);
    if (reason.length < 8) {
      return res.status(400).json({ success: false, error: 'REFUND_REASON_REQUIRED', message: 'Please describe the order problem (at least 8 characters).' });
    }
    await orderRef.update({
      refundRequestStatus: 'pending_review',
      refundReason: reason,
      refundRequestedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.status(201).json({
      success: true, refundRequestStatus: 'pending_review',
      message: 'Your request has been received. CLINZY will check YoungPG for a confirmed refund and credit your wallet automatically when the supplier confirms it.'
    });
  } catch (error) {
    console.error('YoungPG refund request failed:', error);
    return res.status(500).json({ success: false, error: 'REFUND_REQUEST_FAILED' });
  }
});

youngPgPurchaseRouter.post('/orders/:id/cancel-request', async (req, res) => {
  try {
    const orderRef = db.collection('youngpg_orders').doc(String(req.params.id));
    const snap = await orderRef.get();
    if (!snap.exists || snap.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ success: false, error: 'ORDER_NOT_FOUND' });
    }
    const order = snap.data()!;
    if (!['supplier_processing', 'pending_review'].includes(String(order.status)) || order.reservationStatus !== 'held') {
      return res.status(409).json({ success: false, error: 'CANCELLATION_NOT_AVAILABLE', message: 'This order can no longer be cancelled automatically. You can still request a refund review if there is a problem.' });
    }
    if (order.cancellationRequestStatus === 'pending_review' || order.cancellationRequestStatus === 'approved') {
      return res.status(409).json({ success: false, error: 'CANCELLATION_ALREADY_REQUESTED', message: 'A cancellation request is already being reviewed.' });
    }
    const reason = String(req.body?.reason ?? '').trim().slice(0, 1000);
    if (reason.length < 8) {
      return res.status(400).json({ success: false, error: 'CANCELLATION_REASON_REQUIRED', message: 'Please provide a reason (at least 8 characters).' });
    }
    await orderRef.update({
      cancellationRequestStatus: 'pending_review',
      cancellationReason: reason,
      cancellationRequestedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.status(201).json({
      success: true, cancellationRequestStatus: 'pending_review',
      message: 'Your cancellation request has been received. CLINZY will keep the wallet amount held and check YoungPG for a confirmed refund automatically.'
    });
  } catch (error) {
    console.error('YoungPG cancellation request failed:', error);
    return res.status(500).json({ success: false, error: 'CANCELLATION_REQUEST_FAILED' });
  }
});

youngPgPurchaseRouter.get('/orders/:id', async (req, res) => {
  try {
    const snap = await db.collection('youngpg_orders').doc(String(req.params.id)).get();
    if (!snap.exists || snap.data()?.userId !== req.user!.uid) return res.status(404).json({ success: false, error: 'ORDER_NOT_FOUND' });
    return res.json({ success: true, order: { id: snap.id, ...snap.data() } });
  } catch (error) {
    return res.status(500).json({ success: false, error: 'ORDER_UNAVAILABLE' });
  }
});
