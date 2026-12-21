import { Router } from 'express';
import { createHmac, timingSafeEqual } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';

export const webhooksRouter = Router();

webhooksRouter.post('/:provider', async (req, res) => {
  try {
    const secret = process.env.SMS_WEBHOOK_SECRET;
    const signature = req.header('x-clinzy-signature');

    if (!secret || !signature || !Buffer.isBuffer(req.body)) {
      return res.status(401).json({ error: 'INVALID_WEBHOOK' });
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
      return res.status(401).json({ error: 'INVALID_SIGNATURE' });
    }

    const event = JSON.parse(req.body.toString('utf8'));

    if (!event.messageId || !event.to || !event.from || !event.text) {
      return res.status(400).json({ error: 'INVALID_MESSAGE' });
    }

    const numberQuery = await db.collection('numbers')
      .where('phoneNumber', '==', event.to)
      .limit(1)
      .get();

    if (numberQuery.empty) {
      return res.status(404).json({ error: 'NUMBER_NOT_FOUND' });
    }

    const numberDoc = numberQuery.docs[0];
    const numberData = numberDoc.data();

    if (!numberData.assignedTo) {
      return res.status(404).json({ error: 'NUMBER_NOT_ASSIGNED' });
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
    console.error('CLINZY webhook error:', error);
    return res.status(400).json({ error: 'WEBHOOK_FAILED' });
  }
});
