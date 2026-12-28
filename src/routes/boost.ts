import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const boostRouter = Router();
const services = db.collection('boost_services');
const orders = db.collection('boost_orders');
const clean = (value: unknown, max = 160) => String(value ?? '').trim().slice(0, max);
const platforms = new Set(['Instagram','TikTok','Facebook','YouTube','Telegram','X','Snapchat','LinkedIn','Reddit','Other']);
const serviceTypes = new Set(['Likes','Comments','Followers','Views']);
const validPrice = (value: unknown) => Number.isFinite(Number(value)) && Number(value) > 0;
const asService = (doc: FirebaseFirestore.QueryDocumentSnapshot | FirebaseFirestore.DocumentSnapshot) => ({ id: doc.id, ...doc.data() });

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
    if (!name || !Number.isInteger(quantity) || quantity < 1 || quantity > 100000000 || !validPrice(priceNaira)) {
      return res.status(400).json({ error: 'INVALID_BOOST_PACKAGE' });
    }
    const packageItem = {
      id: db.collection('_boost_package_ids').doc().id,
      name, quantity, priceNaira: Math.round(priceNaira * 100) / 100,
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

boostRouter.get('/admin/orders', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await orders.orderBy('createdAt', 'desc').limit(200).get();
    return res.json({ success: true, orders: snap.docs.map(asService) });
  } catch (error) { next(error); }
});

boostRouter.patch('/admin/orders/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = clean(req.body?.status, 30);
    if (!new Set(['pending_review','processing','delivered','cancelled','refunded']).has(status)) {
      return res.status(400).json({ error: 'INVALID_ORDER_STATUS' });
    }
    const ref = orders.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'BOOST_ORDER_NOT_FOUND' });
    await ref.update({ status, updatedAt: FieldValue.serverTimestamp(), adminUpdatedBy: req.user!.uid });
    return res.json({ success: true });
  } catch (error) { next(error); }
});
