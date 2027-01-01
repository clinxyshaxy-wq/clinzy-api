import { Router } from 'express';
import { timingSafeEqual } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';
import { getSocioWallet } from '../providers/sociosms';

export const supplierManagementRouter = Router();
const suppliers = ['nitro', 'sociosms', 'youngpg'] as const;
type SupplierId = typeof suppliers[number];
const labels: Record<SupplierId, string> = { nitro: 'Nitro', sociosms: 'SocioSMS', youngpg: 'YoungPG Media' };
const settingsRef = db.collection('supplier_management').doc('settings');
const snapshots = db.collection('supplier_balance_snapshots');
const events = db.collection('supplier_funding_events');
const alerts = db.collection('supplier_alerts');

function tokenMatches(supplied: string | undefined, expected: string): boolean {
  if (!supplied) return false;
  const a = Buffer.from(supplied, 'utf8'), b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}
function unwrap(value: any): any {
  let current = value;
  for (let i = 0; i < 5; i++) {
    if (!current || typeof current !== 'object') break;
    if (current.data && typeof current.data === 'object') current = current.data;
    else if (current.wallet && typeof current.wallet === 'object') current = current.wallet;
    else if (current.result && typeof current.result === 'object') current = current.result;
    else break;
  }
  return current;
}
function extractNaira(payload: any): number | null {
  const root = unwrap(payload);
  const candidates = [
    root?.balance_ngn, root?.balanceNgn, root?.balance_naira, root?.balanceNaira,
    root?.balance, root?.wallet_balance, root?.available_balance, root?.amount
  ];
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined || candidate === '') continue;
    const n = Number(candidate);
    if (Number.isFinite(n) && n >= 0) return Math.round(n * 100) / 100;
  }
  return null;
}
async function readSupplierBalance(id: SupplierId): Promise<{ balanceNaira: number | null; rawFields: string[] }> {
  let payload: any;
  if (id === 'sociosms') {
    payload = await getSocioWallet();
  } else if (id === 'youngpg') {
    const key = process.env.YOUNGPG_API_KEY?.trim();
    if (!key) throw new Error('YOUNGPG_API_KEY_MISSING');
    const response = await fetch('https://youngpgmedia.com.ng/api/v1/user/balance', {
      headers: { Accept: 'application/json', 'X-API-Key': key },
      signal: AbortSignal.timeout(15000)
    });
    payload = await response.json().catch(() => null);
    if (!response.ok || payload?.success === false) throw new Error('YOUNGPG_BALANCE_HTTP_' + response.status);
  } else {
    const key = process.env.NITRO_API_KEY?.trim();
    if (!key) throw new Error('NITRO_API_KEY_MISSING');
    const body = new URLSearchParams({ key, action: 'balance' });
    const response = await fetch('https://nitro.ng/api/v2', {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body, signal: AbortSignal.timeout(15000)
    });
    payload = await response.json().catch(() => null);
    if (!response.ok || !payload || payload.error) throw new Error('NITRO_BALANCE_HTTP_' + response.status);
  }
  const root = unwrap(payload);
  const balanceNaira = extractNaira(payload);
  const rawFields = root && typeof root === 'object' ? Object.keys(root).slice(0, 30) : [];
  if (balanceNaira === null) throw new Error(id.toUpperCase() + '_BALANCE_FIELD_UNRECOGNIZED');
  return { balanceNaira, rawFields };
}
async function thresholds() {
  const snap = await settingsRef.get();
  const data = snap.data() || {};
  return {
    warningNaira: Number.isFinite(Number(data.warningNaira)) ? Math.max(0, Number(data.warningNaira)) : 5000,
    criticalNaira: Number.isFinite(Number(data.criticalNaira)) ? Math.max(0, Number(data.criticalNaira)) : 2000
  };
}
function levelFor(balance: number, warning: number, critical: number) {
  return balance <= critical ? 'critical' : balance <= warning ? 'warning' : 'healthy';
}
export async function supplierOrderPause(id: SupplierId): Promise<boolean> {
  const snap = await snapshots.doc(id).get();
  if (!snap.exists) return false; // Unknown balance never blocks orders by itself.
  const data = snap.data() || {};
  // Once a critical balance has been confirmed, keep orders paused through
  // temporary balance API failures until a successful check clears it.
  if (data.level === 'critical' && data.ordersPaused === true) return true;
  const checked = data.checkedAt?.toDate ? data.checkedAt.toDate().getTime() : 0;
  if (!checked || Date.now() - checked > 15 * 60_000 || data.status !== 'ok') return false;
  return data.level === 'critical' || data.ordersPaused === true;
}
export async function runSupplierBalanceChecks() {
  const limits = await thresholds();
  const results = [];
  for (const id of suppliers) results.push(await checkOne(id, limits));
  return results;
}
async function checkOne(id: SupplierId, limits: { warningNaira: number; criticalNaira: number }) {
  const ref = snapshots.doc(id);
  try {
    const result = await readSupplierBalance(id);
    const level = levelFor(result.balanceNaira!, limits.warningNaira, limits.criticalNaira);
    const previous = await ref.get();
    const previousLevel = previous.data()?.level;
    const ordersPaused = level === 'critical';
    await ref.set({
      supplier: id, supplierName: labels[id], balanceNaira: result.balanceNaira,
      currency: 'NGN', status: 'ok', level, ordersPaused,
      checkedAt: FieldValue.serverTimestamp(), responseFields: result.rawFields,
      errorCode: FieldValue.delete()
    }, { merge: true });
    if (previousLevel !== level && level !== 'healthy') {
      await alerts.add({
        supplier: id, supplierName: labels[id], level,
        balanceNaira: result.balanceNaira, currency: 'NGN',
        message: level === 'critical'
          ? labels[id] + ' balance is critically low. New orders are paused.'
          : labels[id] + ' balance is low. Please top up before it runs out.',
        read: false, createdAt: FieldValue.serverTimestamp()
      });
    }
    if (previousLevel && previousLevel !== 'healthy' && level === 'healthy') {
      await alerts.add({
        supplier: id, supplierName: labels[id], level: 'recovered',
        balanceNaira: result.balanceNaira, currency: 'NGN',
        message: labels[id] + ' balance is back above the warning threshold.',
        read: false, createdAt: FieldValue.serverTimestamp()
      });
    }
    return { supplier: id, status: 'ok', balanceNaira: result.balanceNaira, level, ordersPaused };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'BALANCE_CHECK_FAILED';
    const prior = await ref.get();
    const priorData = prior.data() || {};
    await ref.set({
      supplier: id, supplierName: labels[id], status: 'error',
      errorCode: message.slice(0, 100), checkedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    if (priorData.status !== 'error' || priorData.errorCode !== message.slice(0, 100)) {
      await alerts.add({
        supplier: id, supplierName: labels[id], level: 'check_failed',
        message: labels[id] + ' balance could not be checked. Verify the supplier connection.',
        errorCode: message.slice(0, 100), read: false,
        createdAt: FieldValue.serverTimestamp()
      });
    }
    return { supplier: id, status: 'error', error: message.slice(0, 100) };
  }
}

supplierManagementRouter.get('/admin/suppliers/overview', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const [limits, balanceDocs, fundingDocs, alertDocs] = await Promise.all([
      thresholds(), snapshots.get(), events.orderBy('createdAt', 'desc').limit(50).get(),
      alerts.orderBy('createdAt', 'desc').limit(50).get()
    ]);
    const byId = new Map(balanceDocs.docs.map(doc => [doc.id, doc.data()]));
    return res.json({
      success: true, thresholds: limits,
      suppliers: suppliers.map(id => ({ id, name: labels[id], ...(byId.get(id) || { status: 'not_checked', level: 'unknown' }) })),
      fundingHistory: fundingDocs.docs.map(doc => ({ id: doc.id, ...doc.data() })),
      alerts: alertDocs.docs.map(doc => ({ id: doc.id, ...doc.data() }))
    });
  } catch (error) {
    console.error('SUPPLIER MANAGEMENT OVERVIEW ERROR:', error);
    return res.status(500).json({ success: false, error: 'SUPPLIER_OVERVIEW_FAILED' });
  }
});
supplierManagementRouter.put('/admin/suppliers/thresholds', requireAuth, requireAdmin, async (req, res) => {
  const warningNaira = Number(req.body?.warningNaira);
  const criticalNaira = Number(req.body?.criticalNaira);
  if (!Number.isFinite(warningNaira) || !Number.isFinite(criticalNaira) ||
      warningNaira < 0 || criticalNaira < 0 || criticalNaira >= warningNaira ||
      warningNaira > 1000000000) {
    return res.status(400).json({ success: false, error: 'INVALID_SUPPLIER_THRESHOLDS' });
  }
  await settingsRef.set({ warningNaira, criticalNaira, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return res.json({ success: true, thresholds: { warningNaira, criticalNaira } });
});
supplierManagementRouter.post('/admin/suppliers/funding', requireAuth, requireAdmin, async (req, res) => {
  const supplier = String(req.body?.supplier || '').toLowerCase() as SupplierId;
  const amountNaira = Number(req.body?.amountNaira);
  const reference = String(req.body?.reference || '').trim().slice(0, 120);
  const senderName = String(req.body?.senderName || '').trim().slice(0, 120);
  const note = String(req.body?.note || '').trim().slice(0, 500);
  const fundedAt = req.body?.fundedAt ? new Date(req.body.fundedAt) : new Date();
  if (!suppliers.includes(supplier) || !Number.isFinite(amountNaira) || amountNaira <= 0 ||
      amountNaira > 1000000000 || !Number.isFinite(fundedAt.getTime()) || (supplier === 'nitro' && senderName.length < 3)) {
    return res.status(400).json({ success: false, error: 'INVALID_FUNDING_RECORD' });
  }
  const doc = await events.add({
    supplier, supplierName: labels[supplier], amountNaira: Math.round(amountNaira * 100) / 100,
    currency: 'NGN', reference: reference || null, senderName: senderName || null, note: note || null,
    fundedAt, recordedAt: FieldValue.serverTimestamp(), recordedBy: req.user!.uid,
    status: supplier === 'nitro' ? 'awaiting_nitro_verification' : 'admin_recorded_not_supplier_verified'
  });
  return res.status(201).json({
    success: true, id: doc.id,
    message: supplier === 'nitro' ? 'Transfer details saved in CLINZY as awaiting Nitro verification. No direct Nitro deposit-confirmation API is connected.' : 'Funding history recorded. The live supplier balance will update only after the next successful balance check.'
  });
});
supplierManagementRouter.post('/admin/suppliers/check-now', requireAuth, requireAdmin, async (_req, res) => {
  const limits = await thresholds();
  const results = [];
  for (const id of suppliers) results.push(await checkOne(id, limits));
  return res.json({ success: true, checkedAt: new Date().toISOString(), results });
});
supplierManagementRouter.post('/admin/suppliers/alerts/:alertId/acknowledge', requireAuth, requireAdmin, async (req, res) => {
  const alertId = String(req.params.alertId || '').trim();
  if (!alertId || alertId.length > 150) return res.status(400).json({ success: false, error: 'INVALID_ALERT_ID' });
  const ref = alerts.doc(alertId);
  const snap = await ref.get();
  if (!snap.exists) return res.status(404).json({ success: false, error: 'SUPPLIER_ALERT_NOT_FOUND' });
  if (!snap.data()?.acknowledgedAt) {
    await ref.set({
      acknowledgedAt: FieldValue.serverTimestamp(),
      acknowledgedBy: req.user!.uid
    }, { merge: true });
  }
  return res.json({ success: true, acknowledged: true, alertId });
});
supplierManagementRouter.post('/cron/supplier-balances', async (req, res) => {
  const expected = String(process.env.SUPPLIER_BALANCE_CHECK_TOKEN || '');
  if (!expected) return res.status(503).json({ success: false, error: 'SUPPLIER_BALANCE_CHECK_NOT_CONFIGURED' });
  if (!tokenMatches(req.header('x-clinzy-supplier-token'), expected)) {
    return res.status(401).json({ success: false, error: 'INVALID_SUPPLIER_CHECK_TOKEN' });
  }
  const limits = await thresholds();
  const results = [];
  for (const id of suppliers) results.push(await checkOne(id, limits));
  return res.json({ success: true, checkedAt: new Date().toISOString(), results });
});
