import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';

export const webhooksRouter = Router();

webhooksRouter.post('/sms/:provider', async (req, res, next) => {
  try {
    const secret = process.env.WEBHOOK_SHARED_SECRET;
    const supplied = req.header('x-clinzy-signature');

    if (!secret || !supplied || !Buffer.isBuffer(req.body)) {
      return res.status(401).json({ error: 'WEBHOOK_AUTH_REQUIRED' });
    }

    const expected = createHmac('sha256', secret)
      .update(req.body)
      .digest('hex');

    const a = Buffer.from(supplied);
    const b = Buffer.from(expected);

    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return res.status(401).json({ error: 'INVALID_SIGNATURE' });
    }

    const payload = JSON.parse(req.body.toString('utf8')) as {
      messageId?: string;
      to?: string;
      from?: string;
      text?: string;
      receivedAt?: string;
    };

    if (!payload.messageId || !payload.to || typeof payload.text !== 'string') {
      return res.status(400).json({ error: 'INVALID_SMS_PAYLOAD' });
    }

    const numberSnap = await db.collection('numbers')
      .where('e164', '==', payload.to)
      .where('status', '==', 'assigned')
      .limit(1)
      .get();

    if (numberSnap.empty) {
      return res.status(202).json({
        accepted: false,
        reason: 'NUMBER_NOT_ASSIGNED'
      });
    }

    const numberDoc = numberSnap.docs[0];

    const dedupe = db.collection('provider_events')
      .doc(`${req.params.provider}_${payload.messageId}`);

    await db.runTransaction(async tx => {
      const existing = await tx.get(dedupe);
      if (existing.exists) return;

      tx.create(dedupe, {
        provider: req.params.provider,
        messageId: payload.messageId,
        createdAt: FieldValue.serverTimestamp()
      });

      const msg = db.collection('sms_messages').doc();

      tx.create(msg, {
        numberId: numberDoc.id,
        userId: numberDoc.data()?.assignedTo,
        from: payload.from ?? null,
        to: payload.to,
        text: payload.text,
        receivedAt: payload.receivedAt
          ? new Date(payload.receivedAt)
          : new Date(),
        provider: req.params.provider
      });
    });

    res.json({ accepted: true });
  } catch (e) {
    next(e);
  }
});
