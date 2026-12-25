
import { Router } from 'express';
import { randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth } from '../middleware/auth';

export const paymentsRouter = Router();

const MIN_DEPOSIT_NAIRA = 100;
const MAX_DEPOSIT_NAIRA = 1000000;

function getFlutterwaveSecret() {
  return process.env.FLUTTERWAVE_SECRET_KEY;
}

function nairaToKobo(amount: number): number {
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('INVALID_PAYMENT_AMOUNT');
  }

  const kobo = Math.round(amount * 100);

  if (!Number.isSafeInteger(kobo)) {
    throw new Error('INVALID_PAYMENT_AMOUNT');
  }

  return kobo;
}

/**
 * Credit a verified Flutterwave payment exactly once.
 * Also used by the Flutterwave webhook.
 */
export async function creditFlutterwaveDeposit(data: {
  reference: string;
  transactionId: string;
  amountNaira: number;
  currency: string;
  status: string;
}) {
  if (
    data.status !== 'successful' ||
    data.currency !== 'NGN' ||
    !data.reference ||
    !data.transactionId
  ) {
    throw new Error('PAYMENT_NOT_SUCCESSFUL');
  }

  const paymentRef = db.collection('payments').doc(data.reference);
  const paymentSnap = await paymentRef.get();

  if (!paymentSnap.exists) {
    throw new Error('PAYMENT_REFERENCE_NOT_FOUND');
  }

  const payment = paymentSnap.data()!;
  const amountKobo = nairaToKobo(data.amountNaira);

  if (
    payment.provider !== 'flutterwave' ||
    payment.reference !== data.reference ||
    payment.amountKobo !== amountKobo ||
    payment.currency !== 'NGN'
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
      provider: 'flutterwave',
      reference: data.reference,
      transactionId: data.transactionId,
      amountKobo,
      amountNaira: amountKobo / 100,
      currency: 'NGN',
      createdAt: FieldValue.serverTimestamp()
    });

    transaction.update(paymentRef, {
      status: 'credited',
      transactionId: data.transactionId,
      creditedAt: FieldValue.serverTimestamp()
    });

    return { credited: true, alreadyCredited: false };
  });
}

/**
 * Initialize Flutterwave wallet checkout.
 * POST /v1/payments/initialize
 */
paymentsRouter.post('/initialize', requireAuth, async (req, res) => {
  try {
    const secret = getFlutterwaveSecret();

    if (!secret) {
      return res.status(503).json({
        error: 'PAYMENT_NOT_CONFIGURED'
      });
    }

    const email = req.user?.email;

    // Accept both field names so the existing frontend works.
    const rawAmount = req.body?.amountNaira ?? req.body?.amount;
    const amountNaira = Number(rawAmount);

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
      provider: 'flutterwave',
      status: 'initializing',
      createdAt: FieldValue.serverTimestamp()
    });

    const response = await fetch(
      'https://api.flutterwave.com/v3/payments',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secret}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          tx_ref: reference,
          amount: amountNaira,
          currency: 'NGN',
          redirect_url: 'https://clinzy-api.onrender.com/',
          customer: {
            email
          },
          customizations: {
            title: 'CLINZY NUMBERS',
            description: 'Wallet funding'
          },
          meta: {
            uid: req.user!.uid,
            purpose: 'wallet_deposit'
          }
        })
      }
    );

    const result: any = await response.json();

    if (
      !response.ok ||
      result.status !== 'success' ||
      !result.data?.link
    ) {
      await paymentRef.update({
        status: 'initialization_failed',
        updatedAt: FieldValue.serverTimestamp()
      });

      console.error('Flutterwave initialization response:', result);

      return res.status(502).json({
        error: 'PAYMENT_INITIALIZATION_FAILED'
      });
    }

    await paymentRef.update({
      status: 'pending',
      authorizationUrl: result.data.link,
      updatedAt: FieldValue.serverTimestamp()
    });

    return res.json({
      ok: true,
      reference,
      authorizationUrl: result.data.link
    });
  } catch (error) {
    console.error('CLINZY Flutterwave initialization error:', error);

    return res.status(500).json({
      error: 'PAYMENT_INITIALIZATION_ERROR'
    });
  }
});

/**
 * Verify payment directly with Flutterwave.
 * GET /v1/payments/verify/:reference?transaction_id=...
 */
paymentsRouter.get('/verify/:reference', requireAuth, async (req, res) => {
  try {
    const secret = getFlutterwaveSecret();
    const reference = String(req.params.reference || '');
    const transactionId = String(req.query.transaction_id || '');

    if (!secret) {
      return res.status(503).json({
        error: 'PAYMENT_NOT_CONFIGURED'
      });
    }

    if (
      !reference ||
      reference.length > 100 ||
      !transactionId ||
      transactionId.length > 100
    ) {
      return res.status(400).json({
        error: 'PAYMENT_REFERENCE_OR_TRANSACTION_ID_MISSING'
      });
    }

    const paymentRef = db.collection('payments').doc(reference);
    const paymentSnap = await paymentRef.get();

    if (
      !paymentSnap.exists ||
      paymentSnap.data()?.userId !== req.user!.uid ||
      paymentSnap.data()?.provider !== 'flutterwave'
    ) {
      return res.status(404).json({
        error: 'PAYMENT_NOT_FOUND'
      });
    }

    const response = await fetch(
      `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(transactionId)}/verify`,
      {
        headers: {
          Authorization: `Bearer ${secret}`
        }
      }
    );

    const result: any = await response.json();

    if (
      !response.ok ||
      result.status !== 'success' ||
      !result.data
    ) {
      return res.status(502).json({
        error: 'PAYMENT_VERIFICATION_FAILED'
      });
    }

    const payment = result.data;
    const storedPayment = paymentSnap.data()!;
    const verifiedAmountKobo = nairaToKobo(Number(payment.amount));

    if (
      String(payment.id) !== transactionId ||
      payment.tx_ref !== reference ||
      payment.currency !== 'NGN' ||
      verifiedAmountKobo !== Number(storedPayment.amountKobo) ||
      (
        payment.customer?.email &&
        String(payment.customer.email).toLowerCase() !==
          String(storedPayment.email).toLowerCase()
      ) ||
      (
        payment.meta?.uid &&
        payment.meta.uid !== req.user!.uid
      )
    ) {
      return res.status(400).json({
        error: 'PAYMENT_DETAILS_MISMATCH'
      });
    }

    if (payment.status !== 'successful') {
      return res.json({
        ok: true,
        status: payment.status,
        credited: false
      });
    }

    const credit = await creditFlutterwaveDeposit({
      reference,
      transactionId,
      amountNaira: Number(payment.amount),
      currency: payment.currency,
      status: payment.status
    });

    return res.json({
      ok: true,
      status: 'successful',
      credited: credit.credited,
      alreadyCredited: credit.alreadyCredited
    });
  } catch (error) {
    console.error('CLINZY Flutterwave verification error:', error);

    return res.status(500).json({
      error: 'PAYMENT_VERIFICATION_ERROR'
    });
  }
});

/**
 * Keep the old export temporarily so the existing webhook file
 * continues to compile while we replace its Paystack handler.
 */
export async function creditPaystackDeposit(_data: {
  reference: string;
  amount: number;
  currency: string;
  status: string;
  metadata?: any;
}) {
  throw new Error('PAYSTACK_PAYMENT_DISABLED');
}
