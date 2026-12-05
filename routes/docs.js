const crypto = require('crypto');
const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const { z } = require('zod');
const Document = require('../models/Document');
const Share = require('../models/Share');
const User = require('../models/User');
const { AuditLog } = require('../models/AuditLog');
const { requireAuth } = require('../middleware/auth');
const { csrfProtection } = require('../middleware/csrf');
const { createUploadMiddleware, sanitizeFilename } = require('../middleware/upload');
const { authorize } = require('../services/policy');
const { recordAudit, getClientIp } = require('../services/auditService');
const {
  uploadBufferToGridFS,
  openDownloadStream,
  deleteFromGridFS,
} = require('../services/storageService');

const shareSchema = z
  .object({
    identifier: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().min(1).max(120).optional(),
    username: z.string().trim().min(1).max(120).optional(),
    permission: z.enum(['view', 'download']),
  })
  .refine((d) => Boolean(d.identifier || d.email || d.username), {
    message: 'Target user email or username is required',
  });

/**
 * Stream a document from GridFS after running the centralized authorize() gate.
 */
async function handleDocumentStream(req, res, next, action) {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const doc = await Document.findById(req.params.id);
    const decision = await authorize(req.user, doc, action);

    if (!decision.allowed) {
      await recordAudit({
        actor: req.user._id,
        action: 'denied',
        documentId: doc ? doc._id : null,
        ip: getClientIp(req),
      });
      return res
        .status(decision.status)
        .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
    }

    await recordAudit({
      actor: req.user._id,
      action,
      documentId: doc._id,
      ip: getClientIp(req),
    });

    const disposition = action === 'view' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${doc.originalName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const stream = openDownloadStream(doc.gridFsId);

    // Ensure GridFS stream is destroyed if the client disconnects early.
    res.on('close', () => {
      if (!stream.destroyed) {
        stream.destroy();
      }
    });

    stream.on('error', (err) => {
      if (!res.headersSent) {
        return next(err);
      }
      return res.destroy(err);
    });

    return stream.pipe(res);
  } catch (err) {
    return next(err);
  }
}

function createDocsRouter() {
  const router = express.Router();
  const uploadSingle = createUploadMiddleware();

  // List documents owned by the caller and documents shared with the caller.
  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const owned = await Document.find({ ownerId: req.user._id }).sort({ createdAt: -1 });
      const shares = await Share.find({ userId: req.user._id, status: { $ne: 'revoked' } })
        .populate('documentId')
        .sort({ updatedAt: -1 });

      const shared = shares
        .filter((s) => s.documentId)
        .map((s) => ({
          ...s.documentId.toJSON(),
          permission: s.permission,
          sharedAt: s.updatedAt,
        }));

      return res.json({
        owned: owned.map((d) => d.toJSON()),
        shared,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/mine', requireAuth, async (req, res, next) => {
    try {
      const owned = await Document.find({ ownerId: req.user._id }).sort({ createdAt: -1 });
      return res.json({ documents: owned.map((d) => d.toJSON()) });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/shared', requireAuth, async (req, res, next) => {
    try {
      const shares = await Share.find({ userId: req.user._id, status: { $ne: 'revoked' } })
        .populate('documentId')
        .sort({ updatedAt: -1 });

      const documents = shares
        .filter((s) => s.documentId)
        .map((s) => ({
          ...s.documentId.toJSON(),
          permission: s.permission,
          sharedAt: s.updatedAt,
        }));

      return res.json({ documents });
    } catch (err) {
      return next(err);
    }
  });

  // Upload a private document into GridFS.
  async function handleUpload(req, res, next) {
    let gridFsId = null;
    try {
      if (!req.file) {
        return res.status(400).json({ error: 'No file uploaded' });
      }
      if (req.file.size === 0) {
        return res.status(400).json({ error: 'Uploaded file is empty' });
      }

      const safeName = sanitizeFilename(req.file.originalname);
      const ext = path.extname(safeName).toLowerCase();
      const storedName = `${crypto.randomUUID()}${ext}`;
      const mimeType = req.file.mimetype.split(';')[0].trim().toLowerCase();

      gridFsId = await uploadBufferToGridFS({
        buffer: req.file.buffer,
        filename: storedName,
        contentType: mimeType,
        metadata: { ownerId: req.user._id.toString() },
      });

      // Always derive ownerId from the authenticated session, never req.body.
      const doc = await Document.create({
        ownerId: req.user._id,
        originalName: safeName,
        storedName,
        mimeType,
        size: req.file.size,
        gridFsId,
      });

      try {
        await recordAudit({
          actor: req.user._id,
          action: 'upload',
          documentId: doc._id,
          ip: getClientIp(req),
        });
      } catch (auditErr) {
        await Document.deleteOne({ _id: doc._id }).catch(() => {});
        throw auditErr;
      }

      return res.status(201).json({ document: doc.toJSON() });
    } catch (err) {
      // Clean up GridFS blob if Document creation failed so no orphaned file remains.
      if (gridFsId) {
        await deleteFromGridFS(gridFsId).catch(() => {});
      }
      return next(err);
    }
  }

  router.post('/', requireAuth, csrfProtection, uploadSingle, handleUpload);
  router.post('/upload', requireAuth, csrfProtection, uploadSingle, handleUpload);

  router.get('/:id/view', requireAuth, (req, res, next) =>
    handleDocumentStream(req, res, next, 'view')
  );

  router.get('/:id/download', requireAuth, (req, res, next) =>
    handleDocumentStream(req, res, next, 'download')
  );

  // List active shares for a document (owner or admin only).
  router.get('/:id/shares', requireAuth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'share');
      if (!decision.allowed) {
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const shares = await Share.find({ documentId: doc._id, status: { $ne: 'revoked' } })
        .populate('userId', 'name username email')
        .sort({ updatedAt: -1 });

      return res.json({ shares: shares.map((s) => s.toJSON()) });
    } catch (err) {
      return next(err);
    }
  });

  // Return audit history for a single document (owner or admin only).
  router.get('/:id/audit', requireAuth, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'share');
      if (!decision.allowed) {
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const logs = await AuditLog.find({ documentId: doc._id })
        .sort({ seq: -1 })
        .limit(200)
        .populate('actor', 'name username email')
        .populate('targetUser', 'name username email');

      return res.json({ logs: logs.map((l) => l.toJSON()) });
    } catch (err) {
      return next(err);
    }
  });

  // Share or update share permission for one target user.
  router.post('/:id/share', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const parsed = shareSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: parsed.error.issues[0].message });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'share');
      if (!decision.allowed) {
        await recordAudit({
          actor: req.user._id,
          action: 'denied',
          documentId: doc ? doc._id : null,
          ip: getClientIp(req),
        });
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const lookup = (parsed.data.identifier || parsed.data.email || parsed.data.username)
        .trim()
        .toLowerCase();

      const targetUser = await User.findOne({
        $or: [{ email: lookup }, { username: lookup }],
      });

      if (!targetUser) {
        return res.status(404).json({ error: 'Target user not found' });
      }

      if (targetUser._id.toString() === doc.ownerId.toString()) {
        return res.status(400).json({ error: 'Cannot share a document with its owner' });
      }

      const share = await Share.findOneAndUpdate(
        { documentId: doc._id, userId: targetUser._id },
        {
          permission: parsed.data.permission,
          grantedBy: req.user._id,
          status: 'active',
          revokedAt: null,
          updatedAt: new Date(),
        },
        { upsert: true, new: true, runValidators: true }
      );

      await recordAudit({
        actor: req.user._id,
        action: 'share',
        documentId: doc._id,
        targetUser: targetUser._id,
        ip: getClientIp(req),
      });

      return res.status(200).json({ share: share.toJSON() });
    } catch (err) {
      return next(err);
    }
  });

  // Immediately revoke a user's share for a document (marks status='revoked' + revokedAt).
  async function handleRevoke(req, res, next, targetId, matchByShareId) {
    try {
      if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(targetId)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'revoke');
      if (!decision.allowed) {
        await recordAudit({
          actor: req.user._id,
          action: 'denied',
          documentId: doc ? doc._id : null,
          ip: getClientIp(req),
        });
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const now = new Date();
      const filter = matchByShareId
        ? {
            documentId: doc._id,
            $or: [{ _id: targetId }, { userId: targetId }],
            status: { $ne: 'revoked' },
          }
        : {
            documentId: doc._id,
            userId: targetId,
            status: { $ne: 'revoked' },
          };

      const revoked = await Share.findOneAndUpdate(
        filter,
        { status: 'revoked', revokedAt: now, updatedAt: now },
        { new: true }
      );

      if (!revoked) {
        return res.status(404).json({ error: 'Share not found' });
      }

      await recordAudit({
        actor: req.user._id,
        action: 'revoke',
        documentId: doc._id,
        targetUser: revoked.userId,
        ip: getClientIp(req),
      });

      return res.status(200).json({ message: 'Access revoked' });
    } catch (err) {
      return next(err);
    }
  }

  router.delete('/:id/share/:userId', requireAuth, csrfProtection, (req, res, next) =>
    handleRevoke(req, res, next, req.params.userId, false)
  );

  router.delete('/:id/shares/:shareId', requireAuth, csrfProtection, (req, res, next) =>
    handleRevoke(req, res, next, req.params.shareId, true)
  );

  // Delete a document, its shares, and its GridFS file (owner or admin only).
  router.delete('/:id', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      if (!mongoose.isValidObjectId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'delete');
      if (!decision.allowed) {
        await recordAudit({
          actor: req.user._id,
          action: 'denied',
          documentId: doc ? doc._id : null,
          ip: getClientIp(req),
        });
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      await Share.deleteMany({ documentId: doc._id });
      await Document.deleteOne({ _id: doc._id });
      await deleteFromGridFS(doc.gridFsId);
      await recordAudit({
        actor: req.user._id,
        action: 'delete',
        documentId: doc._id,
        ip: getClientIp(req),
      });

      return res.status(200).json({ message: 'Document deleted' });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createDocsRouter };
