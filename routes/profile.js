const crypto = require('crypto');
const path = require('path');
const express = require('express');
const bcrypt = require('bcrypt');
const multer = require('multer');
const { z } = require('zod');
const User = require('../models/User');
const { BCRYPT_ROUNDS } = require('../config/seedAdmin');
const { requireAuth } = require('../middleware/auth');
const { csrfProtection } = require('../middleware/csrf');
const { AppError } = require('../middleware/errorHandler');
const { recordAudit, getClientIp } = require('../services/auditService');
const {
  uploadBufferToStorage,
  openDownloadStream,
  deleteFromStorage,
} = require('../services/storageService');

const MAX_AVATAR_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_AVATAR_TYPES = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const updateProfileSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Full name must be at least 2 characters')
    .max(100, 'Full name must be at most 100 characters'),
  username: z
    .string()
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(50, 'Username must be at most 50 characters')
    .regex(/^[a-zA-Z0-9_-]+$/, 'Username may only contain letters, numbers, - and _'),
});

/**
 * Verify actual image magic bytes so renamed non-image files (e.g. HTML/JS) are rejected.
 */
function hasValidImageMagicBytes(buffer, expectedMime) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return false;

  if (expectedMime === 'image/png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }

  if (expectedMime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (expectedMime === 'image/webp') {
    return (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }

  return false;
}

function createAvatarUploadMiddleware() {
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: MAX_AVATAR_BYTES,
      files: 1,
    },
    fileFilter(req, file, cb) {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const expectedMime = ALLOWED_AVATAR_TYPES[ext];
      const normalizedMime = (file.mimetype || '').split(';')[0].trim().toLowerCase();
      if (!expectedMime || expectedMime !== normalizedMime) {
        return cb(
          new AppError(400, 'Unsupported image format. Allowed: PNG, JPG, JPEG, WEBP')
        );
      }
      return cb(null, true);
    },
  }).single('avatar');
}

function createProfileRouter() {
  const router = express.Router();
  const uploadAvatar = createAvatarUploadMiddleware();

  router.get('/', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  // Update only the authenticated user's own name and username.
  router.put('/', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      const parsed = updateProfileSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const username = parsed.data.username.toLowerCase();
      const name = parsed.data.name;

      const existing = await User.findByUsername(username);
      if (existing && existing.id !== req.user.id) {
        return res.status(409).json({ error: 'That username is already taken' });
      }

      const updated = await User.updateProfile(req.user.id, { name, username });
      await recordAudit({
        actor: req.user.id,
        action: 'profile_update',
        ip: getClientIp(req),
      });

      return res.json({ user: User.toPublicJSON(updated) });
    } catch (err) {
      return next(err);
    }
  });

  const changePasswordSchema = z.object({
    currentPassword: z.string().max(128).optional().default(''),
    newPassword: z
      .string()
      .min(8, 'New password must be at least 8 characters')
      .max(128, 'New password must be at most 128 characters'),
  });

  // Update the authenticated user's password after verifying their current password.
  router.put('/password', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      const parsed = changePasswordSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const fullUser = await User.findById(req.user.id);
      if (!fullUser) {
        return res.status(404).json({ error: 'User not found' });
      }

      if (fullUser.passwordHash) {
        if (!parsed.data.currentPassword) {
          return res.status(400).json({ error: 'Current password is required' });
        }
        const matches = await bcrypt.compare(parsed.data.currentPassword, fullUser.passwordHash);
        if (!matches) {
          return res.status(401).json({ error: 'Current password is incorrect' });
        }
        if (parsed.data.currentPassword === parsed.data.newPassword) {
          return res.status(400).json({ error: 'New password must be different from current password' });
        }
      }

      const newHash = await bcrypt.hash(parsed.data.newPassword, BCRYPT_ROUNDS);
      await User.updatePassword(req.user.id, newHash);

      await recordAudit({
        actor: req.user.id,
        action: 'password_change',
        ip: getClientIp(req),
      });

      return res.status(200).json({ message: 'Password updated successfully.' });
    } catch (err) {
      return next(err);
    }
  });

  const updateSettingsSchema = z.object({
    notifications: z.object({
      documentUpload: z.boolean(),
      documentSharing: z.boolean(),
      documentAccess: z.boolean(),
      securityAlerts: z.boolean(),
    }),
    appearance: z.enum(['light', 'dark', 'system']),
  });

  // Save user notification and appearance preferences in Firestore.
  router.put('/settings', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      const parsed = updateSettingsSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }
      const updated = await User.updateSettings(req.user.id, parsed.data);
      const pub = User.toPublicJSON(updated);
      return res.status(200).json({
        message: 'Settings saved successfully.',
        settings: pub.settings,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Reset user preferences back to defaults.
  router.post('/settings/reset', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      const updated = await User.updateSettings(req.user.id, User.DEFAULT_SETTINGS);
      const pub = User.toPublicJSON(updated);
      return res.status(200).json({
        message: 'Settings reset to default.',
        settings: pub.settings,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Upload and validate profile picture (max 5 MB, magic-byte verified).
  router.post('/avatar', requireAuth, csrfProtection, uploadAvatar, async (req, res, next) => {
    let newStoragePath = null;
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No image file uploaded' });
      }
      if (req.file.size === 0) {
        return res.status(400).json({ error: 'Uploaded image is empty' });
      }

      const ext = path.extname(req.file.originalname || '').toLowerCase();
      const mimeType = ALLOWED_AVATAR_TYPES[ext];
      if (!mimeType || !hasValidImageMagicBytes(req.file.buffer, mimeType)) {
        return res.status(400).json({ error: 'Invalid or corrupted image file content' });
      }

      const currentUser = await User.findById(req.user.id);
      const oldAvatarPath = currentUser ? currentUser.avatarPath : null;
      const safeExt = ext === '.jpeg' ? '.jpg' : ext;
      const storedName = `avatar-${req.user.id}-${crypto.randomUUID()}${safeExt}`;

      newStoragePath = await uploadBufferToStorage({
        buffer: req.file.buffer,
        storedName,
        contentType: mimeType,
        metadata: { userId: req.user.id, kind: 'avatar' },
      });

      const updated = await User.updateAvatar(req.user.id, {
        avatarPath: newStoragePath,
        avatarMimeType: mimeType,
      });

      if (oldAvatarPath && oldAvatarPath !== newStoragePath) {
        await deleteFromStorage(oldAvatarPath).catch(() => {});
      }

      await recordAudit({
        actor: req.user.id,
        action: 'avatar_update',
        ip: getClientIp(req),
      });

      return res.json({ user: User.toPublicJSON(updated) });
    } catch (err) {
      if (newStoragePath) {
        await deleteFromStorage(newStoragePath).catch(() => {});
      }
      return next(err);
    }
  });

  // Serve the authenticated user's own avatar securely without exposing storage paths.
  router.get('/avatar', requireAuth, async (req, res, next) => {
    try {
      const fullUser = await User.findById(req.user.id);
      if (!fullUser || !fullUser.avatarPath) {
        return res.status(404).json({ error: 'Avatar not found' });
      }

      res.setHeader('Content-Type', fullUser.avatarMimeType || 'image/png');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=300');

      const stream = openDownloadStream(fullUser.avatarPath);
      res.on('close', () => {
        if (!stream.destroyed) stream.destroy();
      });
      stream.on('error', (err) => {
        if (!res.headersSent) return next(err);
        return res.destroy(err);
      });
      return stream.pipe(res);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createProfileRouter, MAX_AVATAR_BYTES };
