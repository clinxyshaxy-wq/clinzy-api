
import { Router } from 'express';
import { auth, db } from '../firebase';

export const registrationRouter = Router();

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
      emailVerified: true,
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

    return res.status(201).json({
      success: true,
      message: 'Account created successfully. You can now sign in.',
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
      message: 'Registration failed. Please try again.'
    });
  }
});
