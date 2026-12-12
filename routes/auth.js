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
const { sendPasswordResetEmail } = require('../services/emailService');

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

const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
});

const resetPasswordSchema = z.object({
  token: z.string().trim().min(16, 'Invalid or missing reset token').max(256),
  newPassword: z
    .string()
    .min(8, 'New password must be at least 8 characters')
    .max(128, 'New password must be at most 128 characters'),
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

  router.post('/logout-all', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      await recordAudit({
        actor: req.user.id,
        action: 'logout',
        ip: getClientIp(req),
      });
      if (req.sessionStore && typeof req.sessionStore.destroyAllForUser === 'function') {
        await req.sessionStore.destroyAllForUser(req.user.id);
      }
      req.session.destroy((err) => {
        if (err) return next(err);
        res.clearCookie('trustvault.sid');
        return res.status(200).json({ message: 'Logged out from all devices' });
      });
    } catch (err) {
      return next(err);
    }
  });

  router.post('/forgot-password', authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const parsed = forgotPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const email = parsed.data.email.toLowerCase();
      const user = await User.findByEmail(email);

      let resetUrl = null;
      if (user) {
        const rawToken = crypto.randomBytes(32).toString('hex');
        const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        await User.createPasswordReset({
          userId: user.id,
          email,
          tokenHash,
          expiresAt,
        });

        const origin = getRequestOrigin(req);
        resetUrl = `${origin}/login?resetToken=${rawToken}`;

// Send the reset link through Gmail when SMTP is configured.
        const env = getEnv();

        if (env.SMTP_USER && env.SMTP_PASS) {
          try {
            await sendPasswordResetEmail({
              to: email,
              resetUrl,
            });

            console.info('[TrustVault] Password reset email sent.');
          } catch (emailError) {
            // Never log the reset URL, token, or email credentials.
            console.error(
              '[TrustVault] Password reset email delivery failed:',
              emailError.code || 'SMTP_ERROR'
            );
          }
        }
      }

      const payload = {
        message: 'If an account exists for that email, a password reset link has been generated.',
      };
      // In non-production environments (without SMTP), expose the reset link for local testing.
      if (process.env.NODE_ENV !== 'production' && resetUrl) {
        payload.resetUrl = resetUrl;
      }
      return res.status(200).json(payload);
    } catch (err) {
      return next(err);
    }
  });

  router.post('/reset-password', authLimiter, csrfProtection, async (req, res, next) => {
    try {
      const parsed = resetPasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const tokenHash = crypto.createHash('sha256').update(parsed.data.token).digest('hex');
      const resetRecord = await User.findValidPasswordReset(tokenHash);
      if (!resetRecord) {
        return res.status(400).json({ error: 'Password reset link is invalid or has expired.' });
      }

      const passwordHash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS);
      await User.updatePassword(resetRecord.userId, passwordHash);
      await User.markPasswordResetUsed(resetRecord.id);

      await recordAudit({
        actor: resetRecord.userId,
        action: 'password_reset',
        ip: getClientIp(req),
      });

      return res.status(200).json({ message: 'Password has been reset successfully. You can now sign in.' });
    } catch (err) {
      return next(err);
    }
  });

  function getRequestOrigin(req) {
    const proto = (req.get('x-forwarded-proto') || req.protocol || 'http')
      .split(',')[0]
      .trim();
    const host = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim();
    return host ? `${proto}://${host}` : '';
  }

  function isPrivateLanHost(hostHeader) {
    const hostname = (hostHeader || '').split(':')[0].trim().toLowerCase();
    if (!hostname) return false;
    if (hostname.endsWith('.local')) return true;
    if (/^10\./.test(hostname)) return true;
    if (/^192\.168\./.test(hostname)) return true;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(hostname)) return true;
    return false;
  }

  function resolveGoogleCallbackUrl(req, env) {
    const configured = env.GOOGLE_CALLBACK_URL || '/api/auth/google/callback';
    const origin = getRequestOrigin(req);
    if (!origin) return configured;

    if (configured.startsWith('/')) {
      return `${origin}${configured}`;
    }

    const host = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim();
    const isLocalConfigured = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(configured);

    // If accessed over a public HTTPS host (Render, tunnel, custom domain), always callback to the same origin.
    if (origin.startsWith('https://') && isLocalConfigured) {
      return `${origin}/api/auth/google/callback`;
    }
    if (host && !isPrivateLanHost(host) && isLocalConfigured) {
      return `${origin}/api/auth/google/callback`;
    }
    return configured;
  }

  router.get('/google', (req, res, next) => {
    const env = getEnv();
    if (!env.googleOAuthEnabled) {
      return res.status(503).json({ error: 'Google OAuth is not configured' });
    }
    const host = (req.get('x-forwarded-host') || req.get('host') || '')
      .split(',')[0]
      .trim();
    const isLocalConfigured = /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(
      env.GOOGLE_CALLBACK_URL || ''
    );
    if (isPrivateLanHost(host) && isLocalConfigured) {
      return res.redirect('/login?error=oauth_lan_unsupported');
    }

    const callbackURL = resolveGoogleCallbackUrl(req, env);
    return passport.authenticate('google', {
      scope: ['profile', 'email'],
      session: false,
      callbackURL,
    })(req, res, next);
  });

  router.get('/google/callback', (req, res, next) => {
    const env = getEnv();
    if (!env.googleOAuthEnabled) {
      return res.status(503).json({ error: 'Google OAuth is not configured' });
    }

    const callbackURL = resolveGoogleCallbackUrl(req, env);
    return passport.authenticate(
      'google',
      { session: false, callbackURL },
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
