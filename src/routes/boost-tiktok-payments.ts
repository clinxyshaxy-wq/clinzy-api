import { Router } from 'express';
import { randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';

export const boostTikTokPaymentsRouter = Router();

const SERVICE_FEE_NAIRA = 1200;
const MAX_TIKTOK_BUDGET_NAIRA = 100000000;

function getFlutterwaveSecret() {
  return process.env.FLUTTERWAVE_SECRET_KEY;
}

function clean(value: unknown, max = 160) {
  return String(value ?? '').trim().slice(0, max);
}

function toKobo(amount: number) {
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('INVALID_PAYMENT_AMOUNT');
  const value = Math.round(amount * 100);
  if (!Number.isSafeInteger(value)) throw new Error('INVALID_PAYMENT_AMOUNT');
  return value;
}

// Customer pays only CLINZY's fixed assistance fee. TikTok media spend is never collected here.
boostTikTokPaymentsRouter.post('/tiktok-ads/order', requireAuth, async (req, res) => {
  const secret = getFlutterwaveSecret();
  if (!secret) return res.status(503).json({ error: 'BOOST_PAYMENT_NOT_CONFIGURED' });

  const rawBudget = req.body?.budgetNaira;
  const budgetNaira = Number(rawBudget);
  if (rawBudget === undefined || rawBudget === null || rawBudget === '' ||
      !Number.isFinite(budgetNaira) || budgetNaira <= 0 || budgetNaira > MAX_TIKTOK_BUDGET_NAIRA) {
    return res.status(400).json({ error: 'INVALID_TIKTOK_ADS_BUDGET' });
  }
  const email = clean(req.user?.email, 200);
  if (!email) return res.status(400).json({ error: 'ACCOUNT_EMAIL_REQUIRED' });

  const normalizedBudget = Math.round(budgetNaira * 100) / 100;
  const reference = 'CLZBOOST-' + Date.now() + '-' + randomUUID().replace(/-/g, '');
  const orderRef = db.collection('boost_tiktok_ads_orders').doc();
  const now = FieldValue.serverTimestamp();

  try {
    await orderRef.create({
      userId: req.user!.uid,
      email,
      tiktokBudgetNaira: normalizedBudget,
      clinzyServiceFeeNaira: SERVICE_FEE_NAIRA,
      currency: 'NGN',
      paymentProvider: 'flutterwave',
      paymentReference: reference,
      paymentStatus: 'initializing',
      status: 'awaiting_fee_payment',
      deliveryStatus: 'locked_until_customer_ads_authorization',
      tiktokBudgetPayment: 'customer_pays_tiktok_directly',
      createdAt: now,
      updatedAt: now
    });

    const redirectUrl = 'https://clinzy-api.onrender.com/?boost_tiktok_payment=1&boostOrderId=' + encodeURIComponent(orderRef.id);
    const response = await fetch('https://api.flutterwave.com/v3/payments', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + secret, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        tx_ref: reference,
        amount: SERVICE_FEE_NAIRA,
        currency: 'NGN',
        redirect_url: redirectUrl,
        customer: { email },
        customizations: {
          title: 'CLINZY BOOST',
          description: 'TikTok Ads assistance service fee'
        },
        meta: {
          uid: req.user!.uid,
          orderId: orderRef.id,
          purpose: 'boost_tiktok_ads_service_fee'
        }
      })
    });
    const result: any = await response.json();
    if (!response.ok || result.status !== 'success' || !result.data?.link) {
      await orderRef.update({
        paymentStatus: 'initialization_failed',
        status: 'fee_payment_initialization_failed',
        updatedAt: FieldValue.serverTimestamp()
      });
      console.error('CLINZY BOOST Flutterwave initialization response:', result);
      return res.status(502).json({ error: 'BOOST_FEE_PAYMENT_INITIALIZATION_FAILED' });
    }

    await orderRef.update({
      paymentStatus: 'pending',
      authorizationUrl: result.data.link,
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.status(201).json({
      success: true,
      orderId: orderRef.id,
      paymentReference: reference,
      amountNaira: SERVICE_FEE_NAIRA,
      tiktokBudgetNaira: normalizedBudget,
      authorizationUrl: result.data.link,
      paymentPurpose: 'clinzy_boost_tiktok_ads_service_fee'
    });
  } catch (error) {
    console.error('CLINZY BOOST fee initialization error:', error);
    return res.status(500).json({ error: 'BOOST_FEE_PAYMENT_INITIALIZATION_ERROR' });
  }
});

boostTikTokPaymentsRouter.get('/tiktok-ads/verify/:orderId', requireAuth, async (req, res) => {
  const secret = getFlutterwaveSecret();
  if (!secret) return res.status(503).json({ error: 'BOOST_PAYMENT_NOT_CONFIGURED' });

  const orderId = clean(req.params.orderId, 128);
  const transactionId = clean(req.query.transaction_id, 100);
  if (!orderId || !transactionId) {
    return res.status(400).json({ error: 'BOOST_PAYMENT_REFERENCE_OR_TRANSACTION_ID_MISSING' });
  }

  try {
    const orderRef = db.collection('boost_tiktok_ads_orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists || orderSnap.data()?.userId !== req.user!.uid) {
      return res.status(404).json({ error: 'BOOST_TIKTOK_ADS_ORDER_NOT_FOUND' });
    }
    const order = orderSnap.data()!;
    if (order.paymentStatus === 'paid') {
      return res.json({ success: true, paymentStatus: 'paid', status: order.status, alreadyVerified: true });
    }

    const response = await fetch('https://api.flutterwave.com/v3/transactions/' + encodeURIComponent(transactionId) + '/verify', {
      headers: { Authorization: 'Bearer ' + secret }
    });
    const result: any = await response.json();
    if (!response.ok || result.status !== 'success' || !result.data) {
      return res.status(502).json({ error: 'BOOST_PAYMENT_VERIFICATION_FAILED' });
    }

    const payment = result.data;
    const amountKobo = toKobo(Number(payment.amount));
    if (String(payment.id) !== transactionId ||
        payment.tx_ref !== order.paymentReference ||
        payment.currency !== 'NGN' ||
        amountKobo !== toKobo(SERVICE_FEE_NAIRA) ||
        (payment.customer?.email && String(payment.customer.email).toLowerCase() !== String(order.email).toLowerCase()) ||
        (payment.meta?.uid && payment.meta.uid !== req.user!.uid) ||
        (payment.meta?.orderId && payment.meta.orderId !== orderId) ||
        (payment.meta?.purpose && payment.meta.purpose !== 'boost_tiktok_ads_service_fee')) {
      return res.status(400).json({ error: 'BOOST_PAYMENT_DETAILS_MISMATCH' });
    }
    if (payment.status !== 'successful') {
      return res.json({
        success: true,
        paymentStatus: String(payment.status || 'pending'),
        message: 'Flutterwave has not confirmed a successful CLINZY fee payment yet.'
      });
    }

    await db.runTransaction(async transaction => {
      const current = await transaction.get(orderRef);
      if (!current.exists || current.data()?.userId !== req.user!.uid) throw new Error('BOOST_TIKTOK_ADS_ORDER_NOT_FOUND');
      if (current.data()?.paymentStatus === 'paid') return;
      transaction.update(orderRef, {
        paymentStatus: 'paid',
        paymentTransactionId: transactionId,
        feePaidAt: FieldValue.serverTimestamp(),
        status: 'fee_paid_customer_ads_setup_required',
        deliveryStatus: 'locked_until_customer_ads_authorization',
        updatedAt: FieldValue.serverTimestamp()
      });
    });

    return res.json({
      success: true,
      paymentStatus: 'paid',
      status: 'fee_paid_customer_ads_setup_required',
      message: 'CLINZY fee verified. Your TikTok Ads budget remains payable directly to TikTok. Connect your own TikTok Ads account before campaign work can proceed.'
    });
  } catch (error) {
    console.error('CLINZY BOOST fee verification error:', error);
    return res.status(500).json({ error: 'BOOST_PAYMENT_VERIFICATION_ERROR' });
  }
});

boostTikTokPaymentsRouter.get('/tiktok-ads/orders/mine', requireAuth, async (req, res) => {
  try {
    const snapshot = await db.collection('boost_tiktok_ads_orders')
      .where('userId', '==', req.user!.uid)
      .limit(50)
      .get();
    const orders = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }))
      .sort((a: any, b: any) => {
        const time = (v: any) => v?.toMillis ? v.toMillis() : 0;
        return time(b.createdAt) - time(a.createdAt);
      });
    return res.json({ success: true, orders });
  } catch (error) {
    console.error('CLINZY BOOST TikTok Ads order list error:', error);
    return res.status(500).json({ error: 'BOOST_TIKTOK_ADS_ORDERS_LOAD_FAILED' });
  }
});
