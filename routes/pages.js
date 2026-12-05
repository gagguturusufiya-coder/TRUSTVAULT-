const express = require('express');
const Document = require('../models/Document');
const Share = require('../models/Share');
const { AuditLog } = require('../models/AuditLog');
const { requireAuth } = require('../middleware/auth');
const { getEnv } = require('../config/env');

function createPagesRouter() {
  const router = express.Router();

  router.get('/', (req, res) => {
    if (req.session && req.session.userId) {
      return res.redirect('/dashboard');
    }
    return res.redirect('/login');
  });

  router.get('/login', (req, res) => {
    if (req.session && req.session.userId) {
      return res.redirect('/dashboard');
    }
    const env = getEnv();
    const error =
      req.query.error === 'oauth_failed'
        ? 'Google sign-in failed. Please try again.'
        : null;

    return res.render('login', {
      csrfToken: req.session.csrfToken,
      googleOAuthEnabled: env.googleOAuthEnabled,
      error,
    });
  });

  router.get('/signup', (req, res) => {
    if (req.session && req.session.userId) {
      return res.redirect('/dashboard');
    }
    const env = getEnv();
    return res.render('signup', {
      csrfToken: req.session.csrfToken,
      googleOAuthEnabled: env.googleOAuthEnabled,
    });
  });

  router.get('/dashboard', requireAuth, async (req, res, next) => {
    try {
      const rawOwned = await Document.find({ ownerId: req.user._id })
        .sort({ createdAt: -1 })
        .lean();

      const ownedIds = rawOwned.map((d) => d._id);
      const docShares = await Share.find({
        documentId: { $in: ownedIds },
        status: { $ne: 'revoked' },
      })
        .populate('userId', 'username email')
        .lean();

      const sharesByDoc = new Map();
      for (const s of docShares) {
        if (!s.userId) continue;
        const key = s.documentId.toString();
        if (!sharesByDoc.has(key)) sharesByDoc.set(key, []);
        sharesByDoc.get(key).push({
          user: s.userId,
          permission: s.permission,
        });
      }

      const ownedDocs = rawOwned.map((d) => ({
        ...d,
        shares: sharesByDoc.get(d._id.toString()) || [],
      }));

      const incomingShares = await Share.find({
        userId: req.user._id,
        status: { $ne: 'revoked' },
      })
        .populate('documentId')
        .sort({ updatedAt: -1 })
        .lean();

      const sharedDocs = incomingShares
        .filter((s) => s.documentId)
        .map((s) => ({
          ...s.documentId,
          permission: s.permission,
        }));

      const recentActivities = await AuditLog.countDocuments({
        $or: [{ actor: req.user._id }, { documentId: { $in: ownedIds } }],
      });

      return res.render('dashboard', {
        currentUser: req.user,
        csrfToken: req.session.csrfToken,
        ownedDocs,
        sharedDocs,
        stats: {
          totalDocuments: ownedDocs.length,
          sharedDocuments: docShares.length,
          receivedDocuments: sharedDocs.length,
          recentActivities,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/audit', requireAuth, async (req, res, next) => {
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
        .populate('targetUser', 'username email')
        .lean();

      return res.render('audit', {
        currentUser: req.user,
        csrfToken: req.session.csrfToken,
        logs,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/profile', requireAuth, (req, res) => {
    return res.render('profile', {
      currentUser: req.user,
      csrfToken: req.session.csrfToken,
    });
  });

  return router;
}

module.exports = { createPagesRouter };
