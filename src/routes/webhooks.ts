
import { Router } from 'express';

import {
  createHmac,
  timingSafeEqual
} from 'crypto';

import {
  FieldValue
} from 'firebase-admin/firestore';

import { db } from '../firebase';
import { creditFlutterwaveDeposit } from './payments';
import { processNitroWebhookPayment } from './boost-nitro-checkout';
import { clinzyGateway } from '../providers/clinzy-gateway';

export const webhooksRouter = Router();

function getSocioSmsReceivedAt(value: any): Date | null {
  const keys = new Set(['received_at','sms_received_at','message_received_at','code_received_at','otp_received_at','delivered_at']);
  const seen = new Set<any>();
  const visit = (node: any, depth = 0): Date | null => {
    if (!node || typeof node !== 'object' || depth > 8 || seen.has(node)) return null;
    seen.add(node);
    for (const [key, child] of Object.entries(node)) {
      if (keys.has(key.toLowerCase()) && child != null) {
        const date = new Date(typeof child === 'number' && child < 100000000000 ? child * 1000 : String(child));
        if (Number.isFinite(date.getTime())) return date;
      }
    }
    for (const child of Object.values(node)) {
      const found = visit(child, depth + 1);
      if (found) return found;
    }
    return null;
  };
  return visit(value);
}


function verifyFlutterwaveSignature(
  header: string | undefined,
  secretHash: string
): boolean {
  if (!header || !secretHash) return false;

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

    if (verified.meta?.purpose === 'boost_nitro_order') {
      const orderId = String(verified.meta?.orderId || '');
      const userId = String(verified.meta?.uid || '');
      if (!orderId || !userId) return res.status(400).json({ error: 'NITRO_WEBHOOK_METADATA_MISSING' });
      await processNitroWebhookPayment({
        orderId,
        userId,
        reference: String(verified.tx_ref),
        transactionId: String(verified.id),
        amountNaira: Number(verified.amount),
        currency: String(verified.currency),
        status: String(verified.status)
      });
      return res.status(200).json({ ok: true, nitroOrderProcessed: true });
    }

    await creditFlutterwaveDeposit({
      reference: String(verified.tx_ref),
      transactionId: String(verified.id),
      amountNaira: Number(verified.amount),
      currency: String(verified.currency),
      status: String(verified.status)
    });

    return res.status(200).json({ ok: true });

  } catch (error) {
    console.error('CLINZY Flutterwave webhook error:', error);

    return res.status(500).json({
      error: 'FLUTTERWAVE_WEBHOOK_PROCESSING_FAILED'
    });
  }
});

/**
 * CLINZY OWN GATEWAY
 * POST /v1/webhooks/clinzy-gateway
 */
webhooksRouter.post('/clinzy-gateway', async (req, res) => {
  try {
    if (!Buffer.isBuffer(req.body)) {
      return res.status(400).json({
        error: 'RAW_BODY_REQUIRED'
      });
    }

    let validSignature = false;

    try {
      validSignature = clinzyGateway.verifyWebhook(
        req.body,
        req.header('x-clinzy-signature')
      );
    } catch {
      return res.status(503).json({
        error: 'CLINZY_GATEWAY_NOT_CONFIGURED'
      });
    }

    if (!validSignature) {
      return res.status(401).json({
        error: 'INVALID_CLINZY_SIGNATURE'
      });
    }

    let payload: unknown;

    try {
      payload = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({
        error: 'INVALID_JSON'
      });
    }

    let sms;

    try {
      sms = clinzyGateway.parseIncomingSms(payload);
    } catch {
      return res.status(400).json({
        error: 'INVALID_CLINZY_SMS_MESSAGE'
      });
    }

    // Support both existing number field names.
    let numberQuery = await db.collection('numbers')
      .where('phoneNumber', '==', sms.phoneNumber)
      .limit(1)
      .get();

    if (numberQuery.empty) {
      numberQuery = await db.collection('numbers')
        .where('e164', '==', sms.phoneNumber)
        .limit(1)
        .get();
    }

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

    if (
      numberData.isDemo === true ||
      (
        numberData.status &&
        numberData.status !== 'assigned'
      )
    ) {
      return res.status(403).json({
        error: 'NUMBER_NOT_ACTIVE_FOR_REAL_SMS'
      });
    }

    const safeMessageId = encodeURIComponent(
      sms.providerMessageId
    );

    const messageRef = db.collection('sms_messages')
      .doc(`clinzy-gateway_${safeMessageId}`);

    try {
      await messageRef.create({
        numberId: numberDoc.id,
        userId: numberData.assignedTo,
        provider: 'clinzy-gateway',
        messageId: sms.providerMessageId,
        from: sms.sender,
        to: sms.phoneNumber,
        text: sms.message,
        receivedAt: sms.receivedAt
      });
    } catch (error: any) {
      if (error.code === 6) {
        return res.status(200).json({
          ok: true,
          duplicate: true
        });
      }

      throw error;
    }

    return res.status(200).json({
      ok: true,
      delivered: true
    });

  } catch (error) {
    console.error('CLINZY Gateway webhook error:', error);

    return res.status(500).json({
      error: 'CLINZY_GATEWAY_WEBHOOK_FAILED'
    });
  }
});

/** SOCIOSMS RENTAL WEBHOOK — signed raw-body HMAC verification. */
webhooksRouter.post('/sociosms', async (req, res) => {
  try {
    const secret = process.env.SOCIOSMS_WEBHOOK_SECRET;
    const signature = req.header('x-sociosms-signature') || '';
    if (!secret || !Buffer.isBuffer(req.body)) return res.status(503).json({ error: 'SOCIOSMS_WEBHOOK_NOT_CONFIGURED' });
    const expected = 'sha256=' + createHmac('sha256', secret).update(req.body).digest('hex');
    const a = Buffer.from(signature, 'utf8'); const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) return res.status(401).json({ error: 'INVALID_SOCIOSMS_SIGNATURE' });
    let event: any;
    try { event = JSON.parse(req.body.toString('utf8')); } catch { return res.status(400).json({ error: 'INVALID_JSON' }); }
    const eventName = String(event?.event || req.header('x-sociosms-event') || '');
    const supplierRental = event?.rental || {};
    const providerRentalId = String(supplierRental.id || '').trim();
    if (!providerRentalId) return res.status(400).json({ error: 'SOCIOSMS_RENTAL_ID_REQUIRED' });
    const supported = ['rental.created','rental.code_received','rental.cancelled','rental.expired','rental.expired_refunded'];
    if (!supported.includes(eventName)) return res.status(200).json({ ok: true, ignored: true });
    const found = await db.collection('rentals').where('providerRentalId','==',providerRentalId).limit(1).get();
    if (found.empty) return res.status(200).json({ ok: true, ignored: true, reason: 'RENTAL_NOT_FOUND' });
    const rentalDoc = found.docs[0]; const rental = rentalDoc.data();
    const code = supplierRental.code == null ? '' : String(supplierRental.code).trim();
    const message = supplierRental.message == null ? '' : String(supplierRental.message);
    const hasSms = Boolean(code || message);
    // SocioSMS emits rental.code_received specifically when an SMS arrives.
    // Its event-level created_at is therefore the delivery timestamp when the
    // rental object itself does not include a dedicated received_at field.
    const webhookCreatedAt = event?.created_at ? new Date(event.created_at) : null;
    const smsReceivedAt = getSocioSmsReceivedAt(event) ||
      (eventName === 'rental.code_received' &&
       webhookCreatedAt && Number.isFinite(webhookCreatedAt.getTime())
        ? webhookCreatedAt
        : null);
    const rentalCreatedAt = rental.createdAt && typeof rental.createdAt.toMillis === 'function'
      ? rental.createdAt.toMillis()
      : (rental.createdAt ? new Date(rental.createdAt).getTime() : null);
    const staleSms = Boolean(
      hasSms && smsReceivedAt && rentalCreatedAt !== null &&
      Number.isFinite(rentalCreatedAt) && smsReceivedAt.getTime() < rentalCreatedAt - 5000
    );
    // The signed rental.code_received event itself is authoritative proof of
    // delivery. Some valid events omit a dedicated SMS timestamp.
    const supplierConfirmsSms = eventName === 'rental.code_received' && hasSms;
    const messageFreshness = !hasSms ? null : staleSms ? 'stale'
      : (supplierConfirmsSms || smsReceivedAt) ? 'verified' : 'unverified';
    const patch: Record<string, any> = { providerLastWebhookEvent: eventName, providerLastWebhookAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() };
    if (hasSms || eventName === 'rental.code_received') {
      if (hasSms) {
        patch.messageFreshness = messageFreshness;
        patch.messageReceivedAt = smsReceivedAt || null;
        patch.messageFreshnessCheckedAt = FieldValue.serverTimestamp();
      }
      // Clear any previous SMS fields first so a new code can never be
      // paired with an older message body (or vice versa).
      patch.code = null;
      patch.message = null;
      if (!staleSms && (supplierConfirmsSms || smsReceivedAt)) {
        patch.code = code || null;
        patch.message = message || null;
        patch.status = 'received';
      } else {
        // Do not expose payloads without a signed delivery event or timestamp.
        patch.status = 'waiting';
      }
    }
    else if (eventName === 'rental.cancelled') patch.status = 'cancelled';
    else if (eventName === 'rental.expired' || eventName === 'rental.expired_refunded') patch.status = 'expired';
    else if (eventName === 'rental.created') patch.status = String(supplierRental.status || 'waiting').toLowerCase();
    const refundNgn = Number(supplierRental.refunded_ngn || 0);
    const confirmedRefund = (eventName === 'rental.cancelled' || eventName === 'rental.expired_refunded') && Number.isFinite(refundNgn) && refundNgn > 0;
    const amountKobo = Number(rental.amountKobo);
    if (confirmedRefund && Number.isFinite(amountKobo) && amountKobo > 0 && rental.userId) {
      const uid = String(rental.userId); const orderId = String(rental.orderId || rentalDoc.id);
      const walletRef = db.collection('wallets').doc(uid);
      const refundRef = db.collection('wallet_transactions').doc(orderId + '_refund');
      const orderRef = db.collection('rental_orders').doc(orderId);
      await db.runTransaction(async transaction => {
        const latest = await transaction.get(rentalDoc.ref); const existing = await transaction.get(refundRef);
        const wallet = await transaction.get(walletRef); const order = await transaction.get(orderRef);
        if (!latest.exists || existing.exists || latest.data()?.status === 'refunded') return;
        const balance = Number(wallet.data()?.balanceKobo ?? 0);
        if (!Number.isFinite(balance) || balance < 0) throw new Error('INVALID_WALLET_BALANCE');
        transaction.set(walletRef, { balanceKobo: balance + amountKobo, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
        transaction.create(refundRef, { userId: uid, type: 'otp_refund', provider: 'sociosms', amountKobo, providerRefundNgn: refundNgn, status: 'completed', orderId, rentalId: rentalDoc.id, source: 'sociosms_webhook', createdAt: FieldValue.serverTimestamp() });
        transaction.update(rentalDoc.ref, { ...patch, status: 'refunded', refundedAt: FieldValue.serverTimestamp() });
        if (order.exists) transaction.update(orderRef, { status: 'refunded', refundedAt: FieldValue.serverTimestamp() });
      });
    } else { await rentalDoc.ref.update(patch); }
    return res.status(200).json({ ok: true, delivered: hasSms, event: eventName });
  } catch (error) { console.error('CLINZY SocioSMS webhook error:', error); return res.status(500).json({ error: 'SOCIOSMS_WEBHOOK_PROCESSING_FAILED' }); }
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

    return res.status(200).json({ ok: true });

  } catch (error) {
    console.error('CLINZY SMS webhook error:', error);

    return res.status(400).json({
      error: 'WEBHOOK_FAILED'
    });
  }
});
