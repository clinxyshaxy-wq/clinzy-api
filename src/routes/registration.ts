
import { Router } from 'express';
import { auth, db } from '../firebase';
import nodemailer from 'nodemailer';
import { createHash, randomInt, timingSafeEqual } from 'crypto';

export const registrationRouter = Router();

const OTP_COLLECTION = 'emailVerificationCodes';
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_ATTEMPTS = 5;

const transporter = nodemailer.createTransport({
  host: 'smtp.gmail.com',
  port: 465,
  secure: true,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  }
});

function hashCode(uid: string, code: string): string {
  return createHash('sha256')
    .update(`${uid}:${code}`)
    .digest('hex');
}

function safeCompare(a: string, b: string): boolean {
  const first = Buffer.from(a, 'hex');
  const second = Buffer.from(b, 'hex');

  return first.length === second.length &&
    timingSafeEqual(first, second);
}

async function sendVerificationCode(
  uid: string,
  email: string,
  firstName: string,
  checkCooldown = false
) {
  const ref = db.collection(OTP_COLLECTION).doc(uid);
  const existing = await ref.get();
  const now = Date.now();

  if (
    checkCooldown &&
    existing.exists &&
    now - Number(existing.data()?.lastSentAt || 0) < RESEND_COOLDOWN_MS
  ) {
    throw new Error('Please wait 60 seconds before requesting another code.');
  }

  const code = String(randomInt(100000, 1000000));

  await ref.set({
    codeHash: hashCode(uid, code),
    expiresAt: now + OTP_EXPIRY_MS,
    attempts: 0,
    lastSentAt: now
  });

  try {
    await transporter.sendMail({
      from: `"CLINZY NUMBERS" <${process.env.SMTP_USER}>`,
      to: email,
      subject: 'Your CLINZY NUMBERS verification code',
      text: `Hello ${firstName}, your verification code is ${code}. It expires in 10 minutes. Do not share this code with anyone.`,
      html: `
        <div style="background:#080b16;padding:35px 15px;font-family:Arial,sans-serif;color:#ffffff">
          <div style="max-width:480px;margin:auto;background:#11182b;border:1px solid #263657;border-radius:18px;padding:30px;text-align:center">
            <h1 style="color:#8b7cff;margin:0 0 10px">CLINZY NUMBERS</h1>
            <h2 style="font-size:21px">Verify your email</h2>
            <p style="color:#c5c9d8">Hello ${firstName}, use the code below to complete your registration.</p>
            <div style="background:#080b16;border:1px solid #4652a0;border-radius:12px;padding:20px;margin:25px 0">
              <div style="font-size:34px;font-weight:bold;letter-spacing:9px;color:#a99cff">${code}</div>
            </div>
            <p style="color:#c5c9d8">This code expires in 10 minutes.</p>
            <p style="font-size:12px;color:#929bb2">Never share your verification code with anyone.</p>
          </div>
        </div>
      `
    });
  } catch (error) {
    await ref.delete();
    throw error;
  }
}

registrationRouter.post('/register', async (req, res) => {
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

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      error: 'INVALID_EMAIL',
      message: 'Enter a valid email address.'
    });
  }

  if (
    password.length < 10 ||
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password) ||
    !/[^A-Za-z0-9]/.test(password)
  ) {
    return res.status(400).json({
      error: 'WEAK_PASSWORD',
      message: 'Password must be at least 10 characters and include uppercase, lowercase, a number and a symbol.'
    });
  }

  let createdUid: string | null = null;

  try {
    const displayName = `${firstName} ${lastName}`;

    const user = await auth.createUser({
      email,
      password,
      displayName,
      emailVerified: false,
      disabled: false
    });

    createdUid = user.uid;

    await db.collection('users').doc(user.uid).set({
      uid: user.uid,
      firstName,
      lastName,
      displayName,
      email,
      role: 'user',
      createdAt: Date.now()
    });

    await sendVerificationCode(user.uid, email, firstName);

    return res.status(201).json({
      success: true,
      message: 'Verification code sent. Check your email.',
      uid: user.uid,
      email,
      firstName,
      lastName,
      displayName
    });

  } catch (error: any) {
    console.error('Customer registration error:', error);

    if (createdUid) {
      try {
        await db.collection('users').doc(createdUid).delete();
        await db.collection(OTP_COLLECTION).doc(createdUid).delete();
        await auth.deleteUser(createdUid);
      } catch (cleanupError) {
        console.error('Account cleanup error:', cleanupError);
      }
    }

    if (error?.code === 'auth/email-already-exists') {
      return res.status(409).json({
        error: 'EMAIL_ALREADY_EXISTS',
        message: 'This email is already registered. Please sign in.'
      });
    }

    return res.status(500).json({
      error: 'REGISTRATION_FAILED',
      message: 'Registration failed or the verification email could not be sent. Please try again.'
    });
  }
});

registrationRouter.post('/verify-email', async (req, res) => {
  const uid = typeof req.body?.uid === 'string' ? req.body.uid : '';
  const code = typeof req.body?.code === 'string' ? req.body.code.trim() : '';

  if (!uid || !/^\d{6}$/.test(code)) {
    return res.status(400).json({
      error: 'INVALID_CODE',
      message: 'Enter the six-digit verification code.'
    });
  }

  try {
    const ref = db.collection(OTP_COLLECTION).doc(uid);
    const snapshot = await ref.get();

    if (!snapshot.exists) {
      return res.status(400).json({
        error: 'CODE_NOT_FOUND',
        message: 'No active verification code was found. Request a new code.'
      });
    }

    const data = snapshot.data()!;
    
    if (Date.now() > Number(data.expiresAt)) {
      await ref.delete();
      return res.status(400).json({
        error: 'CODE_EXPIRED',
        message: 'Your code has expired. Request a new one.'
      });
    }

    if (Number(data.attempts || 0) >= MAX_ATTEMPTS) {
      return res.status(429).json({
        error: 'TOO_MANY_ATTEMPTS',
        message: 'Too many incorrect attempts. Request a new code.'
      });
    }

    const submittedHash = hashCode(uid, code);

    if (!safeCompare(submittedHash, String(data.codeHash))) {
      await ref.update({
        attempts: Number(data.attempts || 0) + 1
      });

      return res.status(400).json({
        error: 'WRONG_CODE',
        message: 'Incorrect verification code. Please try again.'
      });
    }

    await auth.updateUser(uid, { emailVerified: true });
    await ref.delete();

    return res.json({
      success: true,
      message: 'Email verified successfully. You can now sign in.'
    });

  } catch (error) {
    console.error('Email verification error:', error);

    return res.status(500).json({
      error: 'VERIFICATION_FAILED',
      message: 'Could not verify your email. Please try again.'
    });
  }
});

registrationRouter.post('/resend-code', async (req, res) => {
  const uid = typeof req.body?.uid === 'string' ? req.body.uid : '';

  if (!uid) {
    return res.status(400).json({
      error: 'INVALID_USER',
      message: 'User information is missing.'
    });
  }

  try {
    const user = await auth.getUser(uid);

    if (user.emailVerified) {
      return res.status(400).json({
        error: 'ALREADY_VERIFIED',
        message: 'This email is already verified.'
      });
    }

    if (!user.email) {
      return res.status(400).json({
        error: 'EMAIL_NOT_FOUND',
        message: 'No email address is associated with this account.'
      });
    }

    const profile = await db.collection('users').doc(uid).get();
    const firstName = profile.data()?.firstName || 'Customer';

    await sendVerificationCode(uid, user.email, firstName, true);

    return res.json({
      success: true,
      message: 'A new verification code has been sent to your email.'
    });

  } catch (error: any) {
    if (error?.message?.includes('wait 60 seconds')) {
      return res.status(429).json({
        error: 'RESEND_COOLDOWN',
        message: error.message
      });
    }

    console.error('Resend verification error:', error);

    return res.status(500).json({
      error: 'RESEND_FAILED',
      message: 'Could not resend your code. Please try again.'
    });
  }
});
