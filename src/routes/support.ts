import { Router } from 'express';
import { requireAuth } from '../middleware/auth';
import { db } from '../firebase';

export const supportRouter = Router();

const allowedCategories = new Set([
  'account',
  'wallet',
  'number',
  'otp',
  'refund',
  'other'
]);

supportRouter.post('/issues', requireAuth, async (req, res) => {
  try {
    const category = String(req.body?.category ?? '').trim().toLowerCase();
    const rentalId = String(req.body?.rentalId ?? '').trim().slice(0, 160);
    const message = String(req.body?.message ?? '').trim();

    if (!allowedCategories.has(category)) {
      return res.status(400).json({ error: 'INVALID_SUPPORT_CATEGORY' });
    }

    if (message.length < 10 || message.length > 3000) {
      return res.status(400).json({
        error: 'INVALID_SUPPORT_MESSAGE',
        message: 'Describe the issue using 10 to 3000 characters.'
      });
    }

    const ticket = await db.collection('support_tickets').add({
      userId: req.user!.uid,
      email: req.user!.email ?? null,
      category,
      rentalId: rentalId || null,
      message,
      status: 'open',
      createdAt: new Date(),
      updatedAt: new Date()
    });

    return res.status(201).json({
      success: true,
      ticketId: ticket.id,
      status: 'open'
    });
  } catch (error) {
    console.error('Support issue submission failed:', error);
    return res.status(500).json({ error: 'SUPPORT_SUBMISSION_FAILED' });
  }
});
