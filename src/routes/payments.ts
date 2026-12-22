import { Router } from 'express';
import { randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';

export const paymentsRouter = Router();

const MIN_DEPOSIT_NAIRA = 100;
const MAX_DEPOSIT_NAIRA = 1000000;

function getPaystackSecret() {
  return process.env.PAYSTACK_SECRET_KEY;
}

/**
 * Credits a verified Paystack payment exactly once.
 * This function will also be used by the Paystack webhook.
 */
export async function creditPaystackDeposit(data: {
  reference: string;
  amount: number;
  currency: string;
  status: string;
  metadata?: any;
}) {
  if (
    data.status !== 'success' ||
    data.currency !== 'NGN' ||
    !data.reference
  ) {
    throw new Error('PAYMENT_NOT_SUCCESSFUL');
  }

  const paymentRef = db.collection('payments').doc(data.reference);
  const paymentSnap = await paymentRef.get();

  if (!paymentSnap.exists) {
    throw new Error('PAYMENT_REFERENCE_NOT_FOUND');
  }

  const payment = paymentSnap.data()!;
  const amountKobo = Number(data.amount);

  if (
    payment.userId !== data.metadata?.uid ||
    payment.amountKobo !== amountKobo ||
    payment.reference !== data.reference
  ) {
    throw new Error('PAYMENT_DETAILS_MISMATCH');
  }

  const walletRef = db.collection('wallets').doc(payment.userId);
  const ledgerRef = db.collection('wallet_transactions').doc(data.reference);

  return db.runTransaction(async transaction => {
    const currentPayment = await transaction.get(paymentRef);
    const wallet = await transaction.get(walletRef);
    const existingLedger = await transaction.get(ledgerRef);

    if (!currentPayment.exists) {
      throw new Error('PAYMENT_NOT_FOUND');
    }

    if (currentPayment.data()?.status === 'credited') {
      return { credited: false, alreadyCredited: true };
    }

    if (existingLedger.exists) {
      throw new Error('PAYMENT_LEDGER_CONFLICT');
    }

    const currentBalance = Number(wallet.data()?.balanceKobo ?? 0);

    transaction.set(walletRef, {
      currency: 'NGN',
      balanceKobo: currentBalance + amountKobo,
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    transaction.create(ledgerRef, {
      userId: payment.userId,
      type: 'deposit',
      status: 'success',
      provider: 'paystack',
      reference: data.reference,
      amountKobo,
      amountNaira: amountKobo / 100,
      currency: 'NGN',
      createdAt: FieldValue.serverTimestamp()
    });

    transaction.update(paymentRef, {
      status: 'credited',
      creditedAt: FieldValue.serverTimestamp()
    });

    return { credited: true, alreadyCredited: false };
  });
}

/**
 * Initialize a wallet deposit.
 * POST /v1/payments/initialize
 */
paymentsRouter.post('/initialize', requireAuth, async (req, res) => {
  try {
    const secret = getPaystackSecret();

    if (!secret) {
      return res.status(503).json({
        error: 'PAYMENT_NOT_CONFIGURED'
      });
    }

    const email = req.user?.email;
    const amountNaira = Number(req.body?.amountNaira);

    if (!email) {
      return res.status(400).json({
        error: 'ACCOUNT_EMAIL_REQUIRED'
      });
    }

    if (
      !Number.isSafeInteger(amountNaira) ||
      amountNaira < MIN_DEPOSIT_NAIRA ||
      amountNaira > MAX_DEPOSIT_NAIRA
    ) {
      return res.status(400).json({
        error: 'INVALID_DEPOSIT_AMOUNT',
        minimumNaira: MIN_DEPOSIT_NAIRA,
        maximumNaira: MAX_DEPOSIT_NAIRA
      });
    }

    const amountKobo = amountNaira * 100;
    const reference =
      `CLZ-${Date.now()}-${randomUUID().replace(/-/g, '')}`;

    const paymentRef = db.collection('payments').doc(reference);

    await paymentRef.create({
      reference,
      userId: req.user!.uid,
      email,
      amountKobo,
      amountNaira,
      currency: 'NGN',
      provider: 'paystack',
      status: 'initializing',
      createdAt: FieldValue.serverTimestamp()
    });

    const response = await fetch(
      'https://api.paystack.co/transaction/initialize',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email,
          amount: amountKobo,
          currency: 'NGN',
          reference,
          callback_url: 'https://clinzy-api.onrender.com/',
          metadata: {
            uid: req.user!.uid,
            purpose: 'wallet_deposit'
          }
        })
      }
    );

    const result: any = await response.json();

    if (!response.ok || !result.status || !result.data?.authorization_url) {
      await paymentRef.update({
        status: 'initialization_failed',
        updatedAt: FieldValue.serverTimestamp()
      });

      return res.status(502).json({
        error: 'PAYMENT_INITIALIZATION_FAILED'
      });
    }

    await paymentRef.update({
      status: 'pending',
      accessCode: result.data.access_code,
      authorizationUrl: result.data.authorization_url,
      updatedAt: FieldValue.serverTimestamp()
    });

    return res.json({
      ok: true,
      reference,
      authorizationUrl: result.data.authorization_url
    });
  } catch (error) {
    console.error('CLINZY payment initialization error:', error);

    return res.status(500).json({
      error: 'PAYMENT_INITIALIZATION_ERROR'
    });
  }
});

/**
 * Verify a payment directly with Paystack.
 * GET /v1/payments/verify/:reference
 */
paymentsRouter.get('/verify/:reference', requireAuth, async (req, res) => {
  try {
    const secret = getPaystackSecret();
    const reference = String(req.params.reference || '');

    if (!secret) {
      return res.status(503).json({
        error: 'PAYMENT_NOT_CONFIGURED'
      });
    }

    if (!reference || reference.length > 100) {
      return res.status(400).json({
        error: 'INVALID_REFERENCE'
      });
    }

    const paymentRef = db.collection('payments').doc(reference);
    const paymentSnap = await paymentRef.get();

    if (
      !paymentSnap.exists ||
      paymentSnap.data()?.userId !== req.user!.uid
    ) {
      return res.status(404).json({
        error: 'PAYMENT_NOT_FOUND'
      });
    }

    const response = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: {
          Authorization: `Bearer ${secret}`
        }
      }
    );

    const result: any = await response.json();

    if (!response.ok || !result.status || !result.data) {
      return res.status(502).json({
        error: 'PAYMENT_VERIFICATION_FAILED'
      });
    }

    const payment = result.data;

    if (
      payment.reference !== reference ||
      payment.currency !== 'NGN' ||
      Number(payment.amount) !== Number(paymentSnap.data()!.amountKobo) ||
      payment.metadata?.uid !== req.user!.uid
    ) {
      return res.status(400).json({
        error: 'PAYMENT_DETAILS_MISMATCH'
      });
    }

    if (payment.status !== 'success') {
      return res.json({
        ok: true,
        status: payment.status,
        credited: false
      });
    }

    const credit = await creditPaystackDeposit({
      reference: payment.reference,
      amount: Number(payment.amount),
      currency: payment.currency,
      status: payment.status,
      metadata: payment.metadata
    });

    return res.json({
      ok: true,
      status: 'success',
      credited: credit.credited,
      alreadyCredited: credit.alreadyCredited
    });
  } catch (error) {
    console.error('CLINZY payment verification error:', error);

    return res.status(500).json({
      error: 'PAYMENT_VERIFICATION_ERROR'
    });
  }
});
