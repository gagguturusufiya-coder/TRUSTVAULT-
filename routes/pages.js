const express = require('express');
const Document = require('../models/Document');
const Share = require('../models/Share');
const User = require('../models/User');
const { AuditLog } = require('../models/AuditLog');
const { requireAuth } = require('../middleware/auth');
const { getEnv } = require('../config/env');
const { enrichUsersForLogs } = require('./docs');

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
      const rawOwned = await Document.findByOwner(req.user.id);

      let totalOutgoingShares = 0;
      const ownedDocs = await Promise.all(
        rawOwned.map(async (d) => {
          const activeShares = await Share.findActiveByDocument(d.id);
          totalOutgoingShares += activeShares.length;
          const shares = (
            await Promise.all(
              activeShares.map(async (s) => {
                const u = await User.findById(s.userId);
                if (!u) return null;
                return {
                  user: { id: u.id, _id: u.id, username: u.username, email: u.email },
                  permission: s.permission,
                };
              })
            )
          ).filter(Boolean);
          return { ...d, shares };
        })
      );

      const incomingShares = await Share.findActiveByUser(req.user.id);
      const sharedDocs = (
        await Promise.all(
          incomingShares.map(async (s) => {
            const doc = await Document.findById(s.documentId);
            if (!doc) return null;
            return { ...doc, permission: s.permission };
          })
        )
      ).filter(Boolean);

      const recentLogs =
        req.user.role === 'admin'
          ? await AuditLog.findRecent(200)
          : await AuditLog.findByDocIds(
              rawOwned.map((d) => d.id),
              200
            );

      return res.render('dashboard', {
        currentUser: req.user,
        csrfToken: req.session.csrfToken,
        ownedDocs,
        sharedDocs,
        stats: {
          totalDocuments: ownedDocs.length,
          sharedDocuments: totalOutgoingShares,
          receivedDocuments: sharedDocs.length,
          recentActivities: recentLogs.length,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/audit', requireAuth, async (req, res, next) => {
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
