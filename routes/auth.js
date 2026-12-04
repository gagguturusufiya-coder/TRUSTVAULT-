const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcrypt');
const passport = require('passport');
const { z } = require('zod');
const User = require('../models/User');
const { BCRYPT_ROUNDS } = require('../config/seedAdmin');
const { requireAuth } = require('../middleware/auth');
const { csrfProtection } = require('../middleware/csrf');
const { createAuthLimiter } = require('../middleware/rateLimit');
const { getEnv } = require('../config/env');
const { recordAudit, getClientIp } = require('../services/auditService');

// Pre-computed dummy hash for constant-time login failure when user does not exist.
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO6rV6sT9E0w4G0Y2n1yV2yN7N8x0z7iG';

const signupSchema = z.object({
  username: z
    .string()
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(50, 'Username must be at most 50 characters')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Username may only contain letters, numbers, - and _'),
  email: z.string().trim().email('Valid email is required'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128, 'Password must be at most 128 characters'),
});

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required').max(128),
});

/**
 * Regenerate the session ID on authentication to prevent session fixation,
 * and issue a fresh CSRF token bound to the new session.
 */
function establishAuthenticatedSession(req, user) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = user._id.toString();
      req.session.role = user.role;
      req.session.csrfToken = crypto.randomBytes(32).toString('hex');
      req.session.save((saveErr) => {
        if (saveErr) return reject(saveErr);
        resolve();
      });
    });
  });
}

function serializeUser(user) {
  return {
    id: user._id.toString(),
    username: user.username,
    email: user.email,
    role: user.role,
  };
}

function createAuthRouter() {
  const router = express.Router();
  const authLimiter = createAuthLimiter();

  router.get('/csrf', (req, res) => {
    res.json({ csrfToken: req.session.csrfToken });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: serializeUser(req.user) });
  });

  router.post('/signup', authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const username = parsed.data.username.toLowerCase();
      const email = parsed.data.email.toLowerCase();
      const { password } = parsed.data;

      const existing = await User.findOne({ $or: [{ email }, { username }] });
      if (existing) {
        return res.status(409).json({ error: 'An account with that email or username already exists' });
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

      // Explicitly force role='user'; ignore any role/ownerId supplied in req.body.
      const user = await User.create({
        username,
        email,
        passwordHash,
        authProvider: 'local',
        role: 'user',
      });

      await establishAuthenticatedSession(req, user);
      return res.status(201).json({ user: serializeUser(user) });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/login', authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Valid email and password are required' });
      }

      const email = parsed.data.email.toLowerCase();
      const { password } = parsed.data;

      const user = await User.findOne({ email });
      const hashToCheck = user && user.passwordHash ? user.passwordHash : DUMMY_BCRYPT_HASH;
      const passwordMatches = await bcrypt.compare(password, hashToCheck);

      // Generic error prevents user enumeration and hides whether account is Google-only.
      if (!user || !user.passwordHash || !passwordMatches) {
        await recordAudit({
          actor: user ? user._id : null,
          action: 'denied',
          ip: getClientIp(req),
        });
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      await establishAuthenticatedSession(req, user);
      await recordAudit({
        actor: user._id,
        action: 'login',
        ip: getClientIp(req),
      });
      return res.status(200).json({ user: serializeUser(user) });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/logout', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      await recordAudit({
        actor: req.user._id,
        action: 'logout',
        ip: getClientIp(req),
      });
      req.session.destroy((err) => {
        if (err) return next(err);
        res.clearCookie('trustvault.sid');
        return res.status(200).json({ message: 'Logged out' });
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/google', (req, res, next) => {
    const env = getEnv();
    if (!env.googleOAuthEnabled) {
      return res.status(503).json({ error: 'Google OAuth is not configured' });
    }
    return passport.authenticate('google', {
      scope: ['profile', 'email'],
      session: false,
    })(req, res, next);
  });

  router.get('/google/callback', (req, res, next) => {
    const env = getEnv();
    if (!env.googleOAuthEnabled) {
      return res.status(503).json({ error: 'Google OAuth is not configured' });
    }

    return passport.authenticate(
      'google',
      { session: false },
      async (err, user) => {
        if (err || !user) {
          return res.status(401).json({ error: 'Google authentication failed' });
        }
        try {
          await establishAuthenticatedSession(req, user);
          await recordAudit({
            actor: user._id,
            action: 'login',
            ip: getClientIp(req),
          });
          return res.redirect('/dashboard');
        } catch (sessionErr) {
          return next(sessionErr);
        }
      }
    )(req, res, next);
  });

  return router;
}

module.exports = {
  createAuthRouter,
  establishAuthenticatedSession,
};
