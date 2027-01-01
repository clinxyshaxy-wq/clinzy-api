import type { Request, Response, NextFunction } from 'express';
import { auth } from '../firebase';

declare global {
  namespace Express {
    interface Request {
      user?: {
        uid: string;
        email?: string;
        claims: Record<string, any>;
      };
    }
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const header = req.header('authorization');

    if (!header?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'AUTH_REQUIRED' });
    }

    const decoded = await auth.verifyIdToken(header.slice(7), true);

    req.user = {
      uid: decoded.uid,
      email: decoded.email,
      claims: decoded
    };

    next();
  } catch {
    return res.status(401).json({
      error: 'INVALID_OR_EXPIRED_TOKEN'
    });
  }
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  const allowedUids = new Set(
    (process.env.ADMIN_UIDS ?? 'CyspkWYbedgAhR3af3oHVMYQmR52')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean)
  );
  const allowedEmails = new Set(
    [
      'admin@clinzy.gg',
      'smithclintonss03@gmail.com',
      ...(process.env.ADMIN_EMAILS ?? '').split(',')
    ]
      .map(x => x.trim().toLowerCase())
      .filter(Boolean)
  );
  const verifiedEmail = String(req.user?.email ?? '').trim().toLowerCase();

  const isAdmin = Boolean(
    req.user &&
    (
      req.user.claims.admin === true ||
      allowedUids.has(req.user.uid) ||
      (verifiedEmail && allowedEmails.has(verifiedEmail))
    )
  );

  if (!isAdmin) {
    return res.status(403).json({ error: 'ADMIN_ONLY' });
  }

  next();
}
