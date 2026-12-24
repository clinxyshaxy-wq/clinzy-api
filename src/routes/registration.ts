
import { Router } from 'express';
import { randomUUID } from 'crypto';
import { auth, db } from '../firebase';

export const registrationRouter = Router();

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{3,20}$/;

registrationRouter.post('/register', async (req, res) => {
  const email =
    typeof req.body?.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : '';

  const username =
    typeof req.body?.username === 'string'
      ? req.body.username.trim()
      : '';

  const password =
    typeof req.body?.password === 'string'
      ? req.body.password
      : '';

  const normalizedUsername = username.toLowerCase();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return res.status(400).json({
      error: 'INVALID_EMAIL'
    });
  }

  if (!USERNAME_PATTERN.test(username)) {
    return res.status(400).json({
      error: 'INVALID_USERNAME',
      message: 'Username must contain 3–20 letters, numbers or underscores.'
    });
  }

  if (
    password.length < 8 ||
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password) ||
    !/[0-9]/.test(password)
  ) {
    return res.status(400).json({
      error: 'WEAK_PASSWORD',
      message: 'Use at least 8 characters, including uppercase, lowercase and a number.'
    });
  }

  const usernameRef = db
    .collection('usernames')
    .doc(normalizedUsername);

  const reservationId = randomUUID();

  let reserved = false;
  let createdUid: string | null = null;

  try {
    // Reserve the username atomically.
    await db.runTransaction(async transaction => {
      const existing = await transaction.get(usernameRef);

      if (existing.exists) {
        throw new Error('USERNAME_TAKEN');
      }

      transaction.create(usernameRef, {
        username,
        reservationId,
        status: 'pending',
        createdAt: Date.now()
      });
    });

    reserved = true;

    // Create the Firebase customer account.
    const user = await auth.createUser({
      email,
      password,
      displayName: username,
      emailVerified: false,
      disabled: false
    });

    createdUid = user.uid;

    // Activate the username reservation.
    await db.runTransaction(async transaction => {
      const current = await transaction.get(usernameRef);

      if (
        !current.exists ||
        current.data()?.reservationId !== reservationId
      ) {
        throw new Error('USERNAME_RESERVATION_FAILED');
      }

      transaction.update(usernameRef, {
        uid: user.uid,
        status: 'active'
      });
    });

    return res.status(201).json({
      success: true,
      message: 'Account created successfully.',
      uid: user.uid,
      email: user.email,
      username
    });

  } catch (error: any) {
    console.error('Customer registration error:', error);

    // Remove an account if username activation failed.
    if (createdUid) {
      try {
        await auth.deleteUser(createdUid);
      } catch (deleteError) {
        console.error('Account cleanup error:', deleteError);
      }
    }

    // Release only this request's username reservation.
    if (reserved) {
      try {
        await db.runTransaction(async transaction => {
          const current = await transaction.get(usernameRef);

          if (
            current.exists &&
            current.data()?.reservationId === reservationId
          ) {
            transaction.delete(usernameRef);
          }
        });
      } catch (cleanupError) {
        console.error('Username cleanup error:', cleanupError);
      }
    }

    if (
      error?.message === 'USERNAME_TAKEN' ||
      error?.code === 6 ||
      error?.code === 'already-exists'
    ) {
      return res.status(409).json({
        error: 'USERNAME_TAKEN',
        message: 'This username is already taken.'
      });
    }

    // Reject emails that are already registered.
    if (error?.code === 'auth/email-already-exists') {
      return res.status(409).json({
        error: 'EMAIL_ALREADY_EXISTS',
        message: 'This email address is already registered. Please sign in instead.'
      });
    }

    return res.status(500).json({
      error: 'REGISTRATION_FAILED',
      message: 'Registration failed. Please try again.'
    });
  }
});
