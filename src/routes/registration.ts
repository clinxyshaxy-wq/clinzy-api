
import { Router } from 'express';
import { auth, db } from '../firebase';
import { FieldValue } from 'firebase-admin/firestore';

export const registrationRouter = Router();

const USERS = 'users';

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
| REGISTER WITHOUT EMAIL VERIFICATION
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
    return sendError(res, 400, 'INVALID_FIRST_NAME', 'Enter a valid first name.');
  }

  if (!lastName || lastName.length > 50) {
    return sendError(res, 400, 'INVALID_LAST_NAME', 'Enter a valid last name.');
  }

  if (!validEmail(email)) {
    return sendError(res, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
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

  let createdUid: string | null = null;

  try {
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
      emailVerified: true,
      disabled: false
    });

    createdUid = user.uid;

    await db.collection(USERS).doc(user.uid).set({
      uid: user.uid,
      firstName,
      lastName,
      displayName,
      email,
      role: 'user',
      termsAccepted: true,
      termsVersion,
      termsAcceptedAt: FieldValue.serverTimestamp(),
      emailVerified: true,
      createdAt: FieldValue.serverTimestamp()
    });

    return res.status(201).json({
      success: true,
      pending: false,
      message: 'Account created successfully. You can now sign in.',
      uid: user.uid,
      email
    });

  } catch (error: any) {
    console.error('Registration failed:', error?.code || 'UNKNOWN');

    if (createdUid) {
      try {
        await auth.deleteUser(createdUid);
      } catch {
        // Account cleanup can be handled separately if necessary.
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
