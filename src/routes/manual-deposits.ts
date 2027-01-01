import { Router } from 'express';
import { createHash, randomUUID } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAuth, requireAdmin } from '../middleware/auth';

export const manualDepositsRouter = Router();
const MIN_DEPOSIT_NAIRA = 100;
const MAX_DEPOSIT_NAIRA = 1000000;
const accountDetails = {
  bankName: 'Moniepoint MFB',
  accountName: 'Clinton Agbor Obia',
  accountNumber: '5004135625'
};

function safeDate(value: any) {
  return value?.toDate ? value.toDate().toISOString() : null;
}

// Public account details are read-only. No payment is credited by this endpoint.
manualDepositsRouter.get('/details', requireAuth, (_req, res) => {
  return res.json({ success: true, method: 'manual_bank_transfer', currency: 'NGN', ...accountDetails, minimumNaira: MIN_DEPOSIT_NAIRA, maximumNaira: MAX_DEPOSIT_NAIRA });
});

manualDepositsRouter.post('/submit', requireAuth, async (req, res) => {
  try {
    const amountNaira = Number(req.body?.amountNaira);
    const senderName = String(req.body?.senderName ?? '').trim().replace(/\\s+/g, ' ').slice(0, 100);
    const transferReference = String(req.body?.transferReference ?? '').trim().replace(/[^a-zA-Z0-9._/-]/g, '').slice(0, 100);
    if (!Number.isSafeInteger(amountNaira) || amountNaira < MIN_DEPOSIT_NAIRA || amountNaira > MAX_DEPOSIT_NAIRA) {
      return res.status(400).json({ error: 'INVALID_DEPOSIT_AMOUNT', minimumNaira: MIN_DEPOSIT_NAIRA, maximumNaira: MAX_DEPOSIT_NAIRA });
    }
    if (senderName.length < 3 || !transferReference || transferReference.length < 4) {
      return res.status(400).json({ error: 'SENDER_NAME_AND_TRANSFER_REFERENCE_REQUIRED' });
    }
    const referenceHash = createHash('sha256').update(transferReference.toLowerCase()).digest('hex');
    const claimRef = db.collection('manual_deposit_claims').doc(referenceHash);
    const paymentId = 'OPAY-' + Date.now() + '-' + randomUUID().slice(0, 8).toUpperCase();
    const paymentRef = db.collection('manual_deposits').doc(paymentId);
    await db.runTransaction(async transaction => {
      const claim = await transaction.get(claimRef);
      if (claim.exists) throw new Error('TRANSFER_REFERENCE_ALREADY_SUBMITTED');
      transaction.create(claimRef, { paymentId, userId: req.user!.uid, createdAt: FieldValue.serverTimestamp() });
      transaction.create(paymentRef, {
        userId: req.user!.uid,
        email: req.user!.email ?? null,
        provider: 'manual_opay_transfer',
        bankName: accountDetails.bankName,
        accountName: accountDetails.accountName,
        accountNumber: accountDetails.accountNumber,
        amountNaira,
        amountKobo: amountNaira * 100,
        currency: 'NGN',
        senderName,
        transferReference,
        status: 'pending_review',
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });
    });
    return res.status(201).json({ success: true, paymentId, status: 'pending_review', message: 'Transfer submitted for admin verification. Your wallet has not been credited yet.' });
  } catch (error) {
    if (error instanceof Error && error.message === 'TRANSFER_REFERENCE_ALREADY_SUBMITTED') {
      return res.status(409).json({ error: error.message });
    }
    console.error('Manual deposit submission failed:', error);
    return res.status(500).json({ error: 'MANUAL_DEPOSIT_SUBMISSION_FAILED' });
  }
});

manualDepositsRouter.get('/mine', requireAuth, async (req, res) => {
  try {
    const snap = await db.collection('manual_deposits').where('userId', '==', req.user!.uid).limit(50).get();
    const deposits = snap.docs.map(doc => {
      const d = doc.data();
      return { id: doc.id, amountNaira: d.amountNaira, senderName: d.senderName, transferReference: d.transferReference, status: d.status, createdAt: safeDate(d.createdAt), reviewedAt: safeDate(d.reviewedAt), adminNote: d.adminNote ?? null };
    }).sort((a,b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
    return res.json({ success: true, deposits });
  } catch (error) {
    console.error('Manual deposit history failed:', error);
    return res.status(500).json({ error: 'MANUAL_DEPOSIT_HISTORY_FAILED' });
  }
});

manualDepositsRouter.get('/admin/pending', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const snap = await db.collection('manual_deposits').where('status', '==', 'pending_review').limit(100).get();
    const deposits = snap.docs.map(doc => {
      const d = doc.data();
      return { id: doc.id, userId: d.userId, email: d.email, amountNaira: d.amountNaira, senderName: d.senderName, transferReference: d.transferReference, createdAt: safeDate(d.createdAt) };
    }).sort((a,b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
    return res.json({ success: true, deposits });
  } catch (error) {
    console.error('Admin manual deposits load failed:', error);
    return res.status(500).json({ error: 'MANUAL_DEPOSIT_ADMIN_LOAD_FAILED' });
  }
});

manualDepositsRouter.post('/admin/:id/review', requireAuth, requireAdmin, async (req, res) => {
  try {
    const id = String(req.params.id ?? '').trim();
    const decision = String(req.body?.decision ?? '').trim().toLowerCase();
    const note = String(req.body?.note ?? '').trim().slice(0, 300);
    if (!id || !['approve', 'reject'].includes(decision)) return res.status(400).json({ error: 'INVALID_DEPOSIT_REVIEW' });
    const paymentRef = db.collection('manual_deposits').doc(id);
    const result = await db.runTransaction(async transaction => {
      const payment = await transaction.get(paymentRef);
      if (!payment.exists) throw new Error('MANUAL_DEPOSIT_NOT_FOUND');
      const d = payment.data()!;
      if (d.status !== 'pending_review') throw new Error('MANUAL_DEPOSIT_ALREADY_REVIEWED');
      if (decision === 'reject') {
        transaction.update(paymentRef, { status: 'rejected', adminNote: note || 'Transfer could not be verified.', reviewedBy: req.user!.uid, reviewedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
        return { approved: false };
      }
      const walletRef = db.collection('wallets').doc(String(d.userId));
      const ledgerRef = db.collection('wallet_transactions').doc(id);
      const [wallet, ledger] = await Promise.all([transaction.get(walletRef), transaction.get(ledgerRef)]);
      if (ledger.exists) throw new Error('MANUAL_DEPOSIT_LEDGER_CONFLICT');
      const amountKobo = Number(d.amountKobo);
      if (!Number.isSafeInteger(amountKobo) || amountKobo < MIN_DEPOSIT_NAIRA * 100 || amountKobo > MAX_DEPOSIT_NAIRA * 100) throw new Error('INVALID_STORED_DEPOSIT_AMOUNT');
      const balanceKobo = Number(wallet.data()?.balanceKobo ?? 0);
      transaction.set(walletRef, { currency: 'NGN', balanceKobo: balanceKobo + amountKobo, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
      transaction.create(ledgerRef, { userId: d.userId, type: 'deposit', status: 'success', provider: 'manual_opay_transfer', reference: id, transferReference: d.transferReference, amountKobo, amountNaira: amountKobo / 100, currency: 'NGN', createdAt: FieldValue.serverTimestamp() });
      transaction.update(paymentRef, { status: 'credited', adminNote: note || null, reviewedBy: req.user!.uid, reviewedAt: FieldValue.serverTimestamp(), creditedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
      return { approved: true, amountNaira: amountKobo / 100 };
    });
    return res.json({ success: true, ...result });
  } catch (error) {
    const code = error instanceof Error ? error.message : 'MANUAL_DEPOSIT_REVIEW_FAILED';
    if (code === 'MANUAL_DEPOSIT_NOT_FOUND') return res.status(404).json({ error: code });
    if (code === 'MANUAL_DEPOSIT_ALREADY_REVIEWED') return res.status(409).json({ error: code });
    console.error('Manual deposit review failed:', error);
    return res.status(500).json({ error: code === 'MANUAL_DEPOSIT_LEDGER_CONFLICT' ? code : 'MANUAL_DEPOSIT_REVIEW_FAILED' });
  }
});
