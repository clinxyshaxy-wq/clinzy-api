import { Router } from 'express';
import {
  createHmac,
  timingSafeEqual
} from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { creditPaystackDeposit } from './payments';

export const webhooksRouter = Router();

const PAYSTACK_TOLERANCE_SECONDS = 300;

/**
 * Verify Paystack's new webhook signing-secret format.
 */
function verifyPaystackSignature(
  rawBody: Buffer,
  header: string | undefined,
  secret: string
): boolean {
  if (!header || !secret || !Buffer.isBuffer(rawBody)) {
    return false;
  }

  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(',')) {
    const [key, ...remaining] = part.trim().split('=');
    const value = remaining.join('=').trim();

    if (key === 't') {
      if (!/^\d+$/.test(value) || timestamp !== null) {
        return false;
      }

      timestamp = Number(value);
    }

    if (key === 'v1') {
      const separator = value.indexOf(':');

      if (separator === -1) continue;

      const keyId = value.slice(0, separator);
      const signature = value.slice(separator + 1);

      if (
        /^whk_[a-zA-Z0-9]+$/.test(keyId) &&
        /^[a-f0-9]{128}$/.test(signature)
      ) {
        signatures.push(signature);
      }
    }
  }

  if (timestamp === null || signatures.length === 0) {
    return false;
  }

  const now = Math.floor(Date.now() / 1000);

  if (
    Math.abs(now - timestamp) >
    PAYSTACK_TOLERANCE_SECONDS
  ) {
    return false;
  }

  const message = Buffer.concat([
    Buffer.from(`${timestamp}.`, 'utf8'),
    rawBody
  ]);

  const expected = createHmac('sha512', secret)
    .update(message)
    .digest();

  return signatures.some(signature => {
    const supplied = Buffer.from(signature, 'hex');

    return (
      supplied.length === expected.length &&
      timingSafeEqual(expected, supplied)
    );
  });
}

/**
 * PAYSTACK WEBHOOK
 * POST /v1/webhooks/paystack
 */
webhooksRouter.post('/paystack', async (req, res) => {
  try {
    const secret = process.env.PAYSTACK_WEBHOOK_SECRET;

    if (!secret) {
      console.error('Paystack webhook secret is missing.');
      return res.status(503).json({
        error: 'PAYSTACK_WEBHOOK_NOT_CONFIGURED'
      });
    }

    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({
        error: 'RAW_BODY_REQUIRED'
      });
    }

    const signature = req.header('Paystack-Signature');

    const valid = verifyPaystackSignature(
      req.body,
      signature,
      secret
    );

    if (!valid) {
      return res.status(401).json({
        error: 'INVALID_PAYSTACK_SIGNATURE'
      });
    }

    const event = JSON.parse(req.body.toString('utf8'));

    // Ignore events that do not credit customer wallets.
    if (event.event !== 'charge.success') {
      return res.status(200).json({
        ok: true,
        ignored: true
      });
    }

    const payment = event.data;

    if (
      !payment ||
      !payment.reference ||
      !payment.amount ||
      !payment.currency ||
      !payment.metadata
    ) {
      return res.status(400).json({
        error: 'INVALID_PAYMENT_EVENT'
      });
    }

    await creditPaystackDeposit({
      reference: String(payment.reference),
      amount: Number(payment.amount),
      currency: String(payment.currency),
      status: String(payment.status),
      metadata: payment.metadata
    });

    return res.status(200).json({
      ok: true
    });
  } catch (error) {
    console.error('CLINZY Paystack webhook error:', error);

    return res.status(500).json({
      error: 'PAYSTACK_WEBHOOK_PROCESSING_FAILED'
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
    console.error('CLINZY webhook error:', error);

    return res.status(400).json({
      error: 'WEBHOOK_FAILED'
    });
  }
});
