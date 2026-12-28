import { Router } from 'express';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const accountListingsRouter = Router();
accountListingsRouter.use(requireAuth, requireAdmin);
const collection = db.collection('accountListings');
const clean = (v: unknown, max = 160) => String(v ?? '').trim().slice(0, max);
const validMoney = (v: unknown) => Number.isFinite(Number(v)) && Number(v) >= 0;

accountListingsRouter.get('/', async (_req, res, next) => {
  try {
    const snap = await collection.orderBy('updatedAt', 'desc').limit(200).get();
    return res.json({ success: true, listings: snap.docs.map(d => ({ id: d.id, ...d.data() })) });
  } catch (error) { next(error); }
});

accountListingsRouter.post('/', async (req, res, next) => {
  try {
    const platform = clean(req.body?.platform, 50);
    const title = clean(req.body?.title, 100);
    const description = clean(req.body?.description, 500);
    const stock = Number(req.body?.stock);
    const supplierCostNaira = Number(req.body?.supplierCostNaira);
    const sellingPriceNaira = Number(req.body?.sellingPriceNaira);
    if (!platform || !title || !description || !Number.isInteger(stock) || stock < 0 || !validMoney(supplierCostNaira) || !validMoney(sellingPriceNaira) || sellingPriceNaira <= 0 || req.body?.authorizedTransfer !== true) return res.status(400).json({ error: 'INVALID_LISTING_DETAILS' });
    if (sellingPriceNaira < supplierCostNaira) return res.status(400).json({ error: 'SELLING_PRICE_BELOW_COST' });
    const now = FieldValue.serverTimestamp();
    const ref = await collection.add({ platform, title, description, stock, supplierCostNaira, sellingPriceNaira, status: stock > 0 ? 'draft' : 'out_of_stock', authorizedTransfer: true, supplier: 'manual_inventory', checkoutEnabled: false, deliveryEnabled: false, createdAt: now, updatedAt: now, createdBy: req.user!.uid });
    return res.status(201).json({ success: true, id: ref.id });
  } catch (error) { next(error); }
});

accountListingsRouter.patch('/:id', async (req, res, next) => {
  try {
    const ref = collection.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'LISTING_NOT_FOUND' });
    const allowed = ['platform', 'title', 'description', 'stock', 'supplierCostNaira', 'sellingPriceNaira'];
    const patch: Record<string, unknown> = {};
    for (const key of allowed) if (req.body?.[key] !== undefined) patch[key] = req.body[key];
    if ('platform' in patch) patch.platform = clean(patch.platform, 50);
    if ('title' in patch) patch.title = clean(patch.title, 100);
    if ('description' in patch) patch.description = clean(patch.description, 500);
    if ('stock' in patch && (!Number.isInteger(Number(patch.stock)) || Number(patch.stock) < 0)) return res.status(400).json({ error: 'INVALID_STOCK' });
    for (const key of ['supplierCostNaira', 'sellingPriceNaira']) { if (key in patch && !validMoney(patch[key])) return res.status(400).json({ error: 'INVALID_PRICE' }); if (key in patch) patch[key] = Number(patch[key]); }
    const current = snap.data()!;
    const cost = Number(patch.supplierCostNaira ?? current.supplierCostNaira);
    const price = Number(patch.sellingPriceNaira ?? current.sellingPriceNaira);
    if (price <= 0 || price < cost) return res.status(400).json({ error: 'SELLING_PRICE_BELOW_COST' });
    if ('stock' in patch) patch.status = Number(patch.stock) > 0 ? 'draft' : 'out_of_stock';
    patch.updatedAt = FieldValue.serverTimestamp();
    await ref.update(patch);
    return res.json({ success: true });
  } catch (error) { next(error); }
});

accountListingsRouter.delete('/:id', async (req, res, next) => {
  try {
    const ref = collection.doc(clean(req.params.id, 128));
    const snap = await ref.get();
    if (!snap.exists) return res.status(404).json({ error: 'LISTING_NOT_FOUND' });
    await ref.update({ status: 'archived', checkoutEnabled: false, deliveryEnabled: false, updatedAt: FieldValue.serverTimestamp() });
    return res.json({ success: true });
  } catch (error) { next(error); }
});
