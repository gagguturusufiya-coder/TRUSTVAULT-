const express = require('express');
const { AuditLog } = require('../models/AuditLog');
const Document = require('../models/Document');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { verifyAuditChain } = require('../services/auditService');
const { enrichUsersForLogs } = require('./docs');

function createAuditRouter() {
  const router = express.Router();

  // Owners see audit entries for documents they own (including deleted ones they uploaded);
  // Admins see all audit entries.
  router.get('/', requireAuth, async (req, res, next) => {
    try {
      let rawLogs;
      if (req.user.role === 'admin') {
        rawLogs = await AuditLog.findRecent(200);
      } else {
        const ownedDocs = await Document.findByOwner(req.user.id);
        const uploadedDocIds = await AuditLog.findUploadDocIdsByActor(req.user.id);
        const docIds = Array.from(
          new Set([...ownedDocs.map((d) => d.id), ...uploadedDocIds])
        );
        rawLogs = await AuditLog.findByDocIds(docIds, 200);
      }

      const logs = await enrichUsersForLogs(rawLogs);
      return res.json({ logs });
    } catch (err) {
      return next(err);
    }
  });

  // Admin-only full chain integrity verification (G5).
  router.get('/verify', requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const result = await verifyAuditChain();
      return res.json(result);
    } catch (err) {
      return next(err);
    }
  });

  return router;
}

module.exports = { createAuditRouter };
