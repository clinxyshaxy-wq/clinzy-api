import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const sellerMarketplaceRouter = Router();

const applications = db.collection('sellerApplications');
const sellers = db.collection('sellerProfiles');
const listings = db.collection('sellerListings');

// CLINZY's agreed marketplace commission: 20% of each completed sale.
const SELLER_COMMISSION_BPS = 2000;

const clean = (value: unknown, max = 180) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

const allowedAssetTypes = new Set([
  'authorized_business_page',
  'brand_channel',
  'website_or_domain',
  'other_permitted_asset'
]);

// A signed-in CLINZY customer may apply to become a seller.
sellerMarketplaceRouter.post('/apply', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const businessName = clean(req.body?.businessName, 100);
    const contactPhone = clean(req.body?.contactPhone, 30);
    const assetTypes = Array.isArray(req.body?.assetTypes)
      ? req.body.assetTypes.filter((item: unknown) => typeof item === 'string' && allowedAssetTypes.has(item)).slice(0, 4)
      : [];
    const supplyDescription = clean(req.body?.supplyDescription, 1200);
    const authorizationStatement = clean(req.body?.authorizationStatement, 1200);

    if (!businessName || !contactPhone || !assetTypes.length || supplyDescription.length < 30 || authorizationStatement.length < 30) {
      return res.status(400).json({ error: 'INCOMPLETE_SELLER_APPLICATION', message: 'Complete all seller application fields with sufficient detail.' });
    }

    const existing = await applications.where('userId', '==', uid).limit(1).get();
    if (!existing.empty && ['pending', 'approved'].includes(String(existing.docs[0].data().status))) {
      return res.status(409).json({ error: 'SELLER_APPLICATION_EXISTS', status: existing.docs[0].data().status });
    }

    const ref = await applications.add({
      userId: uid,
      email: req.user!.email ?? null,
      businessName,
      contactPhone,
      assetTypes,
      supplyDescription,
      authorizationStatement,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });

    return res.status(201).json({ success: true, applicationId: ref.id, status: 'pending' });
  } catch (error) { return next(error); }
});

// Seller sees their application/profile and their own submitted listings.
sellerMarketplaceRouter.get('/me', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const [applicationSnap, sellerSnap, listingSnap] = await Promise.all([
      applications.where('userId', '==', uid).limit(20).get(),
      sellers.doc(uid).get(),
      listings.where('sellerId', '==', uid).limit(100).get()
    ]);
    return res.json({
      success: true,
      application: applicationSnap.empty ? null : (() => { const doc = applicationSnap.docs.sort((a, b) => Number(b.data().createdAt?.toMillis?.() ?? 0) - Number(a.data().createdAt?.toMillis?.() ?? 0))[0]; return { id: doc.id, ...doc.data() }; })(),
      seller: sellerSnap.exists ? sellerSnap.data() : null,
      listings: listingSnap.docs.map(doc => ({ id: doc.id, ...doc.data() }))
    });
  } catch (error) { return next(error); }
});

// Only approved sellers may submit listings. Every listing still requires admin review.
sellerMarketplaceRouter.post('/listings', requireAuth, async (req, res, next) => {
  try {
    const uid = req.user!.uid;
    const sellerSnap = await sellers.doc(uid).get();
    if (!sellerSnap.exists || sellerSnap.data()?.status !== 'approved') {
      return res.status(403).json({ error: 'SELLER_NOT_APPROVED', message: 'Your seller application must be approved before submitting listings.' });
    }

    const platform = clean(req.body?.platform, 50);
    const title = clean(req.body?.title, 120);
    const description = clean(req.body?.description, 1000);
    const assetType = clean(req.body?.assetType, 50);
    const quantity = Number(req.body?.quantity);
    const priceNaira = Number(req.body?.priceNaira);
    const transferMethod = clean(req.body?.transferMethod, 500);
    const authorizedTransfer = req.body?.authorizedTransfer === true;

    if (!platform || !title || description.length < 20 || !allowedAssetTypes.has(assetType) ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 10000 ||
        !Number.isFinite(priceNaira) || priceNaira <= 0 || priceNaira > 100000000 ||
        transferMethod.length < 20 || !authorizedTransfer) {
      return res.status(400).json({ error: 'INVALID_SELLER_LISTING', message: 'Provide complete listing details and confirm the asset can legally and contractually be transferred.' });
    }

    const ref = await listings.add({
      sellerId: uid,
      sellerEmail: req.user!.email ?? null,
      platform,
      title,
      description,
      assetType,
      quantity,
      priceNaira,
      transferMethod,
      authorizedTransfer: true,
      commissionBps: SELLER_COMMISSION_BPS,
      status: 'pending_review',
      checkoutEnabled: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.status(201).json({ success: true, listingId: ref.id, status: 'pending_review' });
  } catch (error) { return next(error); }
});

// Customer catalogue exposes only approved listings; purchase is deliberately disabled until
// a compliant wallet escrow, seller settlement and dispute flow is implemented.
sellerMarketplaceRouter.get('/catalog', async (_req, res, next) => {
  try {
    const snap = await listings.where('status', '==', 'approved').limit(200).get();
    return res.json({ success: true, checkoutEnabled: false, listings: snap.docs.filter(doc => doc.data().checkoutEnabled === true).slice(0, 100).map(doc => {
      const data = doc.data();
      return { id: doc.id, platform: data.platform, title: data.title, description: data.description, assetType: data.assetType, quantity: data.quantity, priceNaira: data.priceNaira };
    }) });
  } catch (error) { return next(error); }
});

// Admin review queue and decisions.
sellerMarketplaceRouter.get('/admin/applications', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await applications.orderBy('createdAt', 'desc').limit(200).get();
    return res.json({ success: true, applications: snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) });
  } catch (error) { return next(error); }
});

sellerMarketplaceRouter.patch('/admin/applications/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = clean(req.body?.status, 20);
    if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'INVALID_APPLICATION_STATUS' });
    const ref = applications.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'APPLICATION_NOT_FOUND' });
    const data = snap.data()!;
    await db.runTransaction(async transaction => {
      transaction.update(ref, { status, reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp(), reviewedBy: req.user!.uid });
      const sellerRef = sellers.doc(String(data.userId));
      if (status === 'approved') transaction.set(sellerRef, {
        userId: data.userId,
        businessName: data.businessName,
        status: 'approved',
        commissionBps: SELLER_COMMISSION_BPS,
        approvedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      else transaction.set(sellerRef, { userId: data.userId, status: 'rejected', updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    });
    return res.json({ success: true, status });
  } catch (error) { return next(error); }
});

sellerMarketplaceRouter.get('/admin/listings', requireAuth, requireAdmin, async (_req, res, next) => {
  try {
    const snap = await listings.orderBy('updatedAt', 'desc').limit(300).get();
    return res.json({ success: true, listings: snap.docs.map(doc => ({ id: doc.id, ...doc.data() })) });
  } catch (error) { return next(error); }
});

sellerMarketplaceRouter.patch('/admin/listings/:id', requireAuth, requireAdmin, async (req, res, next) => {
  try {
    const status = clean(req.body?.status, 20);
    if (!['approved', 'rejected', 'paused'].includes(status)) return res.status(400).json({ error: 'INVALID_LISTING_STATUS' });
    const ref = listings.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'SELLER_LISTING_NOT_FOUND' });
    await ref.update({
      status,
      checkoutEnabled: false,
      reviewedAt: FieldValue.serverTimestamp(),
      reviewedBy: req.user!.uid,
      updatedAt: FieldValue.serverTimestamp()
    });
    return res.json({ success: true, status, checkoutEnabled: false });
  } catch (error) { return next(error); }
});
