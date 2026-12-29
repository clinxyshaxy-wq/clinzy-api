import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const promoterRouter = Router();
const promoters = db.collection('boost_promoters');
const tasks = db.collection('boost_campaign_tasks');
const earnings = db.collection('boost_promoter_earnings');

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
const validReward = (value: unknown) =>
  Number.isFinite(Number(value)) && Number(value) >= 0 && Number(value) <= 1000000;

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

    if (name.length < 2 || !platforms.length || platforms.some(item => !allowedPlatforms.has(item)) ||
        !workTypes.length || workTypes.some(item => !allowedWork.has(item)) || !acceptedPolicy) {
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

/* ADMIN CAMPAIGN SETUP
   Tasks are limited to permitted promotion work; they do not pay for fake metrics. */
promoterRouter.post('/tasks/admin', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const orderId = clean(req.body?.orderId, 128);
    const title = clean(req.body?.title, 120);
    const instructions = clean(req.body?.instructions, 2000);
    const platform = clean(req.body?.platform, 30);
    const workType = clean(req.body?.workType, 40);
    const rewardNaira = Math.round(Number(req.body?.rewardNaira) * 100) / 100;

    if (!orderId || !title || instructions.length < 10 || !allowedPlatforms.has(platform) ||
        !allowedWork.has(workType) || !validReward(rewardNaira)) {
      return res.status(400).json({ error: 'INVALID_CAMPAIGN_TASK' });
    }

    const orderRef = db.collection('boost_orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) return res.status(404).json({ error: 'BOOST_ORDER_NOT_FOUND' });
    const order = orderSnap.data()!;
    if (order.platform !== platform) return res.status(400).json({ error: 'CAMPAIGN_PLATFORM_MISMATCH' });

    const duplicate = await tasks.where('orderId', '==', orderId).limit(1).get();
    if (!duplicate.empty) return res.status(409).json({ error: 'CAMPAIGN_TASK_ALREADY_EXISTS' });

    const ref = tasks.doc();
    await ref.set({
      orderId,
      customerId: clean(order.userId, 128),
      platform,
      serviceType: clean(order.serviceType, 30),
      workType,
      title,
      instructions,
      targetLink: clean(order.link, 2048),
      rewardNaira,
      status: 'open',
      claimedBy: null,
      proofUrl: null,
      proofNote: null,
      createdBy: req.user!.uid,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    await orderRef.update({
      status: 'approved',
      deliveryStatus: 'campaign_open',
      campaignTaskId: ref.id,
      updatedAt: FieldValue.serverTimestamp()
    });

    return res.status(201).json({ success: true, taskId: ref.id, status: 'open' });
  } catch (error) { next(error); }
});

promoterRouter.get('/tasks', requireAuth, async (req, res, next) => {
  try {
    const promoterSnap = await promoters.doc(req.user!.uid).get();
    if (!promoterSnap.exists || promoterSnap.data()?.status !== 'approved') {
      return res.status(403).json({ error: 'APPROVED_PROMOTER_REQUIRED' });
    }
    const snap = await tasks.where('status', '==', 'open').limit(100).get();
    const allowed = new Set<string>(Array.isArray(promoterSnap.data()?.platforms) ? promoterSnap.data()!.platforms : []);
    const items = snap.docs
      .map(doc => ({ id: doc.id, ...doc.data() }))
      .filter((task: any) => allowed.has(String(task.platform)));
    return res.json({ success: true, tasks: items });
  } catch (error) { next(error); }
});

promoterRouter.post('/tasks/:id/claim', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const promoterRef = promoters.doc(uid);
    const taskRef = tasks.doc(clean(req.params.id, 128));
    await db.runTransaction(async transaction => {
      const promoterSnap = await transaction.get(promoterRef);
      const taskSnap = await transaction.get(taskRef);
      if (!promoterSnap.exists || promoterSnap.data()?.status !== 'approved') {
        throw new Error('APPROVED_PROMOTER_REQUIRED');
      }
      if (!taskSnap.exists) throw new Error('CAMPAIGN_TASK_NOT_FOUND');
      const task = taskSnap.data()!;
      const promoter = promoterSnap.data()!;
      if (!Array.isArray(promoter.platforms) || !promoter.platforms.includes(task.platform)) {
        throw new Error('PROMOTER_PLATFORM_NOT_APPROVED');
      }
      if (task.status !== 'open') throw new Error('CAMPAIGN_TASK_UNAVAILABLE');
      transaction.update(taskRef, {
        status: 'claimed',
        claimedBy: uid,
        claimedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
      if (task.orderId) {
        transaction.update(db.collection('boost_orders').doc(String(task.orderId)), {
          status: 'processing',
          deliveryStatus: 'campaign_in_progress',
          updatedAt: FieldValue.serverTimestamp()
        });
      }
    });
    return res.json({ success: true, status: 'claimed' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CAMPAIGN_CLAIM_FAILED';
    const status = message === 'CAMPAIGN_TASK_NOT_FOUND' ? 404 :
      message === 'APPROVED_PROMOTER_REQUIRED' || message === 'PROMOTER_PLATFORM_NOT_APPROVED' ? 403 :
      message === 'CAMPAIGN_TASK_UNAVAILABLE' ? 409 : 500;
    return res.status(status).json({ error: message });
  }
});

promoterRouter.get('/tasks/mine', requireAuth, async (req, res, next) => {
  try {
    const snap = await tasks.where('claimedBy', '==', req.user!.uid).limit(100).get();
    const items = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    return res.json({ success: true, tasks: items });
  } catch (error) { next(error); }
});

promoterRouter.post('/tasks/:id/proof', requireAuth, async (req, res, next) => {
  try {
    const taskRef = tasks.doc(clean(req.params.id, 128));
    const proofUrl = clean(req.body?.proofUrl, 2048);
    const proofNote = clean(req.body?.proofNote, 1000);
    let parsed: URL;
    try { parsed = new URL(proofUrl); } catch {
      return res.status(400).json({ error: 'INVALID_PROOF_URL' });
    }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
      return res.status(400).json({ error: 'INVALID_PROOF_URL' });
    }

    await db.runTransaction(async transaction => {
      const snap = await transaction.get(taskRef);
      if (!snap.exists) throw new Error('CAMPAIGN_TASK_NOT_FOUND');
      const task = snap.data()!;
      if (task.claimedBy !== req.user!.uid) throw new Error('CAMPAIGN_TASK_NOT_OWNED');
      if (task.status !== 'claimed') throw new Error('CAMPAIGN_PROOF_NOT_ALLOWED');
      transaction.update(taskRef, {
        status: 'submitted',
        proofUrl: parsed.toString(),
        proofNote,
        submittedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    });
    return res.json({ success: true, status: 'submitted' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CAMPAIGN_PROOF_FAILED';
    const status = message === 'CAMPAIGN_TASK_NOT_FOUND' ? 404 :
      message === 'CAMPAIGN_TASK_NOT_OWNED' ? 403 :
      message === 'CAMPAIGN_PROOF_NOT_ALLOWED' ? 409 : 500;
    return res.status(status).json({ error: message });
  }
});

promoterRouter.get('/earnings', requireAuth, async (req, res, next) => {
  try {
    const promoterSnap = await promoters.doc(req.user!.uid).get();
    if (!promoterSnap.exists || promoterSnap.data()?.status !== 'approved') {
      return res.status(403).json({ error: 'APPROVED_PROMOTER_REQUIRED' });
    }
    const snap = await earnings.where('promoterUid', '==', req.user!.uid).limit(100).get();
    const items = snap.docs.map(doc => ({ id: doc.id, ...doc.data() }));
    return res.json({
      success: true,
      totalEarnedNaira: Number(promoterSnap.data()?.totalEarnedNaira || 0),
      earnings: items
    });
  } catch (error) { next(error); }
});

promoterRouter.get('/admin/tasks', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await tasks.orderBy('createdAt', 'desc').limit(200).get();
    return res.json({ success: true, tasks: snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) });
  } catch (error) { next(error); }
});

promoterRouter.patch('/admin/tasks/:id/review', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const decision = clean(req.body?.decision, 20);
    const note = clean(req.body?.note, 500);
    if (!['approved', 'rejected'].includes(decision)) {
      return res.status(400).json({ error: 'INVALID_CAMPAIGN_REVIEW' });
    }
    const taskRef = tasks.doc(clean(req.params.id, 128));
    await db.runTransaction(async transaction => {
      const taskSnap = await transaction.get(taskRef);
      if (!taskSnap.exists) throw new Error('CAMPAIGN_TASK_NOT_FOUND');
      const task = taskSnap.data()!;
      if (task.status !== 'submitted') throw new Error('CAMPAIGN_NOT_AWAITING_REVIEW');

      if (decision === 'approved') {
        const promoterRef = promoters.doc(String(task.claimedBy));
        const earningRef = earnings.doc(taskRef.id);
        const promoterSnap = await transaction.get(promoterRef);
        if (!promoterSnap.exists || promoterSnap.data()?.status !== 'approved') {
          throw new Error('PROMOTER_NOT_APPROVED');
        }
        const reward = Number(task.rewardNaira);
        if (!Number.isFinite(reward) || reward < 0) throw new Error('INVALID_CAMPAIGN_REWARD');
        transaction.set(earningRef, {
          taskId: taskRef.id,
          orderId: task.orderId,
          promoterUid: task.claimedBy,
          amountNaira: reward,
          status: 'earned_not_paid',
          approvedBy: req.user!.uid,
          createdAt: FieldValue.serverTimestamp()
        });
        transaction.update(promoterRef, {
          totalEarnedNaira: FieldValue.increment(reward),
          updatedAt: FieldValue.serverTimestamp()
        });
      }

      transaction.update(taskRef, {
        status: decision,
        reviewNote: note,
        reviewedBy: req.user!.uid,
        reviewedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      if (decision === 'approved' && task.orderId) {
        transaction.update(db.collection('boost_orders').doc(String(task.orderId)), {
          status: 'completed',
          deliveryStatus: 'campaign_completed',
          campaignCompletedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      }
    });
    return res.json({ success: true, status: decision });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'CAMPAIGN_REVIEW_FAILED';
    const status = message === 'CAMPAIGN_TASK_NOT_FOUND' ? 404 :
      message === 'CAMPAIGN_NOT_AWAITING_REVIEW' ? 409 :
      message === 'PROMOTER_NOT_APPROVED' ? 403 : 500;
    return res.status(status).json({ error: message });
  }
});
