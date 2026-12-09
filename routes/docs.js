const crypto = require('crypto');
const path = require('path');
const express = require('express');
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
  uploadBufferToStorage,
  openDownloadStream,
  deleteFromStorage,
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

async function enrichUsersForLogs(logs) {
  const userCache = new Map();
  const docCache = new Map();

  async function loadUser(id) {
    if (!id) return null;
    if (!userCache.has(id)) {
      const u = await User.findById(id);
      userCache.set(
        id,
        u ? { id: u.id, _id: u.id, name: u.name || u.username, username: u.username, email: u.email } : null
      );
    }
    return userCache.get(id);
  }

  async function loadDocName(docId) {
    if (!docId) return null;
    if (!docCache.has(docId)) {
      const doc = await Document.findById(docId);
      docCache.set(docId, doc ? doc.originalName : 'Document deleted');
    }
    return docCache.get(docId);
  }

  return Promise.all(
    logs.map(async (l) => ({
      ...l,
      actor: await loadUser(l.actor),
      targetUser: await loadUser(l.targetUser),
      documentName: await loadDocName(l.documentId),
    }))
  );
}

/**
 * Stream a document from private Firebase Storage after running the centralized authorize() gate.
 */
async function handleDocumentStream(req, res, next, action) {
  try {
    if (!Document.isValidId(req.params.id)) {
      return res.status(404).json({ error: 'Document not found' });
    }

    const doc = await Document.findById(req.params.id);
    const decision = await authorize(req.user, doc, action);

    if (!decision.allowed) {
      await recordAudit({
        actor: req.user.id,
        action: 'denied',
        documentId: doc ? doc.id : null,
        ip: getClientIp(req),
      });
      return res
        .status(decision.status)
        .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
    }

    await recordAudit({
      actor: req.user.id,
      action,
      documentId: doc.id,
      ip: getClientIp(req),
    });

    const disposition = action === 'view' ? 'inline' : 'attachment';
    const encodedName = encodeURIComponent(doc.originalName).replace(/['()]/g, escape).replace(/\*/g, '%2A');
    res.setHeader('Content-Type', doc.mimeType);
    res.setHeader(
      'Content-Disposition',
      `${disposition}; filename="${doc.originalName}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');

    const stream = openDownloadStream(doc.storagePath);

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

  async function buildSharedList(userId) {
    const shares = await Share.findActiveByUser(userId);
    const results = await Promise.all(
      shares.map(async (s) => {
        const doc = await Document.findById(s.documentId);
        if (!doc) return null;
        return {
          ...Document.toPublicJSON(doc),
          permission: s.permission,
          sharedAt: s.updatedAt,
        };
      })
    );
    return results.filter(Boolean);
  }

  // List documents owned by the caller and documents shared with the caller.
  router.get('/', requireAuth, async (req, res, next) => {
    try {
      const owned = await Document.findByOwner(req.user.id);
      const shared = await buildSharedList(req.user.id);
      return res.json({
        owned: owned.map(Document.toPublicJSON),
        shared,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/mine', requireAuth, async (req, res, next) => {
    try {
      const owned = await Document.findByOwner(req.user.id);
      return res.json({ documents: owned.map(Document.toPublicJSON) });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/shared', requireAuth, async (req, res, next) => {
    try {
      const documents = await buildSharedList(req.user.id);
      return res.json({ documents });
    } catch (err) {
      return next(err);
    }
  });

  // Upload a private document into Firebase Storage.
  async function handleUpload(req, res, next) {
    let storagePath = null;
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

      storagePath = await uploadBufferToStorage({
        buffer: req.file.buffer,
        storedName,
        contentType: mimeType,
        metadata: { ownerId: req.user.id },
      });

      // Always derive ownerId from the authenticated session, never req.body.
      const doc = await Document.create({
        ownerId: req.user.id,
        originalName: safeName,
        storedName,
        storagePath,
        mimeType,
        size: req.file.size,
      });

      try {
        await recordAudit({
          actor: req.user.id,
          action: 'upload',
          documentId: doc.id,
          ip: getClientIp(req),
        });
      } catch (auditErr) {
        await Document.deleteById(doc.id).catch(() => {});
        throw auditErr;
      }

      return res.status(201).json({ document: Document.toPublicJSON(doc) });
    } catch (err) {
      if (storagePath) {
        await deleteFromStorage(storagePath).catch(() => {});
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
      if (!Document.isValidId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'share');
      if (!decision.allowed) {
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const rawShares = await Share.findActiveByDocument(doc.id);
      const shares = await Promise.all(
        rawShares.map(async (s) => {
          const u = await User.findById(s.userId);
          return {
            ...Share.toPublicJSON(s),
            userId: u
              ? { id: u.id, _id: u.id, name: u.name || u.username, username: u.username, email: u.email }
              : s.userId,
          };
        })
      );

      return res.json({ shares });
    } catch (err) {
      return next(err);
    }
  });

  // Return audit history for a single document (owner or admin only).
  router.get('/:id/audit', requireAuth, async (req, res, next) => {
    try {
      if (!Document.isValidId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'share');
      if (!decision.allowed) {
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const rawLogs = await AuditLog.findByDocumentId(doc.id, 200);
      const logs = await enrichUsersForLogs(rawLogs);
      return res.json({ logs });
    } catch (err) {
      return next(err);
    }
  });

  // Share or update share permission for one target user.
  router.post('/:id/share', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      if (!Document.isValidId(req.params.id)) {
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
          actor: req.user.id,
          action: 'denied',
          documentId: doc ? doc.id : null,
          ip: getClientIp(req),
        });
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const lookup = (parsed.data.identifier || parsed.data.email || parsed.data.username)
        .trim()
        .toLowerCase();

      const targetUser = await User.findByIdentifier(lookup);
      if (!targetUser) {
        return res.status(404).json({
          error: 'Recipient not found. The user must register a TrustVault account first.',
        });
      }

      if (targetUser.id === doc.ownerId) {
        return res.status(400).json({ error: 'Cannot share a document with its owner' });
      }

      const share = await Share.upsertActive({
        documentId: doc.id,
        userId: targetUser.id,
        permission: parsed.data.permission,
        grantedBy: req.user.id,
      });

      await recordAudit({
        actor: req.user.id,
        action: 'share',
        documentId: doc.id,
        targetUser: targetUser.id,
        ip: getClientIp(req),
      });

      return res.status(200).json({ share: Share.toPublicJSON(share) });
    } catch (err) {
      return next(err);
    }
  });

  // Immediately revoke a user's share for a document (marks status='revoked' + revokedAt).
  async function handleRevoke(req, res, next, targetId) {
    try {
      if (!Document.isValidId(req.params.id) || !Document.isValidId(targetId)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'revoke');
      if (!decision.allowed) {
        await recordAudit({
          actor: req.user.id,
          action: 'denied',
          documentId: doc ? doc.id : null,
          ip: getClientIp(req),
        });
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      const revoked = await Share.revoke({ documentId: doc.id, targetId });
      if (!revoked) {
        return res.status(404).json({ error: 'Share not found' });
      }

      await recordAudit({
        actor: req.user.id,
        action: 'revoke',
        documentId: doc.id,
        targetUser: revoked.userId,
        ip: getClientIp(req),
      });

      return res.status(200).json({ message: 'Access revoked' });
    } catch (err) {
      return next(err);
    }
  }

  router.delete('/:id/share/:userId', requireAuth, csrfProtection, (req, res, next) =>
    handleRevoke(req, res, next, req.params.userId)
  );

  router.delete('/:id/shares/:shareId', requireAuth, csrfProtection, (req, res, next) =>
    handleRevoke(req, res, next, req.params.shareId)
  );

  // Delete a document, its shares, and its Firebase Storage object (owner or admin only).
  router.delete('/:id', requireAuth, csrfProtection, async (req, res, next) => {
    try {
      if (!Document.isValidId(req.params.id)) {
        return res.status(404).json({ error: 'Document not found' });
      }

      const doc = await Document.findById(req.params.id);
      const decision = await authorize(req.user, doc, 'delete');
      if (!decision.allowed) {
        await recordAudit({
          actor: req.user.id,
          action: 'denied',
          documentId: doc ? doc.id : null,
          ip: getClientIp(req),
        });
        return res
          .status(decision.status)
          .json({ error: decision.status === 404 ? 'Document not found' : 'Forbidden' });
      }

      await Share.deleteByDocument(doc.id);
      await Document.deleteById(doc.id);
      await deleteFromStorage(doc.storagePath);
      await recordAudit({
        actor: req.user.id,
        action: 'delete',
        documentId: doc.id,
        ip: getClientIp(req),
      });

      return res.status(200).json({ message: 'Document deleted' });
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createDocsRouter, enrichUsersForLogs };
