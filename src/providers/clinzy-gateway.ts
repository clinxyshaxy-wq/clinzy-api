
import {
  createHmac,
  timingSafeEqual
} from 'crypto';

import { z } from 'zod';

import type {
  SmsWebhookGateway,
  IncomingSms
} from './types';

const messageSchema = z.object({
  messageId: z.string().min(1).max(200),
  to: z.string().regex(/^\+[1-9]\d{6,14}$/),
  from: z.string().min(1).max(40),
  text: z.string().min(1).max(10000),
  receivedAt: z.string().datetime().optional()
});

function getWebhookSecret(): string {
  const secret = process.env.CLINZY_GATEWAY_WEBHOOK_SECRET;

  if (!secret) {
    throw new Error(
      'CLINZY_GATEWAY_WEBHOOK_SECRET is missing.'
    );
  }

  return secret;
}

export const clinzyGateway: SmsWebhookGateway = {
  id: 'clinzy-gateway',

  verifyWebhook(
    rawBody: Buffer,
    signature?: string
  ): boolean {
    if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) {
      return false;
    }

    const expected = createHmac(
      'sha256',
      getWebhookSecret()
    )
      .update(rawBody)
      .digest();

    const supplied = Buffer.from(signature, 'hex');

    return (
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected)
    );
  },

  parseIncomingSms(payload: unknown): IncomingSms {
    const parsed = messageSchema.safeParse(payload);

    if (!parsed.success) {
      throw new Error('INVALID_CLINZY_SMS_MESSAGE');
    }

    return {
      providerMessageId: parsed.data.messageId,
      phoneNumber: parsed.data.to,
      sender: parsed.data.from,
      message: parsed.data.text,
      receivedAt: parsed.data.receivedAt
        ? new Date(parsed.data.receivedAt)
        : new Date()
    };
  }
};
