
import {
  Router
} from 'express';

import {
  createHmac,
  timingSafeEqual
} from 'crypto';

import {
  FieldValue
} from 'firebase-admin/firestore';

import { db } from '../firebase';
import { creditFlutterwaveDeposit } from './payments';

export const webhooksRouter = Router();

/**
 * Verify Flutterwave webhook Secret Hash.
 */
function verifyFlutterwaveSignature(
  header: string | undefined,
  secretHash: string
): boolean {
  if (!header || !secretHash) {
    return false;
  }

  const supplied = Buffer.from(header, 'utf8');
  const expected = Buffer.from(secretHash, 'utf8');

  return (
    supplied.length === expected.length &&
    timingSafeEqual(supplied, expected)
  );
}

/**
 * FLUTTERWAVE WEBHOOK
 * POST /v1/webhooks/flutterwave
 */
webhooksRouter.post('/flutterwave', async (req, res) => {
  try {
    const secretHash = process.env.FLUTTERWAVE_SECRET_HASH;

    if (!secretHash) {
      console.error('Flutterwave webhook Secret Hash is missing.');

      return res.status(503).json({
        error: 'FLUTTERWAVE_WEBHOOK_NOT_CONFIGURED'
      });
    }

    if (!verifyFlutterwaveSignature(
      req.header('verif-hash'),
      secretHash
    )) {
      return res.status(401).json({
        error: 'INVALID_FLUTTERWAVE_SIGNATURE'
      });
    }

    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({
        error: 'RAW_BODY_REQUIRED'
      });
    }

    const event = JSON.parse(req.body.toString('utf8'));

    if (event.event !== 'charge.completed') {
      return res.status(200).json({
        ok: true,
        ignored: true
      });
    }

    const payment = event.data;

    if (
      !payment ||
      !payment.id ||
      !payment.tx_ref ||
      !payment.status
    ) {
      return res.status(400).json({
        error: 'INVALID_PAYMENT_EVENT'
      });
    }

    // Ignore unsuccessful payments.
    if (payment.status !== 'successful') {
      return res.status(200).json({
        ok: true,
        ignored: true
      });
    }

    const secret = process.env.FLUTTERWAVE_SECRET_KEY;

    if (!secret) {
      return res.status(503).json({
        error: 'FLUTTERWAVE_SECRET_NOT_CONFIGURED'
      });
    }

    // Verify directly with Flutterwave before crediting.
    const response = await fetch(
      `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(String(payment.id))}/verify`,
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
      console.error('Flutterwave webhook verification failed.');

      return res.status(502).json({
        error: 'PAYMENT_VERIFICATION_FAILED'
      });
    }

    const verified = result.data;

    if (
      String(verified.id) !== String(payment.id) ||
      verified.tx_ref !== String(payment.tx_ref) ||
      verified.currency !== 'NGN' ||
      verified.status !== 'successful'
    ) {
      return res.status(400).json({
        error: 'PAYMENT_DETAILS_MISMATCH'
      });
    }

    await creditFlutterwaveDeposit({
      reference: String(verified.tx_ref),
      transactionId: String(verified.id),
      amountNaira: Number(verified.amount),
      currency: String(verified.currency),
      status: String(verified.status)
    });

    return res.status(200).json({
      ok: true
    });

  } catch (error) {
    console.error('CLINZY Flutterwave webhook error:', error);

    return res.status(500).json({
      error: 'FLUTTERWAVE_WEBHOOK_PROCESSING_FAILED'
    });
  }
});

/**
 * EXISTING SMS PROVIDER WEBHOOK
 * POST /v1/webhooks/:provider
 */
webhooksRouter.post('/:provider', async (req, res) => {
  try {
    const secret = process.env.SMS_WEBHOOK_SECRET;
    const signature = req.header('x-clinzy-signature');

    if (!secret || !signature || !Buffer.isBuffer(req.body)) {
      return res.status(401).json({
        error: 'INVALID_WEBHOOK'
      });
    }

    const expected = createHmac('sha256', secret)
      .update(req.body)
      .digest('hex');

    const suppliedBuffer = Buffer.from(signature, 'hex');
    const expectedBuffer = Buffer.from(expected, 'hex');

    if (
      suppliedBuffer.length !== expectedBuffer.length ||
      !timingSafeEqual(suppliedBuffer, expectedBuffer)
    ) {
      return res.status(401).json({
        error: 'INVALID_SIGNATURE'
      });
    }

    const event = JSON.parse(req.body.toString('utf8'));

    if (
      !event.messageId ||
      !event.to ||
      !event.from ||
      !event.text
    ) {
      return res.status(400).json({
        error: 'INVALID_MESSAGE'
      });
    }

    const numberQuery = await db.collection('numbers')
      .where('phoneNumber', '==', event.to)
      .limit(1)
      .get();

    if (numberQuery.empty) {
      return res.status(404).json({
        error: 'NUMBER_NOT_FOUND'
      });
    }

    const numberDoc = numberQuery.docs[0];
    const numberData = numberDoc.data();

    if (!numberData.assignedTo) {
      return res.status(404).json({
        error: 'NUMBER_NOT_ASSIGNED'
      });
    }

    const messageRef = db.collection('sms_messages')
      .doc(String(event.messageId));

    await messageRef.create({
      numberId: numberDoc.id,
      userId: numberData.assignedTo,
      provider: req.params.provider,
      messageId: String(event.messageId),
      from: String(event.from),
      to: String(event.to),
      text: String(event.text),
      receivedAt: FieldValue.serverTimestamp()
    }).catch((error: any) => {
      if (error.code !== 6) throw error;
    });

    return res.status(200).json({
      ok: true
    });

  } catch (error) {
    console.error('CLINZY SMS webhook error:', error);

    return res.status(400).json({
      error: 'WEBHOOK_FAILED'
    });
  }
});
