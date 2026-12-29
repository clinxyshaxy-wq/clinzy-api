import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const promoterRouter = Router();
const promoters = db.collection('boost_promoters');

const clean = (value: unknown, max = 160) => String(value ?? '').trim().slice(0, max);
const allowedPlatforms = new Set([
  'Instagram', 'TikTok', 'Facebook', 'YouTube', 'Telegram',
  'X', 'Snapchat', 'LinkedIn', 'Reddit', 'Other'
]);
const allowedWork = new Set([
  'content_creation',
  'creator_promotion',
  'campaign_feedback',
  'permitted_sharing'
]);

promoterRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const snap = await promoters.doc(req.user!.uid).get();
    return res.json({ success: true, promoter: snap.exists ? { id: snap.id, ...snap.data() } : null });
  } catch (error) { next(error); }
});

promoterRouter.post('/apply', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const name = clean(req.body?.name, 80);
    const bio = clean(req.body?.bio, 500);
    const rawPlatforms: unknown[] = Array.isArray(req.body?.platforms) ? req.body.platforms : [];
    const rawWorkTypes: unknown[] = Array.isArray(req.body?.workTypes) ? req.body.workTypes : [];
    const platforms: string[] = Array.from(new Set<string>(rawPlatforms.map(item => clean(item, 30))));
    const workTypes: string[] = Array.from(new Set<string>(rawWorkTypes.map(item => clean(item, 40))));
    const acceptedPolicy = req.body?.acceptedPolicy === true;

    if (name.length < 2 || !platforms.length || platforms.some((item: string) => !allowedPlatforms.has(item)) ||
        !workTypes.length || workTypes.some((item: string) => !allowedWork.has(item)) || !acceptedPolicy) {
      return res.status(400).json({ error: 'INVALID_PROMOTER_APPLICATION' });
    }

    const ref = promoters.doc(uid);
    const existing = await ref.get();
    if (existing.exists && existing.data()?.status !== 'rejected') {
      return res.status(409).json({ error: 'PROMOTER_APPLICATION_ALREADY_EXISTS', status: existing.data()?.status });
    }

    await ref.set({
      uid,
      name,
      email: clean(req.user!.email, 160),
      bio,
      platforms,
      workTypes,
      status: 'pending',
      acceptedPolicy: true,
      policyVersion: '2026-12',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });

    return res.status(201).json({
      success: true,
      status: 'pending',
      message: 'Your promoter application has been submitted for review.'
    });
  } catch (error) { next(error); }
});

promoterRouter.get('/admin', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await promoters.orderBy('updatedAt', 'desc').limit(200).get();
    return res.json({ success: true, promoters: snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) });
  } catch (error) { next(error); }
});

promoterRouter.patch('/admin/:uid', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const uid = clean(req.params.uid, 128);
    const status = clean(req.body?.status, 20);
    if (!uid || !['approved', 'rejected'].includes(status)) {
      return res.status(400).json({ error: 'INVALID_PROMOTER_REVIEW' });
    }
    const ref = promoters.doc(uid);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'PROMOTER_NOT_FOUND' });

    await ref.update({
      status,
      reviewedAt: FieldValue.serverTimestamp(),
      reviewedBy: req.user!.uid,
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.json({ success: true, status });
  } catch (error) { next(error); }
});
