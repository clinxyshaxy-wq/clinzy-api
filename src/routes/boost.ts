import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const boostRouter = Router();
const services = db.collection('boost_services');
const orders = db.collection('boost_orders');
const clean = (value: unknown, max = 160) => String(value ?? '').trim().slice(0, max);
const platforms = new Set(['Instagram','TikTok','Facebook','YouTube','Telegram','X','Snapchat','LinkedIn','Reddit','Other']);
const engagementGoals = new Set(['Likes','Comments','Followers','Views']);
const campaignWorkTypes = new Set(['content_creation','creator_promotion','campaign_feedback','permitted_sharing']);
const serviceTypes = new Set([...engagementGoals, ...campaignWorkTypes]);
const validPrice = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0;
const asService = (doc: any) => ({ id: doc.id, ...doc.data() });

boostRouter.get('/catalog', requireAuth, async (_req, res, next) => {
  try {
    const snap = await services.where('isActive', '==', true).limit(200).get();
    const items = snap.docs.map(doc => {
      const data = doc.data();
      const packages = Array.isArray(data.packages) ? data.packages.filter((p: any) => p && p.isActive === true) : [];
      return { id: doc.id, platform: data.platform, serviceType: data.serviceType, title: data.title, description: data.description, packages, orderingEnabled: false };
    });
    return res.json({ success: true, services: items, orderingEnabled: false });
  } catch (error) { next(error); }
});

boostRouter.get('/payment-details', requireAuth, async (_req, res) => {
  const bankName = clean(process.env.BOOST_BANK_NAME, 80);
  const accountName = clean(process.env.BOOST_BANK_ACCOUNT_NAME, 120);
  const accountNumber = clean(process.env.BOOST_BANK_ACCOUNT_NUMBER, 20);
  const configured = !!(bankName && accountName && /^\d{10}$/.test(accountNumber));
  return res.json({
    success: true,
    configured,
    bankName: configured ? bankName : '',
    accountName: configured ? accountName : '',
    accountNumber: configured ? accountNumber : '',
    paymentMethod: 'manual_bank_transfer'
  });
});

boostRouter.get('/admin/services', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await services.orderBy('updatedAt', 'desc').limit(200).get();
    return res.json({ success: true, services: snap.docs.map(asService) });
  } catch (error) { next(error); }
});

boostRouter.post('/admin/services', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const platform = clean(req.body?.platform, 40);
    const serviceType = clean(req.body?.serviceType, 30);
    const title = clean(req.body?.title, 100);
    const description = clean(req.body?.description, 500);
    if (!platforms.has(platform) || !serviceTypes.has(serviceType) || !title || !description) {
      return res.status(400).json({ error: 'INVALID_BOOST_SERVICE' });
    }
    const ref = services.doc();
    const now = FieldValue.serverTimestamp();
    await ref.set({
      platform, serviceType, title, description,
      packages: [],
      isActive: false,
      orderingEnabled: false,
      createdAt: now, updatedAt: now, createdBy: req.user!.uid
    });
    return res.status(201).json({ success: true, id: ref.id, message: 'Service created inactive. Add a package and enable it when ready.' });
  } catch (error) { next(error); }
});

boostRouter.patch('/admin/services/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const ref = services.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'BOOST_SERVICE_NOT_FOUND' });
    const patch: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (typeof req.body?.isActive === 'boolean') patch.isActive = req.body.isActive;
    if (req.body?.title !== undefined) {
      const title = clean(req.body.title, 100);
      if (!title) return res.status(400).json({ error: 'INVALID_TITLE' });
      patch.title = title;
    }
    if (req.body?.description !== undefined) patch.description = clean(req.body.description, 500);
    // Paid checkout is deliberately not configurable until a verified delivery method exists.
    patch.orderingEnabled = false;
    await ref.update(patch);
    return res.json({ success: true, orderingEnabled: false });
  } catch (error) { next(error); }
});

boostRouter.post('/admin/services/:id/packages', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const ref = services.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'BOOST_SERVICE_NOT_FOUND' });
    const name = clean(req.body?.name, 100);
    const quantity = Number(req.body?.quantity);
    const priceNaira = Number(req.body?.priceNaira);
    const promoterRewardNaira = Number(req.body?.promoterRewardNaira);
    if (!name || !Number.isInteger(quantity) || quantity < 1 || quantity > 100000000 ||
        !validPrice(priceNaira) || !validPrice(promoterRewardNaira) ||
        promoterRewardNaira >= priceNaira) {
      return res.status(400).json({ error: 'INVALID_BOOST_PACKAGE', message: 'Enter a valid customer price and a promoter reward lower than that price.' });
    }
    const packageItem = {
      id: db.collection('_boost_package_ids').doc().id,
      name, quantity, priceNaira: Math.round(priceNaira * 100) / 100,
      promoterRewardNaira: Math.round(promoterRewardNaira * 100) / 100,
      isActive: false,
      orderingEnabled: false,
      createdAt: new Date().toISOString()
    };
    await ref.update({
      packages: FieldValue.arrayUnion(packageItem),
      updatedAt: FieldValue.serverTimestamp(),
      orderingEnabled: false
    });
    return res.status(201).json({ success: true, package: packageItem, message: 'Package created inactive.' });
  } catch (error) { next(error); }
});

boostRouter.patch('/admin/services/:id/packages/:packageId', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const ref = services.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'BOOST_SERVICE_NOT_FOUND' });
    const current = snap.data()!;
    const packages = Array.isArray(current.packages) ? current.packages : [];
    const index = packages.findIndex((p: any) => p?.id === req.params.packageId);
    if (index < 0) return res.status(404).json({ error: 'BOOST_PACKAGE_NOT_FOUND' });
    if (typeof req.body?.isActive !== 'boolean') return res.status(400).json({ error: 'INVALID_PACKAGE_STATUS' });
    packages[index] = { ...packages[index], isActive: req.body.isActive, orderingEnabled: false };
    await ref.update({ packages, updatedAt: FieldValue.serverTimestamp(), orderingEnabled: false });
    return res.json({ success: true });
  } catch (error) { next(error); }
});

boostRouter.post('/orders/request', requireAuth, async (req, res, next) => {
  try {
    const serviceId = clean(req.body?.serviceId, 128);
    const packageId = clean(req.body?.packageId, 128);
    const link = clean(req.body?.link, 2048);
    if (!serviceId || !packageId || !link) {
      return res.status(400).json({ error: 'BOOST_REQUEST_FIELDS_REQUIRED' });
    }

    let target: URL;
    try { target = new URL(link); } catch {
      return res.status(400).json({ error: 'INVALID_BOOST_LINK' });
    }
    if (target.protocol !== 'https:' || !target.hostname || target.username || target.password) {
      return res.status(400).json({ error: 'INVALID_BOOST_LINK' });
    }

    const serviceRef = services.doc(serviceId);
    const serviceSnap = await serviceRef.get();
    if (!serviceSnap.exists) return res.status(404).json({ error: 'BOOST_SERVICE_NOT_FOUND' });
    const service = serviceSnap.data()!;
    if (service.isActive !== true) return res.status(409).json({ error: 'BOOST_SERVICE_UNAVAILABLE' });

    const packages = Array.isArray(service.packages) ? service.packages : [];
    const packageItem = packages.find((item: any) => item?.id === packageId && item?.isActive === true);
    if (!packageItem) return res.status(404).json({ error: 'BOOST_PACKAGE_UNAVAILABLE' });

    const allowedDomains: Record<string, string[]> = {
      Instagram: ['instagram.com'],
      TikTok: ['tiktok.com'],
      Facebook: ['facebook.com', 'fb.watch'],
      YouTube: ['youtube.com', 'youtu.be'],
      Telegram: ['t.me', 'telegram.me'],
      X: ['x.com', 'twitter.com'],
      Snapchat: ['snapchat.com'],
      LinkedIn: ['linkedin.com'],
      Reddit: ['reddit.com']
    };
    const host = target.hostname.toLowerCase().replace(/^www\./, '');
    const domains = allowedDomains[String(service.platform)] || [];
    if (!domains.some(domain => host === domain || host.endsWith('.' + domain))) {
      return res.status(400).json({ error: 'BOOST_LINK_PLATFORM_MISMATCH' });
    }

    const priceNaira = Number(packageItem.priceNaira);
    const quantity = Number(packageItem.quantity);
    if (!Number.isFinite(priceNaira) || priceNaira <= 0 || !Number.isInteger(quantity) || quantity < 1) {
      return res.status(409).json({ error: 'BOOST_PACKAGE_INVALID' });
    }

    const now = FieldValue.serverTimestamp();
    const orderRef = await orders.add({
      userId: req.user!.uid,
      serviceId,
      packageId,
      platform: String(service.platform),
      serviceType: String(service.serviceType),
      serviceTitle: clean(service.title, 100),
      packageName: clean(packageItem.name, 100),
      quantity,
      priceNaira,
      link: target.toString(),
      status: 'awaiting_delivery_setup',
      requestedGoal: engagementGoals.has(String(service.serviceType)) ? String(service.serviceType) : null,
      deliveryMethod: engagementGoals.has(String(service.serviceType)) ? 'authentic_creator_promotion' : 'creator_campaign',
      metricsGuaranteed: false,
      paymentStatus: 'not_charged',
      deliveryStatus: 'not_connected',
      orderType: 'unpaid_request',
      createdAt: now,
      updatedAt: now
    });

    return res.status(201).json({
      success: true,
      requestId: orderRef.id,
      status: 'awaiting_delivery_setup',
      paymentStatus: 'not_charged',
      message: 'Your Boost request was saved. No payment was taken and delivery has not started.'
    });
  } catch (error) { next(error); }
});

boostRouter.post('/orders/:id/payment-reference', requireAuth, async (req, res, next) => {
  try {
    const orderId = clean(req.params.id, 128);
    const paymentReference = clean(req.body?.paymentReference, 120);
    if (paymentReference.length < 4) {
      return res.status(400).json({ error: 'INVALID_PAYMENT_REFERENCE', message: 'Enter a valid bank transfer reference.' });
    }
    const ref = orders.doc(orderId);
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'BOOST_ORDER_NOT_FOUND' });
    const order = snap.data()!;
    if (order.userId !== req.user!.uid) return res.status(403).json({ error: 'BOOST_ORDER_FORBIDDEN' });
    if (order.paymentStatus === 'paid') return res.status(409).json({ error: 'BOOST_PAYMENT_ALREADY_CONFIRMED' });
    if (order.status === 'rejected') return res.status(409).json({ error: 'BOOST_ORDER_NOT_PAYABLE' });
    await ref.update({
      customerPaymentReference: paymentReference,
      paymentReferenceStatus: 'submitted',
      paymentReferenceSubmittedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.json({ success: true, paymentReferenceStatus: 'submitted', message: 'Transfer reference submitted. Your payment is still pending admin verification.' });
  } catch (error) { next(error); }
});

/* ADMIN PAYMENT CONFIRMATION
   This does not collect money. An admin must independently verify the customer's bank transfer
   outside CLINZY, then submit the exact amount and transfer reference. Only then is a promoter
   task created and released. */
boostRouter.post('/admin/orders/:id/confirm-payment', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const orderId = clean(req.params.id, 128);
    const paymentReference = clean(req.body?.paymentReference, 120);
    const verifiedAmountNaira = Number(req.body?.verifiedAmountNaira);
    if (!paymentReference || !validPrice(verifiedAmountNaira)) {
      return res.status(400).json({ error: 'PAYMENT_VERIFICATION_DETAILS_REQUIRED' });
    }

    const orderRef = orders.doc(orderId);
    const taskRef = db.collection('boost_campaign_tasks').doc();
    const result = await db.runTransaction(async transaction => {
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists) throw new Error('BOOST_ORDER_NOT_FOUND');
      const order = orderSnap.data()!;
      if (order.paymentStatus === 'paid' && order.campaignTaskId) {
        return { taskId: String(order.campaignTaskId), alreadyConfirmed: true };
      }
      if (order.paymentStatus === 'paid') throw new Error('BOOST_PAYMENT_ALREADY_CONFIRMED');
      if (Math.round(verifiedAmountNaira * 100) !== Math.round(Number(order.priceNaira) * 100)) {
        throw new Error('BOOST_PAYMENT_AMOUNT_MISMATCH');
      }

      const serviceRef = services.doc(String(order.serviceId || ''));
      const serviceSnap = await transaction.get(serviceRef);
      if (!serviceSnap.exists) throw new Error('BOOST_SERVICE_NOT_FOUND');
      const service = serviceSnap.data()!;
      const packageItem = (Array.isArray(service.packages) ? service.packages : [])
        .find((item: any) => item?.id === order.packageId);
      const rewardNaira = Number(packageItem?.promoterRewardNaira);
      if (service.isActive !== true || !packageItem || packageItem.isActive !== true || !validPrice(rewardNaira) ||
          rewardNaira >= Number(order.priceNaira) || !serviceTypes.has(String(order.serviceType))) {
        throw new Error('BOOST_CAMPAIGN_NOT_READY');
      }

      const duplicateQuery = db.collection('boost_campaign_tasks').where('orderId', '==', orderId).limit(1);
      const duplicateSnap = await transaction.get(duplicateQuery);
      if (!duplicateSnap.empty) throw new Error('CAMPAIGN_TASK_ALREADY_EXISTS');

      const requestedGoal = String(order.serviceType);
      const isEngagementGoal = engagementGoals.has(requestedGoal);
      const workType = isEngagementGoal ? 'creator_promotion' : requestedGoal;
      const workInstructions: Record<string, string> = {
        content_creation: 'Create original content featuring the customer-approved content or brand. Publish it on the selected platform and submit the exact published post URL as proof. Do not use bots, fake engagement, misleading claims, or guaranteed metrics.',
        creator_promotion: 'Genuinely promote the customer-approved content on the selected platform using your own authentic account and commentary. Follow platform rules and submit the exact public post or promotion URL as proof. No bots, fake engagement, spam, or guaranteed metrics.',
        campaign_feedback: 'Review the customer-provided content and submit useful, specific feedback. Do not claim to have published or promoted anything unless you actually did so. Include your feedback in the proof note.',
        permitted_sharing: 'Share the customer-approved content only where permitted by the platform and appropriate for your audience. Submit the exact public share or post URL as proof. No spam, automation, fake engagement, or misleading claims.'
      };
      const taskTitle = clean(order.serviceTitle, 100) || 'Creator campaign';
      const taskInstruction = isEngagementGoal
        ? 'Promote the customer-approved public content or profile through genuine, relevant creator activity on your own authentic account. Use original commentary and audience-appropriate sharing. Submit the exact public post or promotion URL as proof. This campaign seeks '+requestedGoal.toLowerCase()+' growth, but no number of likes, comments, followers or views is guaranteed. Do not use bots, purchased engagement, engagement groups, spam, automation, or misleading claims.'
        : workInstructions[workType];
      transaction.set(taskRef, {
        orderId,
        customerId: clean(order.userId, 128),
        platform: clean(order.platform, 30),
        serviceType: workType,
        workType,
        title: taskTitle,
        instructions: taskInstruction,
        requestedGoal: isEngagementGoal ? requestedGoal : null,
        deliveryMethod: 'authentic_creator_promotion',
        metricsGuaranteed: false,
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
      transaction.update(orderRef, {
        paymentStatus: 'paid',
        paymentMethod: 'manually_verified_bank_transfer',
        paymentReference,
        paymentVerifiedAmountNaira: Math.round(verifiedAmountNaira * 100) / 100,
        paymentVerifiedBy: req.user!.uid,
        paymentVerifiedAt: FieldValue.serverTimestamp(),
        orderType: 'paid_campaign',
        status: 'approved',
        deliveryStatus: 'campaign_open',
        campaignTaskId: taskRef.id,
        updatedAt: FieldValue.serverTimestamp()
      });
      return { taskId: taskRef.id, alreadyConfirmed: false };
    });

    return res.json({
      success: true,
      paymentStatus: 'paid',
      campaignStatus: 'open',
      taskId: result.taskId,
      alreadyConfirmed: result.alreadyConfirmed,
      message: result.alreadyConfirmed
        ? 'Payment was already confirmed and its campaign task is open.'
        : 'Payment recorded as manually verified and the campaign task is now open to approved promoters.'
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'BOOST_PAYMENT_CONFIRMATION_FAILED';
    const status = message === 'BOOST_ORDER_NOT_FOUND' || message === 'BOOST_SERVICE_NOT_FOUND' ? 404
      : message === 'BOOST_PAYMENT_AMOUNT_MISMATCH' || message === 'BOOST_CAMPAIGN_NOT_READY' ||
        message === 'CAMPAIGN_TASK_ALREADY_EXISTS' || message === 'BOOST_PAYMENT_ALREADY_CONFIRMED' ? 409 : 500;
    return res.status(status).json({ error: message });
  }
});

boostRouter.get('/orders/mine', requireAuth, async (req, res, next) => {
  try {
    const snap = await orders.where('userId', '==', req.user!.uid).limit(100).get();
    const items = snap.docs.map(asService).sort((a: any, b: any) => {
      const time = (value: any) => value?.toMillis ? value.toMillis() : (value instanceof Date ? value.getTime() : 0);
      return time(b.createdAt) - time(a.createdAt);
    });
    return res.json({ success: true, orders: items });
  } catch (error) { next(error); }
});

boostRouter.get('/admin/orders', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await orders.orderBy('createdAt', 'desc').limit(200).get();
    return res.json({ success: true, orders: snap.docs.map(asService) });
  } catch (error) { next(error); }
});

boostRouter.patch('/admin/orders/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = clean(req.body?.status, 30);
    if (!new Set(['pending','approved','processing','completed','rejected']).has(status)) {
      return res.status(400).json({ error: 'INVALID_ORDER_STATUS' });
    }
    const ref = orders.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'BOOST_ORDER_NOT_FOUND' });
    const deliveryStatus = status === 'completed' ? 'completed'
      : status === 'processing' ? 'processing'
      : status === 'rejected' ? 'rejected'
      : status === 'approved' ? 'approved' : 'not_connected';
    await ref.update({
      status,
      deliveryStatus,
      updatedAt: FieldValue.serverTimestamp(),
      adminUpdatedBy: req.user!.uid
    });
    return res.json({ success: true, status, paymentStatus: snap.data()?.paymentStatus || 'not_charged' });
  } catch (error) { next(error); }
});
