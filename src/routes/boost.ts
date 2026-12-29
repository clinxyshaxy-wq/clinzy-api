import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const boostRouter = Router();
const services = db.collection('boost_services');
const orders = db.collection('boost_orders');
const clean = (value: unknown, max = 160) => String(value ?? '').trim().slice(0, max);
const platforms = new Set(['Instagram','TikTok','Facebook','YouTube','Telegram','X','Snapchat','LinkedIn','Reddit','Other']);
const serviceTypes = new Set(['content_creation','creator_promotion','campaign_feedback','permitted_sharing']);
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
