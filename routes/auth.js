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

const signupSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100).optional(),
    username: z
      .string()
      .trim()
      .min(2, 'Username must be at least 2 characters')
      .max(50, 'Username must be at most 50 characters')
      .regex(/^[a-zA-Z0-9_-]+$/, 'Username may only contain letters, numbers, - and _')
      .optional(),
    email: z.string().trim().email('Valid email is required'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters')
      .max(128, 'Password must be at most 128 characters'),
  })
  .refine((d) => Boolean(d.username || d.name), {
    message: 'Name or username is required',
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
      req.session.userId = user.id;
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
    id: user.id,
    name: user.name || user.username,
    username: user.username,
    email: user.email,
    role: user.role,
  };
}

async function resolveUniqueUsername(preferred) {
  const base =
    preferred
      .replace(/[^a-z0-9_-]/gi, '')
      .toLowerCase()
      .slice(0, 36) || 'user';
  let candidate = base.length >= 2 ? base : `user-${crypto.randomBytes(2).toString('hex')}`;
  const exists = await User.findByUsername(candidate);
  if (exists) {
    candidate = `${base.slice(0, 30)}-${crypto.randomBytes(3).toString('hex')}`;
  }
  return candidate;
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

  async function handleRegister(req, res, next) {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const email = parsed.data.email.toLowerCase();
      const displayName = (parsed.data.name || parsed.data.username).trim();
      const username = parsed.data.username
        ? parsed.data.username.toLowerCase()
        : await resolveUniqueUsername(displayName || email.split('@')[0]);
      const { password } = parsed.data;

      const existingByEmail = await User.findByEmail(email);
      const existingByUsername = await User.findByUsername(username);
      if (existingByEmail || existingByUsername) {
        return res.status(409).json({ error: 'An account with that email or username already exists' });
      }

      const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

      // Explicitly force role='user'; ignore any role/ownerId supplied in req.body.
      const user = await User.create({
        name: displayName,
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
  }

  router.post('/signup', authLimiter, csrfProtection, handleRegister);
  router.post('/register', authLimiter, csrfProtection, handleRegister);

  router.post('/login', authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: 'Valid email and password are required' });
      }

      const email = parsed.data.email.toLowerCase();
      const { password } = parsed.data;

      const user = await User.findByEmail(email);
      const hashToCheck = user && user.passwordHash ? user.passwordHash : DUMMY_BCRYPT_HASH;
      const passwordMatches = await bcrypt.compare(password, hashToCheck);

      // Generic error prevents user enumeration and hides whether account is Google-only.
      if (!user || !user.passwordHash || !passwordMatches) {
        await recordAudit({
          actor: user ? user.id : null,
          action: 'denied',
          ip: getClientIp(req),
        });
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      await establishAuthenticatedSession(req, user);
      await recordAudit({
        actor: user.id,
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
        actor: req.user.id,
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
      async (err, user, info) => {
        if (err || !user) {
          if (process.env.NODE_ENV !== 'test') {
            console.error(
              'Google OAuth failed:',
              err ? err.message : (info && info.message) || 'No user returned'
            );
          }
          await recordAudit({
            actor: null,
            action: 'denied',
            ip: getClientIp(req),
          }).catch(() => {});
          return res.redirect('/login?error=oauth_failed');
        }
        try {
          await establishAuthenticatedSession(req, user);
          await recordAudit({
            actor: user.id,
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
