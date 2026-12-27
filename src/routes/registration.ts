import { Router } from 'express';
import { randomInt, randomBytes, createHash, timingSafeEqual } from 'crypto';
import * as nodemailer from 'nodemailer';
import { auth, db } from '../firebase';

export const registrationRouter = Router();

const OTP_COLLECTION = 'emailVerificationPending';
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;
const MAX_RESENDS = 5;

function emailId(email: string): string {
  return createHash('sha256').update(email).digest('hex');
}

function hashCode(code: string, salt: string): string {
  return createHash('sha256')
    .update(`${salt}:${code}`)
    .digest('hex');
}

function safeEqual(a: string, b: string): boolean {
  const first = Buffer.from(a, 'hex');
  const second = Buffer.from(b, 'hex');

  return first.length === second.length &&
    timingSafeEqual(first, second);
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, char => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[char] as string);
}

function getMailer() {
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  if (!user || !pass) {
    throw new Error('SMTP_USER or SMTP_PASS is missing.');
  }

  const port = Number(process.env.SMTP_PORT || 465);

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port,
    secure: port === 465,
    auth: { user, pass }
  });
}

async function sendCode(email: string, firstName: string, code: string) {
  const transporter = getMailer();

  await transporter.sendMail({
    from: {
      name: process.env.EMAIL_FROM_NAME || 'CLINZY NUMBERS',
      address: process.env.SMTP_USER!
    },
    to: email,
    subject: 'Your CLINZY NUMBERS verification code',
    text:
      `Hello ${firstName},\n\n` +
      `Your CLINZY NUMBERS verification code is ${code}.\n\n` +
      `This code expires in 10 minutes. Do not share it with anyone.`,
    html: `
      <div style="font-family:Arial,sans-serif;background:#080d1b;padding:30px;color:#fff">
        <div style="max-width:480px;margin:auto;background:#111a2d;padding:28px;border-radius:16px">
          <h2 style="color:#fff">CLINZY NUMBERS</h2>
          <p>Hello ${escapeHtml(firstName)},</p>
          <p>Your email verification code is:</p>
          <div style="font-size:32px;letter-spacing:9px;font-weight:bold;padding:18px;background:#080d1b;text-align:center;border-radius:10px">
            ${code}
          </div>
          <p>This code expires in 10 minutes.</p>
          <p style="color:#aab5cc;font-size:13px">If you did not request this code, you can ignore this email. Never share your code with anyone.</p>
        </div>
      </div>
    `
  });
}

function createCode() {
  return String(randomInt(100000, 1000000));
}

function validPassword(password: string) {
  return password.length >= 10 &&
    /[A-Z]/.test(password) &&
    /[a-z]/.test(password) &&
    /[0-9]/.test(password) &&
    /[^A-Za-z0-9]/.test(password);
}

// START REGISTRATION
async function startRegistration(req: any, res: any) {
  const firstName =
    typeof req.body?.firstName === 'string'
      ? req.body.firstName.trim()
      : '';

  const lastName =
    typeof req.body?.lastName === 'string'
      ? req.body.lastName.trim()
      : '';

  const email =
    typeof req.body?.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

  const password =
    typeof req.body?.password === 'string'
      ? req.body.password
      : '';

  if (!firstName || firstName.length > 50) {
    return res.status(400).json({
      error: 'INVALID_FIRST_NAME',
      message: 'Enter a valid first name.'
    });
  }

  if (!lastName || lastName.length > 50) {
    return res.status(400).json({
      error: 'INVALID_LAST_NAME',
      message: 'Enter a valid last name.'
    });
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      error: 'INVALID_EMAIL',
      message: 'Enter a valid email address.'
    });
  }

  if (!validPassword(password)) {
    return res.status(400).json({
      error: 'WEAK_PASSWORD',
      message: 'Password must be at least 10 characters and include uppercase, lowercase, a number and a symbol.'
    });
  }

  if (req.body?.termsAccepted !== true) {
    return res.status(400).json({
      error: 'TERMS_NOT_ACCEPTED',
      message: 'Please accept the Terms and Privacy Policy.'
    });
  }

  let uid: string | null = null;

  try {
    const user = await auth.createUser({
      email,
      password,
      displayName: `${firstName} ${lastName}`,
      emailVerified: false,
      disabled: true
    });

    uid = user.uid;

    const code = createCode();
    const salt = randomBytes(16).toString('hex');
    const now = Date.now();

    await db.collection(OTP_COLLECTION).doc(emailId(email)).set({
      uid,
      email,
      firstName,
      lastName,
      codeHash: hashCode(code, salt),
      salt,
      expiresAt: now + OTP_EXPIRY_MS,
      nextResendAt: now + RESEND_COOLDOWN_MS,
      attempts: 0,
      resendCount: 0,
      verified: false,
      termsAccepted: true,
      termsVersion: String(req.body?.termsVersion || ''),
      createdAt: now
    });

    await sendCode(email, firstName, code);

    return res.status(200).json({
      success: true,
      message: 'Verification code sent to your email.',
      email,
      expiresIn: 600,
      resendAfter: 60
    });

  } catch (error: any) {
    console.error('Registration start error:', error?.message || error);

    if (uid) {
      try {
        await db.collection(OTP_COLLECTION).doc(emailId(email)).delete();
        await auth.deleteUser(uid);
      } catch (cleanupError) {
        console.error('Registration cleanup error:', cleanupError);
      }
    }

    if (
      error?.code === 'auth/email-already-exists' ||
      error?.code === 'auth/email-already-in-use'
    ) {
      return res.status(409).json({
        error: 'EMAIL_ALREADY_EXISTS',
        message: 'Email already exists. Please sign in.'
      });
    }

    return res.status(500).json({
      error: 'REGISTRATION_FAILED',
      message: 'We could not send your verification code. Please try again.'
    });
  }
}

registrationRouter.post('/register/start', startRegistration);

// Compatibility: /register also starts email verification.
registrationRouter.post('/register', startRegistration);


// VERIFY EMAIL CODE
registrationRouter.post('/register/verify', async (req, res) => {
  const email =
    typeof req.body?.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

  const code =
    typeof req.body?.code === 'string'
      ? req.body.code.trim()
      : '';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      error: 'INVALID_EMAIL',
      message: 'Enter a valid email address.'
    });
  }

  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({
      error: 'INVALID_CODE',
      message: 'Enter the 6-digit verification code.'
    });
  }

  const ref = db.collection(OTP_COLLECTION).doc(emailId(email));

  try {
    const result = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) {
        throw new Error('CODE_NOT_FOUND');
      }

      const data = snapshot.data()!;

      if (data.verified === true) {
        return data;
      }

      if (Date.now() > data.expiresAt) {
        throw new Error('CODE_EXPIRED');
      }

      if (data.attempts >= MAX_ATTEMPTS) {
        throw new Error('TOO_MANY_ATTEMPTS');
      }

      const submittedHash = hashCode(code, data.salt);

      if (!safeEqual(submittedHash, data.codeHash)) {
        transaction.update(ref, {
          attempts: data.attempts + 1
        });

        throw new Error('WRONG_CODE');
      }

      transaction.update(ref, {
        verified: true,
        verifiedAt: Date.now()
      });

      return data;
    });

    await auth.updateUser(result.uid, {
      emailVerified: true,
      disabled: false
    });

    await db.collection('users').doc(result.uid).set({
      uid: result.uid,
      firstName: result.firstName,
      lastName: result.lastName,
      displayName: `${result.firstName} ${result.lastName}`,
      email: result.email,
      role: 'user',
      createdAt: Date.now(),
      termsAccepted: true,
      privacyPolicyAccepted: true,
      termsVersion: result.termsVersion || '',
      termsAcceptedAt: Date.now()
    }, { merge: true });

    await ref.delete();

    return res.status(200).json({
      success: true,
      message: 'Email verified successfully. You can now sign in.',
      email
    });

  } catch (error: any) {
    const reason = error?.message;

    if (reason === 'CODE_NOT_FOUND') {
      return res.status(404).json({
        error: 'CODE_NOT_FOUND',
        message: 'No pending registration was found. Please register again.'
      });
    }

    if (reason === 'CODE_EXPIRED') {
      return res.status(400).json({
        error: 'CODE_EXPIRED',
        message: 'Your verification code has expired. Request a new code.'
      });
    }

    if (reason === 'TOO_MANY_ATTEMPTS') {
      return res.status(429).json({
        error: 'TOO_MANY_ATTEMPTS',
        message: 'Too many incorrect codes. Request a new code.'
      });
    }

    if (reason === 'WRONG_CODE') {
      return res.status(400).json({
        error: 'WRONG_CODE',
        message: 'Incorrect verification code. Please try again.'
      });
    }

    console.error('Email verification error:', error?.message || error);

    return res.status(500).json({
      error: 'VERIFICATION_FAILED',
      message: 'Verification could not be completed. Please try again.'
    });
  }
});


// RESEND EMAIL CODE
registrationRouter.post('/register/resend', async (req, res) => {
  const email =
    typeof req.body?.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      error: 'INVALID_EMAIL',
      message: 'Enter a valid email address.'
    });
  }

  const ref = db.collection(OTP_COLLECTION).doc(emailId(email));

  try {
    const data = await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(ref);

      if (!snapshot.exists) {
        throw new Error('CODE_NOT_FOUND');
      }

      const oldData = snapshot.data()!;

      if (oldData.verified === true) {
        throw new Error('ALREADY_VERIFIED');
      }

      if (Date.now() < oldData.nextResendAt) {
        throw new Error('RESEND_WAIT');
      }

      if (oldData.resendCount >= MAX_RESENDS) {
        throw new Error('RESEND_LIMIT');
      }

      const code = createCode();
      const salt = randomBytes(16).toString('hex');
      const now = Date.now();

      transaction.update(ref, {
        codeHash: hashCode(code, salt),
        salt,
        expiresAt: now + OTP_EXPIRY_MS,
        nextResendAt: now + RESEND_COOLDOWN_MS,
        attempts: 0,
        resendCount: oldData.resendCount + 1
      });

      return {
        code,
        firstName: oldData.firstName
      };
    });

    await sendCode(email, data.firstName, data.code);

    return res.status(200).json({
      success: true,
      message: 'A new verification code has been sent.',
      resendAfter: 60,
      expiresIn: 600
    });

  } catch (error: any) {
    const reason = error?.message;

    if (reason === 'CODE_NOT_FOUND') {
      return res.status(404).json({
        error: 'CODE_NOT_FOUND',
        message: 'No pending registration was found. Please register again.'
      });
    }

    if (reason === 'ALREADY_VERIFIED') {
      return res.status(400).json({
        error: 'ALREADY_VERIFIED',
        message: 'This email has already been verified. Please sign in.'
      });
    }

    if (reason === 'RESEND_WAIT') {
      return res.status(429).json({
        error: 'RESEND_WAIT',
        message: 'Please wait before requesting another code.'
      });
    }

    if (reason === 'RESEND_LIMIT') {
      return res.status(429).json({
        error: 'RESEND_LIMIT',
        message: 'You have reached the resend limit. Please try again later.'
      });
    }

    console.error('Resend code error:', error?.message || error);

    return res.status(500).json({
      error: 'RESEND_FAILED',
      message: 'We could not resend your code. Please try again.'
    });
  }
});
