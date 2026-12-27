
import { Router } from 'express';
import { auth, db } from '../firebase';
import { FieldValue } from 'firebase-admin/firestore';
import {
  createHash,
  randomBytes,
  randomInt,
  randomUUID,
  timingSafeEqual
} from 'node:crypto';

export const registrationRouter = Router();

const PENDING = 'emailVerificationPending';
const USERS = 'users';

const CODE_LIFETIME = 10 * 60 * 1000;
const RESEND_COOLDOWN = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_RESENDS = 5;

type PendingRegistration = {
  uid: string;
  firstName: string;
  lastName: string;
  displayName: string;
  email: string;
  codeHash: string;
  salt: string;
  expiresAt: number;
  resendAvailableAt: number;
  attempts: number;
  resendCount: number;
  verified?: boolean;
  resendLock?: string | null;
  termsAccepted: boolean;
  termsVersion: string;
};

function cleanString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function validEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function validPassword(password: string): boolean {
  return (
    password.length >= 10 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

function hashCode(code: string, salt: string): string {
  return createHash('sha256')
    .update(`${salt}:${code}`)
    .digest('hex');
}

function safeCompare(a: string, b: string): boolean {
  const first = Buffer.from(a, 'hex');
  const second = Buffer.from(b, 'hex');

  if (first.length !== second.length) return false;

  return timingSafeEqual(first, second);
}

function createCode(): string {
  return String(randomInt(100000, 1000000));
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    };

    return entities[character];
  });
}

/*
|--------------------------------------------------------------------------
| BREVO TRANSACTIONAL EMAIL
|--------------------------------------------------------------------------
*/

async function sendVerificationEmail(
  email: string,
  firstName: string,
  code: string
): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;

  const senderEmail =
    process.env.BREVO_SENDER_EMAIL ||
    process.env.SMTP_USER;

  const senderName =
    process.env.EMAIL_FROM_NAME ||
    'CLINZY NUMBERS';

  if (!apiKey) {
    throw new Error('BREVO_API_KEY_NOT_CONFIGURED');
  }

  if (!senderEmail) {
    throw new Error('BREVO_SENDER_EMAIL_NOT_CONFIGURED');
  }

  const safeFirstName = escapeHtml(firstName);

  const response = await fetch(
    'https://api.brevo.com/v3/smtp/email',
    {
      method: 'POST',
      headers: {
        'accept': 'application/json',
        'api-key': apiKey,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        sender: {
          name: senderName,
          email: senderEmail
        },
        to: [
          {
            email,
            name: firstName
          }
        ],
        subject: 'Your CLINZY NUMBERS verification code',
        textContent: `Hello ${firstName},

Your CLINZY NUMBERS verification code is:

${code}

This code expires in 10 minutes.

If you did not request this code, you can ignore this email.

CLINZY NUMBERS`,
        htmlContent: `
          <div style="font-family:Arial,sans-serif;background:#080d1b;padding:30px;color:#ffffff">
            <div style="max-width:480px;margin:auto;background:#111a2d;padding:28px;border-radius:16px">
              <h2 style="color:#ffffff">CLINZY NUMBERS</h2>
              <p>Hello ${safeFirstName},</p>
              <p>Your email verification code is:</p>
              <div style="background:#080d1b;padding:20px;text-align:center;border-radius:12px">
                <strong style="font-size:32px;letter-spacing:8px;color:#8b9cff">${code}</strong>
              </div>
              <p style="color:#aab5ca">This code expires in 10 minutes.</p>
              <p style="color:#aab5ca">If you did not request this code, ignore this email.</p>
              <p style="color:#aab5ca">CLINZY NUMBERS</p>
            </div>
          </div>
        `
      }),
      signal: AbortSignal.timeout(15000)
    }
  );

  if (!response.ok) {
    const errorBody = await response.text();

    console.error(
      'Brevo email API error:',
      response.status,
      errorBody
    );

    throw new Error(`BREVO_API_ERROR_${response.status}`);
  }
}

function sendError(
  res: any,
  status: number,
  error: string,
  message: string
) {
  return res.status(status).json({
    success: false,
    error,
    message
  });
}

/*
|--------------------------------------------------------------------------
| START REGISTRATION
|--------------------------------------------------------------------------
*/

registrationRouter.post('/register/start', async (req, res) => {
  const firstName = cleanString(req.body?.firstName);
  const lastName = cleanString(req.body?.lastName);
  const email = cleanString(req.body?.email).toLowerCase();

  const password =
    typeof req.body?.password === 'string'
      ? req.body.password
      : '';

  const termsAccepted = req.body?.termsAccepted === true;
  const termsVersion = cleanString(req.body?.termsVersion);

  if (!firstName || firstName.length > 50) {
    return sendError(
      res,
      400,
      'INVALID_FIRST_NAME',
      'Enter a valid first name.'
    );
  }

  if (!lastName || lastName.length > 50) {
    return sendError(
      res,
      400,
      'INVALID_LAST_NAME',
      'Enter a valid last name.'
    );
  }

  if (!validEmail(email)) {
    return sendError(
      res,
      400,
      'INVALID_EMAIL',
      'Enter a valid email address.'
    );
  }

  if (!validPassword(password)) {
    return sendError(
      res,
      400,
      'WEAK_PASSWORD',
      'Password must be at least 10 characters and include uppercase, lowercase, a number and a symbol.'
    );
  }

  if (!termsAccepted || !termsVersion) {
    return sendError(
      res,
      400,
      'TERMS_NOT_ACCEPTED',
      'Please accept the Terms and Privacy Policy.'
    );
  }

  const pendingRef = db.collection(PENDING).doc(email);

  let createdUid: string | null = null;

  try {
    const existingPending = await pendingRef.get();

    if (existingPending.exists) {
      const pending = existingPending.data() as PendingRegistration;

      if (pending.expiresAt > Date.now()) {
        return res.status(200).json({
          success: true,
          pending: true,
          email,
          message: 'Verification is already pending. Check your email.'
        });
      }

      await pendingRef.delete();

      try {
        const oldUser = await auth.getUser(pending.uid);

        if (oldUser.disabled && !oldUser.emailVerified) {
          await auth.deleteUser(pending.uid);
        }
      } catch {
        // Old account may already have been removed.
      }
    }

    try {
      await auth.getUserByEmail(email);

      return sendError(
        res,
        409,
        'EMAIL_ALREADY_EXISTS',
        'Email already exists. Please sign in.'
      );
    } catch (error: any) {
      if (error?.code !== 'auth/user-not-found') {
        throw error;
      }
    }

    const displayName = `${firstName} ${lastName}`;

    const user = await auth.createUser({
      email,
      password,
      displayName,
      emailVerified: false,
      disabled: true
    });

    createdUid = user.uid;

    const code = createCode();
    const salt = randomBytes(16).toString('hex');
    const now = Date.now();

    const pendingData: PendingRegistration = {
      uid: user.uid,
      firstName,
      lastName,
      displayName,
      email,
      codeHash: hashCode(code, salt),
      salt,
      expiresAt: now + CODE_LIFETIME,
      resendAvailableAt: now + RESEND_COOLDOWN,
      attempts: 0,
      resendCount: 0,
      verified: false,
      resendLock: null,
      termsAccepted: true,
      termsVersion
    };

    await pendingRef.set({
      ...pendingData,
      createdAt: FieldValue.serverTimestamp()
    });

    try {
      await sendVerificationEmail(email, firstName, code);
    } catch (mailError: any) {
      console.error(
        'Verification email delivery failed:',
        mailError?.message || 'No error message'
      );

      await pendingRef.delete();
      await auth.deleteUser(user.uid);
      createdUid = null;

      return sendError(
        res,
        503,
        'EMAIL_SEND_FAILED',
        'We could not send your verification email. Please try again later.'
      );
    }

    return res.status(201).json({
      success: true,
      pending: true,
      email,
      message: 'Verification code sent to your email.'
    });

  } catch (error: any) {
    console.error(
      'Registration start failed:',
      error?.code || 'UNKNOWN',
      error?.message || 'No error message'
    );

    if (createdUid) {
      try {
        await pendingRef.delete();
        await auth.deleteUser(createdUid);
      } catch {
        // Cleanup can be retried manually.
      }
    }

    if (error?.code === 'auth/email-already-exists') {
      return sendError(
        res,
        409,
        'EMAIL_ALREADY_EXISTS',
        'Email already exists. Please sign in.'
      );
    }

    return sendError(
      res,
      500,
      'REGISTRATION_FAILED',
      'Registration failed. Please try again.'
    );
  }
});

/*
|--------------------------------------------------------------------------
| VERIFY EMAIL CODE
|--------------------------------------------------------------------------
*/

registrationRouter.post('/register/verify', async (req, res) => {
  const email = cleanString(req.body?.email).toLowerCase();
  const code = cleanString(req.body?.code);

  if (!validEmail(email)) {
    return sendError(
      res,
      400,
      'INVALID_EMAIL',
      'Enter a valid email address.'
    );
  }

  if (!/^\d{6}$/.test(code)) {
    return sendError(
      res,
      400,
      'INVALID_CODE',
      'Enter the six-digit verification code.'
    );
  }

  const pendingRef = db.collection(PENDING).doc(email);

  try {
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(pendingRef);

      if (!snapshot.exists) {
        return { failure: 'NOT_FOUND' as const };
      }

      const pending = snapshot.data() as PendingRegistration;

      if (pending.verified === true) {
        return {
          uid: pending.uid,
          pending
        };
      }

      if (pending.expiresAt <= Date.now()) {
        return { failure: 'EXPIRED' as const };
      }

      if (pending.attempts >= MAX_ATTEMPTS) {
        return { failure: 'TOO_MANY_ATTEMPTS' as const };
      }

      const submittedHash = hashCode(code, pending.salt);

      if (!safeCompare(submittedHash, pending.codeHash)) {
        transaction.update(pendingRef, {
          attempts: FieldValue.increment(1)
        });

        return { failure: 'WRONG_CODE' as const };
      }

      transaction.update(pendingRef, {
        verified: true,
        verifiedAt: FieldValue.serverTimestamp()
      });

      return {
        uid: pending.uid,
        pending
      };
    });

    if ('failure' in result) {
      if (result.failure === 'NOT_FOUND') {
        return sendError(
          res,
          404,
          'VERIFICATION_NOT_FOUND',
          'No pending verification was found. Please register again.'
        );
      }

      if (result.failure === 'EXPIRED') {
        return sendError(
          res,
          400,
          'CODE_EXPIRED',
          'Your verification code has expired. Request a new code.'
        );
      }

      if (result.failure === 'TOO_MANY_ATTEMPTS') {
        return sendError(
          res,
          429,
          'TOO_MANY_ATTEMPTS',
          'Too many incorrect attempts. Request a new verification code.'
        );
      }

      return sendError(
        res,
        400,
        'WRONG_CODE',
        'Incorrect verification code. Please try again.'
      );
    }

    const pending = result.pending;

    await auth.updateUser(result.uid, {
      emailVerified: true,
      disabled: false
    });

    await db.collection(USERS).doc(result.uid).set({
      uid: result.uid,
      firstName: pending.firstName,
      lastName: pending.lastName,
      displayName: pending.displayName,
      email: pending.email,
      role: 'user',
      termsAccepted: pending.termsAccepted,
      termsVersion: pending.termsVersion,
      termsAcceptedAt: FieldValue.serverTimestamp(),
      emailVerified: true,
      createdAt: FieldValue.serverTimestamp()
    }, { merge: true });

    await pendingRef.delete();

    return res.status(200).json({
      success: true,
      message: 'Email verified successfully. Your account is ready.',
      uid: result.uid,
      email
    });

  } catch (error: any) {
    console.error(
      'Email verification failed:',
      error?.code || 'UNKNOWN',
      error?.message || 'No error message'
    );

    return sendError(
      res,
      500,
      'VERIFICATION_FAILED',
      'Verification could not be completed. Please try again.'
    );
  }
});

/*
|--------------------------------------------------------------------------
| RESEND VERIFICATION CODE
|--------------------------------------------------------------------------
*/

registrationRouter.post('/register/resend', async (req, res) => {
  const email = cleanString(req.body?.email).toLowerCase();

  if (!validEmail(email)) {
    return sendError(
      res,
      400,
      'INVALID_EMAIL',
      'Enter a valid email address.'
    );
  }

  const pendingRef = db.collection(PENDING).doc(email);
  const lockId = randomUUID();

  try {
    const reservation = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(pendingRef);

      if (!snapshot.exists) {
        return { failure: 'NOT_FOUND' as const };
      }

      const pending = snapshot.data() as PendingRegistration;
      const now = Date.now();

      if (pending.verified) {
        return { failure: 'ALREADY_VERIFIED' as const };
      }

      if (pending.expiresAt <= now) {
        return { failure: 'EXPIRED' as const };
      }

      if (pending.attempts >= MAX_ATTEMPTS) {
        return { failure: 'TOO_MANY_ATTEMPTS' as const };
      }

      if (pending.resendCount >= MAX_RESENDS) {
        return { failure: 'RESEND_LIMIT' as const };
      }

      if (pending.resendLock) {
        return { failure: 'RESEND_BUSY' as const };
      }

      if (pending.resendAvailableAt > now) {
        return {
          failure: 'RESEND_WAIT' as const,
          waitSeconds: Math.ceil(
            (pending.resendAvailableAt - now) / 1000
          )
        };
      }

      transaction.update(pendingRef, {
        resendLock: lockId
      });

      return { pending };
    });

    if ('failure' in reservation) {
      const failure = reservation.failure;

      if (failure === 'NOT_FOUND') {
        return sendError(
          res,
          404,
          'VERIFICATION_NOT_FOUND',
          'No pending verification was found. Please register again.'
        );
      }

      if (failure === 'EXPIRED') {
        return sendError(
          res,
          400,
          'CODE_EXPIRED',
          'Your verification session has expired. Please register again.'
        );
      }

      if (failure === 'TOO_MANY_ATTEMPTS') {
        return sendError(
          res,
          429,
          'TOO_MANY_ATTEMPTS',
          'Too many incorrect attempts. Please register again.'
        );
      }

      if (failure === 'RESEND_LIMIT') {
        return sendError(
          res,
          429,
          'RESEND_LIMIT',
          'You have reached the maximum number of resend attempts.'
        );
      }

      if (failure === 'RESEND_BUSY') {
        return sendError(
          res,
          429,
          'RESEND_BUSY',
          'A verification email is already being sent. Please wait.'
        );
      }

      if (failure === 'ALREADY_VERIFIED') {
        return sendError(
          res,
          400,
          'ALREADY_VERIFIED',
          'This email has already been verified. Please sign in.'
        );
      }

      return res.status(429).json({
        success: false,
        error: 'RESEND_WAIT',
        message: `Please wait ${reservation.waitSeconds} seconds before requesting another code.`,
        waitSeconds: reservation.waitSeconds
      });
    }

    const pending = reservation.pending;
    const code = createCode();
    const salt = randomBytes(16).toString('hex');

    try {
      await sendVerificationEmail(
        email,
        pending.firstName,
        code
      );
    } catch (mailError: any) {
      console.error(
        'Resend email delivery failed:',
        mailError?.message || 'No error message'
      );

      await db.runTransaction(async transaction => {
        const snapshot = await transaction.get(pendingRef);

        if (
          snapshot.exists &&
          snapshot.data()?.resendLock === lockId
        ) {
          transaction.update(pendingRef, {
            resendLock: null
          });
        }
      });

      return sendError(
        res,
        503,
        'EMAIL_SEND_FAILED',
        'We could not send your new code. Please try again.'
      );
    }

    const committed = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(pendingRef);

      if (
        !snapshot.exists ||
        snapshot.data()?.resendLock !== lockId
      ) {
        return false;
      }

      const now = Date.now();

      transaction.update(pendingRef, {
        codeHash: hashCode(code, salt),
        salt,
        expiresAt: now + CODE_LIFETIME,
        resendAvailableAt: now + RESEND_COOLDOWN,
        resendCount: FieldValue.increment(1),
        attempts: 0,
        resendLock: null
      });

      return true;
    });

    if (!committed) {
      return sendError(
        res,
        409,
        'RESEND_CONFLICT',
        'The verification session changed. Please try again.'
      );
    }

    return res.status(200).json({
      success: true,
      message: 'A new verification code has been sent.'
    });

  } catch (error: any) {
    console.error(
      'Resend failed:',
      error?.code || 'UNKNOWN',
      error?.message || 'No error message'
    );

    return sendError(
      res,
      500,
      'RESEND_FAILED',
      'Unable to resend your code. Please try again.'
    );
  }
});
