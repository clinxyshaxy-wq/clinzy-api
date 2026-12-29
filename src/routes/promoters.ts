import { Router } from 'express';
import { createCipheriv, createDecipheriv, createHash, randomUUID } from 'crypto';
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
    if (!orderId || !title || instructions.length < 10 || !allowedPlatforms.has(platform) ||
        !allowedWork.has(workType)) {
      return res.status(400).json({ error: 'INVALID_CAMPAIGN_TASK' });
    }

    const orderRef = db.collection('boost_orders').doc(orderId);
    const orderSnap = await orderRef.get();
    if (!orderSnap.exists) return res.status(404).json({ error: 'BOOST_ORDER_NOT_FOUND' });
    const order = orderSnap.data()!;
    // Never publish promoter work for an unpaid customer request. A verified payment flow must set paymentStatus='paid' first.
    if (order.paymentStatus !== 'paid') {
      return res.status(409).json({
        error: 'BOOST_PAYMENT_NOT_CONFIRMED',
        message: 'This request has not been paid. Keep the campaign closed until a verified customer payment is recorded.'
      });
    }
    if (order.platform !== platform) return res.status(400).json({ error: 'CAMPAIGN_PLATFORM_MISMATCH' });
    const serviceSnap = await db.collection('boost_services').doc(String(order.serviceId || '')).get();
    const service = serviceSnap.data() || {};
    const packageItem = (Array.isArray(service.packages) ? service.packages : [])
      .find((item: any) => item?.id === order.packageId);
    const rewardNaira = Number(packageItem?.promoterRewardNaira);
    if (service.serviceType !== workType || !validReward(rewardNaira) || rewardNaira <= 0 || rewardNaira >= Number(order.priceNaira)) {
      return res.status(409).json({ error: 'CAMPAIGN_REWARD_NOT_CONFIGURED', message: 'Set a valid promoter reward on the campaign package before creating its task.' });
    }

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


/* PROMOTER BANK DETAILS AND FLUTTERWAVE PAYOUTS
   Payouts are separate from customer wallets. Transfers stay disabled until
   FLUTTERWAVE_TRANSFERS_ENABLED=true is explicitly set in the hosting environment. */
function flutterwaveSecret() {
  return process.env.FLUTTERWAVE_SECRET_KEY;
}
function payoutEncryptionKey() {
  const configured = String(process.env.PROMOTER_PAYOUT_ENCRYPTION_KEY || '').trim();
  if (!/^[a-fA-F0-9]{64}$/.test(configured)) {
    throw new Error('PROMOTER_PAYOUT_ENCRYPTION_KEY_NOT_CONFIGURED');
  }
  return Buffer.from(configured, 'hex');
}
function encryptAccountNumber(value: string) {
  const iv = Buffer.from(randomUUID().replace(/-/g, '').slice(0, 24), 'hex');
  const cipher = createCipheriv('aes-256-gcm', payoutEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv.toString('base64'), cipher.getAuthTag().toString('base64'), encrypted.toString('base64')].join('.');
}
function decryptAccountNumber(value: string) {
  const [ivText, tagText, encryptedText] = String(value || '').split('.');
  if (!ivText || !tagText || !encryptedText) throw new Error('PAYOUT_ACCOUNT_UNAVAILABLE');
  const decipher = createDecipheriv('aes-256-gcm', payoutEncryptionKey(), Buffer.from(ivText, 'base64'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64')), decipher.final()]).toString('utf8');
}
async function flutterwaveCall(path: string, init: RequestInit = {}) {
  const secret = flutterwaveSecret();
  if (!secret) throw new Error('FLUTTERWAVE_NOT_CONFIGURED');
  const response = await fetch('https://api.flutterwave.com/v3' + path, {
    ...init,
    headers: {
      Authorization: 'Bearer ' + secret,
      'Content-Type': 'application/json',
      ...(init.headers || {})
    }
  });
  const body: any = await response.json().catch(() => ({}));
  if (!response.ok || body.status !== 'success') {
    const error = new Error(clean(body.message || body.error || 'FLUTTERWAVE_REQUEST_FAILED', 240));
    (error as any).providerStatus = response.status;
    throw error;
  }
  return body;
}

promoterRouter.get('/banks', requireAuth, async (_req, res) => {
  try {
    const body = await flutterwaveCall('/banks/NG');
    const banks = Array.isArray(body.data) ? body.data
      .filter((bank: any) => bank && /^\d{3,5}$/.test(String(bank.code || '')))
      .map((bank: any) => ({ code: String(bank.code), name: clean(bank.name, 100) })) : [];
    return res.json({ success: true, banks });
  } catch (error) {
    return res.status(503).json({ error: error instanceof Error ? error.message : 'BANK_LIST_UNAVAILABLE' });
  }
});

promoterRouter.get('/bank-account', requireAuth, async (req, res, next) => {
  try {
    const snap = await promoters.doc(req.user!.uid).get();
    const data = snap.data() || {};
    if (!snap.exists || data.status !== 'approved') {
      return res.status(403).json({ error: 'APPROVED_PROMOTER_REQUIRED' });
    }
    return res.json({
      success: true,
      bankAccount: data.payoutBankCode ? {
        bankCode: data.payoutBankCode,
        bankName: data.payoutBankName,
        accountName: data.payoutAccountName,
        maskedAccountNumber: data.payoutAccountMasked,
        updatedAt: data.payoutBankUpdatedAt || null
      } : null
    });
  } catch (error) { next(error); }
});

promoterRouter.post('/bank-account', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const promoterRef = promoters.doc(uid);
    const promoterSnap = await promoterRef.get();
    if (!promoterSnap.exists || promoterSnap.data()?.status !== 'approved') {
      return res.status(403).json({ error: 'APPROVED_PROMOTER_REQUIRED' });
    }
    const bankCode = clean(req.body?.bankCode, 8);
    const accountNumber = String(req.body?.accountNumber ?? '').trim();
    if (!/^\d{3,5}$/.test(bankCode) || !/^\d{10}$/.test(accountNumber)) {
      return res.status(400).json({ error: 'INVALID_BANK_ACCOUNT_DETAILS' });
    }
    const bankResponse = await flutterwaveCall('/banks/NG');
    const bank = (Array.isArray(bankResponse.data) ? bankResponse.data : [])
      .find((item: any) => String(item.code) === bankCode);
    if (!bank) return res.status(400).json({ error: 'BANK_NOT_SUPPORTED' });

    const resolved = await flutterwaveCall('/accounts/resolve', {
      method: 'POST',
      body: JSON.stringify({ account_number: accountNumber, account_bank: bankCode })
    });
    const accountName = clean(resolved.data?.account_name, 120);
    if (accountName.length < 2) return res.status(400).json({ error: 'ACCOUNT_NAME_NOT_VERIFIED' });

    await promoterRef.update({
      payoutBankCode: bankCode,
      payoutBankName: clean(bank.name, 100),
      payoutAccountName: accountName,
      payoutAccountMasked: '******' + accountNumber.slice(-4),
      payoutAccountEncrypted: encryptAccountNumber(accountNumber),
      payoutBankUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.json({
      success: true,
      bankAccount: {
        bankCode,
        bankName: clean(bank.name, 100),
        accountName,
        maskedAccountNumber: '******' + accountNumber.slice(-4)
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'BANK_ACCOUNT_SAVE_FAILED';
    const status = message === 'FLUTTERWAVE_NOT_CONFIGURED' ? 503 : 400;
    return res.status(status).json({ error: message });
  }
});

promoterRouter.get('/admin/earnings', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await earnings.orderBy('createdAt', 'desc').limit(200).get();
    const items = await Promise.all(snap.docs.map(async doc => {
      const earning = doc.data();
      const promoterSnap = await promoters.doc(String(earning.promoterUid || '')).get();
      const promoter = promoterSnap.data() || {};
      return {
        id: doc.id,
        amountNaira: Number(earning.amountNaira || 0),
        status: clean(earning.status, 40),
        payoutStatus: clean(earning.payoutStatus, 40),
        payoutReference: clean(earning.payoutReference, 100),
        transferId: clean(earning.flutterwaveTransferId, 80),
        providerStatus: clean(earning.payoutProviderStatus, 40),
        promoterUid: clean(earning.promoterUid, 128),
        promoterName: clean(promoter.name, 80),
        promoterEmail: clean(promoter.email, 160),
        createdAt: earning.createdAt || null
      };
    }));
    return res.json({ success: true, earnings: items });
  } catch (error) { next(error); }
});

promoterRouter.post('/admin/earnings/:id/pay', requireAuth, requireAdmin, async (req, res) => {
  if (process.env.FLUTTERWAVE_TRANSFERS_ENABLED !== 'true') {
    return res.status(503).json({ error: 'PROMOTER_TRANSFERS_DISABLED', message: 'Transfers are locked until Flutterwave transfer access is confirmed and enabled.' });
  }
  const earningRef = earnings.doc(clean(req.params.id, 128));
  let payout: any;
  try {
    await db.runTransaction(async transaction => {
      const earningSnap = await transaction.get(earningRef);
      if (!earningSnap.exists) throw new Error('PROMOTER_EARNING_NOT_FOUND');
      const earning = earningSnap.data()!;
      const allowedRetry = earning.status === 'transfer_failed' && earning.payoutProviderStatus === 'FAILED';
      if (earning.status !== 'earned_not_paid' && !allowedRetry) throw new Error('PROMOTER_EARNING_NOT_PAYABLE');
      const promoterRef = promoters.doc(String(earning.promoterUid));
      const promoterSnap = await transaction.get(promoterRef);
      if (!promoterSnap.exists || promoterSnap.data()?.status !== 'approved') throw new Error('PROMOTER_NOT_APPROVED');
      const promoter = promoterSnap.data()!;
      if (!promoter.payoutAccountEncrypted || !promoter.payoutBankCode || !promoter.payoutAccountName) {
        throw new Error('PROMOTER_BANK_ACCOUNT_MISSING');
      }
      const amount = Number(earning.amountNaira);
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1000000) throw new Error('INVALID_PROMOTER_EARNING_AMOUNT');
      const reference = 'CLZBOOST-' + earningRef.id + '-' + randomUUID().replace(/-/g, '').slice(0, 12);
      payout = {
        uid: String(earning.promoterUid),
        amount,
        bankCode: String(promoter.payoutBankCode),
        bankName: String(promoter.payoutBankName || ''),
        accountName: String(promoter.payoutAccountName),
        accountNumber: decryptAccountNumber(String(promoter.payoutAccountEncrypted)),
        reference
      };
      transaction.update(earningRef, {
        status: 'transfer_submitting',
        payoutStatus: 'submitting',
        payoutReference: reference,
        payoutStartedAt: FieldValue.serverTimestamp(),
        payoutStartedBy: req.user!.uid,
        updatedAt: FieldValue.serverTimestamp()
      });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'PROMOTER_PAYOUT_FAILED';
    const status = message === 'PROMOTER_EARNING_NOT_FOUND' ? 404 :
      message === 'PROMOTER_EARNING_NOT_PAYABLE' ? 409 :
      message === 'PROMOTER_NOT_APPROVED' || message === 'PROMOTER_BANK_ACCOUNT_MISSING' ? 400 : 400;
    return res.status(status).json({ error: message });
  }

  try {
    const body = await flutterwaveCall('/transfers', {
      method: 'POST',
      body: JSON.stringify({
        account_bank: payout.bankCode,
        account_number: payout.accountNumber,
        amount: payout.amount,
        currency: 'NGN',
        reference: payout.reference,
        beneficiary_name: payout.accountName,
        narration: 'CLINZY BOOST promoter earnings'
      })
    });
    const transfer = body.data || {};
    const providerStatus = clean(transfer.status, 40).toUpperCase();
    const paid = providerStatus === 'SUCCESSFUL';
    await earningRef.update({
      status: paid ? 'paid' : 'transfer_pending',
      payoutStatus: paid ? 'paid' : 'pending',
      flutterwaveTransferId: transfer.id != null ? String(transfer.id) : null,
      payoutProviderStatus: providerStatus || 'NEW',
      payoutFeeNaira: Number(transfer.fee || 0),
      paidAt: paid ? FieldValue.serverTimestamp() : null,
      payoutUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.json({ success: true, status: paid ? 'paid' : 'transfer_pending', reference: payout.reference, providerStatus: providerStatus || 'NEW' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'FLUTTERWAVE_TRANSFER_UNCERTAIN';
    await earningRef.update({
      status: 'transfer_unknown',
      payoutStatus: 'check_required',
      payoutError: clean(message, 240),
      payoutUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }).catch(() => undefined);
    return res.status(502).json({ error: 'TRANSFER_STATUS_UNCERTAIN', message: 'Flutterwave did not return a confirmed result. Do not submit another payout; check the transfer reference first.' });
  }
});

promoterRouter.post('/admin/earnings/:id/check', requireAuth, requireAdmin, async (req, res) => {
  const earningRef = earnings.doc(clean(req.params.id, 128));
  try {
    const snap = await earningRef.get();
    if (!snap.exists) return res.status(404).json({ error: 'PROMOTER_EARNING_NOT_FOUND' });
    const earning = snap.data()!;
    const reference = clean(earning.payoutReference, 100);
    if (!reference) return res.status(400).json({ error: 'PAYOUT_REFERENCE_NOT_FOUND' });
    let transfer: any = null;
    if (earning.flutterwaveTransferId && /^\d+$/.test(String(earning.flutterwaveTransferId))) {
      const body = await flutterwaveCall('/transfers/' + encodeURIComponent(String(earning.flutterwaveTransferId)));
      transfer = body.data || null;
    } else {
      const body = await flutterwaveCall('/transfers?reference=' + encodeURIComponent(reference));
      const list = Array.isArray(body.data) ? body.data : body.data ? [body.data] : [];
      transfer = list.find((item: any) => String(item.reference) === reference) || null;
    }
    if (!transfer) return res.status(202).json({ success: true, status: 'transfer_unknown', message: 'No matching transfer returned yet. Keep this earning on hold and do not pay it again.' });
    const providerStatus = clean(transfer.status, 40).toUpperCase();
    const paid = providerStatus === 'SUCCESSFUL';
    const failed = providerStatus === 'FAILED';
    await earningRef.update({
      status: paid ? 'paid' : failed ? 'transfer_failed' : 'transfer_pending',
      payoutStatus: paid ? 'paid' : failed ? 'failed' : 'pending',
      flutterwaveTransferId: transfer.id != null ? String(transfer.id) : earning.flutterwaveTransferId || null,
      payoutProviderStatus: providerStatus,
      paidAt: paid ? FieldValue.serverTimestamp() : earning.paidAt || null,
      payoutUpdatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.json({ success: true, status: paid ? 'paid' : failed ? 'transfer_failed' : 'transfer_pending', providerStatus });
  } catch (error) {
    return res.status(502).json({ error: error instanceof Error ? error.message : 'PAYOUT_STATUS_CHECK_FAILED' });
  }
});
