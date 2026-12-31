import { Router, Request, Response } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth';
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

async function submitSupportIssue(req: Request, res: Response): Promise<void> {
  try {
    const category = String(req.body?.category ?? '').trim().toLowerCase();
    const rentalId = String(req.body?.rentalId ?? '').trim().slice(0, 160);
    const message = String(req.body?.message ?? '').trim();

    if (!allowedCategories.has(category)) {
      res.status(400).json({ error: 'INVALID_SUPPORT_CATEGORY' });
      return;
    }

    if (message.length < 10 || message.length > 3000) {
      res.status(400).json({
        error: 'INVALID_SUPPORT_MESSAGE',
        message: 'Describe the issue using 10 to 3000 characters.'
      });
      return;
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

    res.status(201).json({
      success: true,
      ticketId: ticket.id,
      status: 'open'
    });
  } catch (error) {
    console.error('Support issue submission failed:', error);
    res.status(500).json({ error: 'SUPPORT_SUBMISSION_FAILED' });
  }
}

// Admin-only inbox: never return internal user IDs or document IDs to the browser.
supportRouter.get('/my/issues', requireAuth, async (req, res) => {
  try {
    const snap = await db.collection('support_tickets')
      .where('userId', '==', req.user!.uid)
      .limit(100)
      .get();
    const tickets = snap.docs.map(doc => {
      const data = doc.data();
      const iso = (value: any) => value?.toDate ? value.toDate().toISOString() : null;
      return {
        id: doc.id,
        category: data.category ?? 'other',
        message: data.message ?? '',
        status: data.status ?? 'open',
        reply: data.adminReply ?? '',
        createdAt: iso(data.createdAt),
        repliedAt: iso(data.repliedAt),
        updatedAt: iso(data.updatedAt)
      };
    }).sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime());
    return res.json({ success: true, tickets });
  } catch (error) {
    console.error('Customer support reports load failed:', error);
    return res.status(500).json({ error: 'MY_SUPPORT_REPORTS_FAILED' });
  }
});

supportRouter.get('/admin/issues', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection('support_tickets')
      .orderBy('createdAt', 'desc')
      .limit(200)
      .get();
    const tickets = snap.docs.map(doc => {
      const data = doc.data();
      const dateValue = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : null;
      const updatedValue = data.updatedAt?.toDate ? data.updatedAt.toDate().toISOString() : null;
      return {
        id: doc.id,
        email: data.email ?? 'Email unavailable',
        category: data.category ?? 'other',
        message: data.message ?? '',
        status: data.status ?? 'open',
        reply: data.adminReply ?? '',
        createdAt: dateValue,
        updatedAt: updatedValue
      };
    });
    return res.json({ success: true, tickets });
  } catch (error) {
    console.error('Support inbox load failed:', error);
    return res.status(500).json({ error: 'SUPPORT_INBOX_FAILED' });
  }
});

supportRouter.patch('/admin/issues/:id/reply', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id ?? '').trim().slice(0, 160);
    const reply = String(req.body?.reply ?? '').trim();
    const status = String(req.body?.status ?? 'answered').trim().toLowerCase();
    if (!id || reply.length < 2 || reply.length > 3000 || !['answered', 'open', 'resolved'].includes(status)) {
      return res.status(400).json({ error: 'INVALID_SUPPORT_REPLY' });
    }
    const ref = db.collection('support_tickets').doc(id);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'SUPPORT_TICKET_NOT_FOUND' });
    await ref.update({
      adminReply: reply,
      status,
      repliedAt: new Date(),
      repliedBy: req.user!.uid,
      updatedAt: new Date()
    });
    return res.json({ success: true, status });
  } catch (error) {
    console.error('Support reply failed:', error);
    return res.status(500).json({ error: 'SUPPORT_REPLY_FAILED' });
  }
});

supportRouter.post('/issues', requireAuth, (req, res) => {
  void submitSupportIssue(req, res);
});
