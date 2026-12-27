
import { Router } from 'express';
import { auth } from '../firebase';
import { timingSafeEqual } from 'crypto';

export const adminRecoveryRouter = Router();

const ADMIN_UID = 'CyspkWYbedgAhR3af3oHVMYQmR52';

adminRecoveryRouter.post('/restore', async (req, res) => {
  try {
    const expectedSecret = process.env.ADMIN_RECOVERY_SECRET;
    const suppliedSecret = req.header('x-admin-recovery-secret') ?? '';

    if (
      !expectedSecret ||
      !suppliedSecret ||
      Buffer.byteLength(expectedSecret) !== Buffer.byteLength(suppliedSecret) ||
      !timingSafeEqual(
        Buffer.from(expectedSecret),
        Buffer.from(suppliedSecret)
      )
    ) {
      return res.status(401).json({ error: 'UNAUTHORIZED' });
    }

    const allowed = (process.env.ADMIN_UIDS ?? '')
      .split(',')
      .map(x => x.trim())
      .filter(Boolean);

    if (!allowed.includes(ADMIN_UID)) {
      return res.status(403).json({
        error: 'ADMIN_UID_NOT_CONFIGURED'
      });
    }

    const user = await auth.getUser(ADMIN_UID);

    await auth.updateUser(ADMIN_UID, {
      emailVerified: true,
      disabled: false
    });

    return res.json({
      success: true,
      message: 'Existing admin account restored.',
      uid: user.uid
    });
  } catch (error) {
    console.error('Admin recovery error:', error);
    return res.status(500).json({
      error: 'ADMIN_RECOVERY_FAILED'
    });
  }
});
