import { Router } from 'express';
import { z } from 'zod';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAdmin, requireAuth } from '../middleware/auth';

export const numbersRouter = Router();

const claimSchema = z.object({
  numberId: z.string().min(1).max(128)
});

numbersRouter.get('/available', requireAuth, async (req, res, next) => {
  try {
    const country = typeof req.query.country === 'string'
      ? req.query.country.toUpperCase()
      : undefined;

    let query: FirebaseFirestore.Query = db.collection('numbers')
      .where('status', '==', 'available')
      .where('isDemo', '==', true);

    if (country) {
      query = query.where('countryIso2', '==', country);
    }

    const snap = await query.limit(50).get();

    res.json({
      numbers: snap.docs.map(d => ({ id: d.id, ...d.data() })),
      demoOnly: true
    });
  } catch (e) {
    next(e);
  }
});

numbersRouter.post('/claim', requireAuth, async (req, res, next) => {
  try {
    const parsed = claimSchema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'INVALID_REQUEST' });
    }

    const ref = db.collection('numbers').doc(parsed.data.numberId);

    const result = await db.runTransaction(async tx => {
      const doc = await tx.get(ref);

      if (!doc.exists) {
        throw Object.assign(new Error('NUMBER_NOT_FOUND'), { status: 404 });
      }

      const data = doc.data()!;

      if (data.status !== 'available' || data.isDemo !== true) {
        throw Object.assign(new Error('NUMBER_NOT_AVAILABLE'), { status: 409 });
      }

      tx.update(ref, {
        status: 'assigned',
        assignedTo: req.user!.uid,
        assignedAt: FieldValue.serverTimestamp()
      });

      const assignment = db.collection('assignments').doc();

      tx.set(assignment, {
        userId: req.user!.uid,
        numberId: ref.id,
        status: 'active',
        isDemo: true,
        createdAt: FieldValue.serverTimestamp()
      });

      return {
        assignmentId: assignment.id,
        numberId: ref.id,
        e164: data.e164,
        isDemo: true
      };
    });

    res.status(201).json(result);
  } catch (e) {
    next(e);
  }
});

numbersRouter.get('/my', requireAuth, async (req, res, next) => {
  try {
    const snap = await db.collection('numbers')
      .where('assignedTo', '==', req.user!.uid)
      .get();

    res.json({
      numbers: snap.docs.map(d => ({ id: d.id, ...d.data() }))
    });
  } catch (e) {
    next(e);
  }
});

numbersRouter.get('/:id/messages', requireAuth, async (req, res, next) => {
  try {
    const number = await db.collection('numbers').doc(req.params.id).get();

    if (!number.exists || number.data()?.assignedTo !== req.user!.uid) {
      return res.status(404).json({ error: 'NUMBER_NOT_FOUND' });
    }

    const snap = await db.collection('sms_messages')
      .where('numberId', '==', req.params.id)
      .orderBy('receivedAt', 'desc')
      .limit(100)
      .get();

    res.json({
      messages: snap.docs.map(d => ({ id: d.id, ...d.data() }))
    });
  } catch (e) {
    next(e);
  }
});

numbersRouter.post('/:id/release', requireAuth, async (req, res, next) => {
  try {
    const ref = db.collection('numbers').doc(req.params.id);

    await db.runTransaction(async tx => {
      const doc = await tx.get(ref);

      if (!doc.exists || doc.data()?.assignedTo !== req.user!.uid) {
        throw Object.assign(new Error('NUMBER_NOT_FOUND'), { status: 404 });
      }

      tx.update(ref, {
        status: 'released',
        assignedTo: null,
        releasedAt: FieldValue.serverTimestamp()
      });
    });

    res.json({
      ok: true,
      note: 'Demo assignment released. Provider-backed numbers require provider release handling.'
    });
  } catch (e) {
    next(e);
  }
});

numbersRouter.post('/admin/inventory', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const schema = z.object({
      e164: z.string().regex(/^\+[1-9]\d{6,14}$/),
      countryIso2: z.string().length(2).transform(v => v.toUpperCase()),
      countryName: z.string().min(2),
      callingCode: z.string().min(2)
    });

    const parsed = schema.safeParse(req.body);

    if (!parsed.success) {
      return res.status(400).json({ error: 'INVALID_REQUEST' });
    }

    const ref = await db.collection('numbers').add({
      ...parsed.data,
      status: 'available',
      isDemo: true,
      provider: null,
      createdAt: FieldValue.serverTimestamp()
    });

    res.status(201).json({
      id: ref.id,
      isDemo: true,
      warning: 'Demo inventory only; not a real telephone number.'
    });
  } catch (e) {
    next(e);
  }
});
