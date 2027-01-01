import { Router, Request, Response, NextFunction } from 'express';
import { createHash, randomBytes } from 'crypto';
import { FieldValue } from 'firebase-admin/firestore';
import { db } from '../firebase';
import { requireAdmin, requireAuth } from '../middleware/auth';

export const developerApiRouter = Router();

const requests = db.collection('api_developer_requests');
const developers = db.collection('api_developers');
const keys = db.collection('api_developer_keys');

const cleanText = (value: unknown, max: number) =>
  String(value ?? '').trim().replace(/[\\r\\n\\t]/g, ' ').slice(0, max);

const allowedScopes = [
  'catalog:read',
  'numbers:read',
  'numbers:order',
  'numbers:otp:read',
  'social:read',
  'social:order',
  'marketplace:read',
  'marketplace:purchase'
];

const hashKey = (key: string) => createHash('sha256').update(key).digest('hex');

developerApiRouter.post('/request', requireAuth, async (req: Request, res: Response) => {
  try {
    const uid = req.user!.uid;
    const existingDeveloper = await developers.doc(uid).get();
    if (existingDeveloper.exists && existingDeveloper.data()?.status === 'approved') {
      return res.status(409).json({ error: 'API_ACCESS_ALREADY_APPROVED' });
    }

    const company = cleanText(req.body?.company, 100);
    const useCase = cleanText(req.body?.useCase, 1200);
    const website = cleanText(req.body?.website, 200);
    if (company.length < 2 || useCase.length < 20) {
      return res.status(400).json({ error: 'COMPANY_AND_DETAILED_USE_CASE_REQUIRED' });
    }

    const ref = requests.doc(uid);
    const prior = await ref.get();
    if (prior.exists && prior.data()?.status === 'pending') {
      return res.status(409).json({ error: 'REQUEST_ALREADY_PENDING' });
    }

    await ref.set({
      uid,
      email: req.user!.email ?? null,
      company,
      useCase,
      website: website || null,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      reviewNote: null,
      reviewedAt: null,
      reviewedBy: null
    }, { merge: true });

    return res.status(201).json({ success: true, status: 'pending' });
  } catch (error) {
    console.error('Developer API request failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(500).json({ error: 'REQUEST_SUBMISSION_FAILED' });
  }
});

developerApiRouter.get('/status', requireAuth, async (req: Request, res: Response) => {
  try {
    const uid = req.user!.uid;
    const [requestDoc, developerDoc, keySnapshot] = await Promise.all([
      requests.doc(uid).get(),
      developers.doc(uid).get(),
      keys.where('uid', '==', uid).get()
    ]);
    const requestData = requestDoc.exists ? requestDoc.data() : null;
    const developerData = developerDoc.exists ? developerDoc.data() : null;
    return res.json({
      request: requestData ? {
        status: requestData.status,
        company: requestData.company,
        updatedAt: requestData.updatedAt ?? null,
        reviewNote: requestData.reviewNote ?? null
      } : null,
      developer: developerData ? {
        status: developerData.status,
        scopes: developerData.scopes ?? [],
        rateLimitPerMinute: developerData.rateLimitPerMinute ?? 60
      } : null,
      activeKeyCount: keySnapshot.docs.filter(doc => doc.data().revoked !== true).length
    });
  } catch {
    return res.status(500).json({ error: 'API_ACCESS_STATUS_UNAVAILABLE' });
  }
});

developerApiRouter.post('/keys', requireAuth, async (req: Request, res: Response) => {
  try {
    const uid = req.user!.uid;
    const developerRef = developers.doc(uid);
    let developerDoc = await developerRef.get();
    if (!developerDoc.exists) {
      await developerRef.set({
        uid,
        status: 'approved',
        scopes: ['catalog:read', 'numbers:read', 'social:read', 'marketplace:read'],
        rateLimitPerMinute: 60,
        selfService: true,
        createdAt: FieldValue.serverTimestamp()
      });
      developerDoc = await developerRef.get();
    }
    if (developerDoc.data()?.status !== 'approved') {
      return res.status(403).json({ error: 'API_ACCESS_NOT_AVAILABLE' });
    }

    const active = await keys.where('uid', '==', uid).get();
    if (active.docs.filter(doc => doc.data().revoked !== true).length >= 5) return res.status(409).json({ error: 'ACTIVE_KEY_LIMIT_REACHED', limit: 5 });

    const label = cleanText(req.body?.label, 60) || 'API key';
    const rawKey = 'clz_live_' + randomBytes(32).toString('hex');
    const keyHash = hashKey(rawKey);
    const keyRef = keys.doc();
    await keyRef.set({
      uid,
      label,
      prefix: rawKey.slice(0, 13),
      lastFour: rawKey.slice(-4),
      keyHash,
      scopes: developerDoc.data()?.scopes ?? ['catalog:read'],
      revoked: false,
      createdAt: FieldValue.serverTimestamp(),
      lastUsedAt: null
    });

    return res.status(201).json({
      success: true,
      id: keyRef.id,
      key: rawKey,
      warning: 'Copy this key now. It will not be shown again.'
    });
  } catch (error) {
    console.error('Developer API key creation failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(500).json({ error: 'API_KEY_CREATION_FAILED' });
  }
});

developerApiRouter.get('/keys', requireAuth, async (req: Request, res: Response) => {
  try {
    const snapshot = await keys.where('uid', '==', req.user!.uid).get();
    const items = snapshot.docs.map(doc => {
      const data = doc.data();
      return {
        id: doc.id,
        label: data.label,
        prefix: data.prefix,
        lastFour: data.lastFour,
        scopes: data.scopes ?? [],
        revoked: data.revoked === true,
        createdAt: data.createdAt ?? null,
        lastUsedAt: data.lastUsedAt ?? null
      };
    });
    return res.json({ keys: items });
  } catch {
    return res.status(500).json({ error: 'API_KEYS_UNAVAILABLE' });
  }
});

developerApiRouter.post('/keys/:keyId/revoke', requireAuth, async (req: Request, res: Response) => {
  try {
    const ref = keys.doc(cleanText(req.params.keyId, 150));
    const snapshot = await ref.get();
    if (!snapshot.exists || snapshot.data()?.uid !== req.user!.uid) {
      return res.status(404).json({ error: 'API_KEY_NOT_FOUND' });
    }
    await ref.update({ revoked: true, revokedAt: FieldValue.serverTimestamp() });
    return res.json({ success: true, revoked: true });
  } catch {
    return res.status(500).json({ error: 'API_KEY_REVOCATION_FAILED' });
  }
});

developerApiRouter.get('/admin/requests', requireAuth, requireAdmin, async (_req: Request, res: Response) => {
  try {
    const snapshot = await requests.orderBy('createdAt', 'desc').limit(100).get();
    return res.json({
      requests: snapshot.docs.map(doc => {
        const data = doc.data();
        return {
          uid: doc.id,
          email: data.email ?? null,
          company: data.company,
          useCase: data.useCase,
          website: data.website ?? null,
          status: data.status,
          createdAt: data.createdAt ?? null,
          reviewNote: data.reviewNote ?? null
        };
      })
    });
  } catch {
    return res.status(500).json({ error: 'DEVELOPER_REQUESTS_UNAVAILABLE' });
  }
});

developerApiRouter.post('/admin/requests/:uid/review', requireAuth, requireAdmin, async (req: Request, res: Response) => {
  try {
    const uid = cleanText(req.params.uid, 128);
    const decision = cleanText(req.body?.decision, 20);
    const reviewNote = cleanText(req.body?.reviewNote, 500);
    if (!['approve', 'reject'].includes(decision)) {
      return res.status(400).json({ error: 'INVALID_REVIEW_DECISION' });
    }

    const requestRef = requests.doc(uid);
    const requestDoc = await requestRef.get();
    if (!requestDoc.exists) return res.status(404).json({ error: 'REQUEST_NOT_FOUND' });

    if (decision === 'approve') {
      await db.runTransaction(async transaction => {
        transaction.set(developers.doc(uid), {
          uid,
          status: 'approved',
          scopes: ['catalog:read', 'numbers:read', 'social:read', 'marketplace:read'],
          rateLimitPerMinute: 60,
          approvedAt: FieldValue.serverTimestamp(),
          approvedBy: req.user!.uid
        }, { merge: true });
        transaction.update(requestRef, {
          status: 'approved',
          reviewNote: reviewNote || null,
          reviewedAt: FieldValue.serverTimestamp(),
          reviewedBy: req.user!.uid,
          updatedAt: FieldValue.serverTimestamp()
        });
      });
    } else {
      await requestRef.update({
        status: 'rejected',
        reviewNote: reviewNote || null,
        reviewedAt: FieldValue.serverTimestamp(),
        reviewedBy: req.user!.uid,
        updatedAt: FieldValue.serverTimestamp()
      });
    }

    return res.json({ success: true, status: decision === 'approve' ? 'approved' : 'rejected' });
  } catch (error) {
    console.error('Developer API review failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(500).json({ error: 'DEVELOPER_REQUEST_REVIEW_FAILED' });
  }
});

/** API-key authentication for versioned third-party endpoints. Never expose key hashes. */
export async function requireDeveloperApiKey(req: Request, res: Response, next: NextFunction) {
  try {
    const supplied = req.header('x-clinzy-key') || '';
    if (!/^clz_live_[a-f0-9]{64}$/.test(supplied)) {
      return res.status(401).json({ error: 'INVALID_API_KEY' });
    }

    const keyHash = hashKey(supplied);
    const matches = await keys.where('keyHash', '==', keyHash).limit(1).get();
    if (matches.empty) return res.status(401).json({ error: 'INVALID_API_KEY' });

    const keyDoc = matches.docs[0];
    const keyData = keyDoc.data();
    if (keyData.revoked === true) return res.status(401).json({ error: 'API_KEY_REVOKED' });

    const developerDoc = await developers.doc(keyData.uid).get();
    if (!developerDoc.exists || developerDoc.data()?.status !== 'approved') {
      return res.status(403).json({ error: 'API_ACCESS_NOT_APPROVED' });
    }

    const now = Date.now();
    const bucket = Math.floor(now / 60000);
    const usageRef = db.collection('api_developer_usage').doc(keyDoc.id + '_' + bucket);
    const usage = await db.runTransaction(async transaction => {
      const usageDoc = await transaction.get(usageRef);
      const count = Number(usageDoc.data()?.count ?? 0);
      const limit = Number(developerDoc.data()?.rateLimitPerMinute ?? 60);
      if (count >= limit) return { allowed: false, limit };
      transaction.set(usageRef, {
        uid: keyData.uid,
        keyId: keyDoc.id,
        bucket,
        count: count + 1,
        updatedAt: FieldValue.serverTimestamp()
      }, { merge: true });
      return { allowed: true, limit };
    });

    if (!usage.allowed) return res.status(429).json({ error: 'RATE_LIMIT_EXCEEDED', limit: usage.limit });
    await keyDoc.ref.update({ lastUsedAt: FieldValue.serverTimestamp() });
    res.setHeader('X-RateLimit-Limit', String(usage.limit));
    res.locals.developer = { uid: keyData.uid, scopes: keyData.scopes ?? [] };
    res.locals.apiKeyId = keyDoc.id;
    return next();
  } catch {
    return res.status(500).json({ error: 'API_AUTHENTICATION_FAILED' });
  }
}
