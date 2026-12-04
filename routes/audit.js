const express = require('express');
const { AuditLog } = require('../models/AuditLog');
const Document = require('../models/Document');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const { verifyAuditChain } = require('../services/auditService');

function createAuditRouter() {
  const router = express.Router();

  // Owners see audit entries for documents they own (including deleted ones they uploaded);
  // Admins see all audit entries.
  router.get('/', requireAuth, async (req, res, next) => {
    try {
      let query = {};

      if (req.user.role !== 'admin') {
        const ownedDocs = await Document.find({ ownerId: req.user._id }).select('_id').lean();
        const uploadedLogs = await AuditLog.find({
          actor: req.user._id,
          action: 'upload',
          documentId: { $ne: null },
        })
          .select('documentId')
          .lean();

        const docIds = [
          ...ownedDocs.map((d) => d._id),
          ...uploadedLogs.map((l) => l.documentId),
        ];

        query = { documentId: { $in: docIds } };
      }

      const logs = await AuditLog.find(query)
        .sort({ seq: -1 })
        .limit(200)
        .populate('actor', 'username email')
        .populate('targetUser', 'username email');

      return res.json({ logs: logs.map((l) => l.toJSON()) });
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
