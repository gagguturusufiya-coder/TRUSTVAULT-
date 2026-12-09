const express = require('express');
const Document = require('../models/Document');
const Share = require('../models/Share');
const User = require('../models/User');
const { AuditLog } = require('../models/AuditLog');
const { requireAuth } = require('../middleware/auth');
const { getEnv } = require('../config/env');
const { enrichUsersForLogs } = require('./docs');

const ACTIVITY_META = {
  upload: { label: 'Uploaded', desc: 'Uploaded document', badge: 'badge-download' },
  share: { label: 'Shared', desc: 'Shared document access', badge: 'badge-view' },
  view: { label: 'Viewed', desc: 'Viewed document', badge: 'badge-action' },
  download: { label: 'Downloaded', desc: 'Downloaded document', badge: 'badge-view' },
  revoke: { label: 'Access Revoked', desc: 'Revoked user access', badge: 'badge-warning' },
  delete: { label: 'Deleted', desc: 'Deleted document', badge: 'badge-denied' },
  login: { label: 'Signed In', desc: 'Account sign-in', badge: 'badge-action' },
  logout: { label: 'Signed Out', desc: 'Account sign-out', badge: 'badge-action' },
  denied: { label: 'Denied', desc: 'Access denied', badge: 'badge-denied' },
};

async function loadOwnedDocsWithShares(userId) {
  const rawOwned = await Document.findByOwner(userId);
  let totalOutgoingShares = 0;
  const userCache = new Map();

  const ownedDocs = await Promise.all(
    rawOwned.map(async (d) => {
      const activeShares = await Share.findActiveByDocument(d.id);
      totalOutgoingShares += activeShares.length;
      const shares = (
        await Promise.all(
          activeShares.map(async (s) => {
            if (!userCache.has(s.userId)) {
              userCache.set(s.userId, await User.findById(s.userId));
            }
            const u = userCache.get(s.userId);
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

  return { ownedDocs, totalOutgoingShares };
}

async function loadSharedDocsWithOwner(userId) {
  const incomingShares = await Share.findActiveByUser(userId);
  const ownerCache = new Map();

  const sharedDocs = (
    await Promise.all(
      incomingShares.map(async (s) => {
        const doc = await Document.findById(s.documentId);
        if (!doc) return null;
        if (!ownerCache.has(doc.ownerId)) {
          const owner = await User.findById(doc.ownerId);
          ownerCache.set(
            doc.ownerId,
            owner ? `${owner.name || owner.username} (${owner.email})` : 'Owner'
          );
        }
        return {
          ...doc,
          permission: s.permission,
          sharedAt: s.updatedAt,
          ownerLabel: ownerCache.get(doc.ownerId),
        };
      })
    )
  ).filter(Boolean);

  return sharedDocs;
}

async function loadScopedAuditLogs(user, ownedIds) {
  let rawLogs;
  if (user.role === 'admin') {
    rawLogs = await AuditLog.findRecent(200);
  } else {
    const uploadedDocIds = await AuditLog.findUploadDocIdsByActor(user.id);
    const docIds = Array.from(new Set([...ownedIds, ...uploadedDocIds]));
    rawLogs = await AuditLog.findByDocIds(docIds, 200);
  }
  const enriched = await enrichUsersForLogs(rawLogs);
  // Assign gap-free, deterministic 1..N sequence numbers in chronological order
  // so scoped views never show confusing global sequence gaps across pages or filters.
  const chronological = [...enriched].sort(
    (a, b) => new Date(a.timestamp) - new Date(b.timestamp) || a.seq - b.seq
  );
  chronological.forEach((entry, index) => {
    entry.displaySeq = index + 1;
  });
  return enriched.sort(
    (a, b) => new Date(b.timestamp) - new Date(a.timestamp) || b.seq - a.seq
  );
}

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
    const errorMap = {
      oauth_failed: 'Google sign-in failed. Please try again.',
      oauth_lan_unsupported:
        'Google Sign-In requires localhost or a public HTTPS URL (Google OAuth blocks private Wi-Fi IPs). Use Demo Accounts or email/password here, or open the deployed HTTPS URL.',
    };
    const error = errorMap[req.query.error] || null;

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
      const [{ ownedDocs, totalOutgoingShares }, sharedDocs] = await Promise.all([
        loadOwnedDocsWithShares(req.user.id),
        loadSharedDocsWithOwner(req.user.id),
      ]);

      const ownedIds = ownedDocs.map((d) => d.id);
      const logs = await loadScopedAuditLogs(req.user, ownedIds);

      const docNameMap = new Map(ownedDocs.map((d) => [d.id, d.originalName]));
      const recentActivity = await Promise.all(
        logs.slice(0, 8).map(async (log) => {
          const meta = ACTIVITY_META[log.action] || {
            label: log.action,
            desc: log.action,
            badge: 'badge-action',
          };
          let docName = log.documentId ? docNameMap.get(log.documentId) : null;
          if (log.documentId && !docName) {
            const doc = await Document.findById(log.documentId);
            docName = doc ? doc.originalName : `Document (${log.documentId.slice(0, 8)}…)`;
            docNameMap.set(log.documentId, docName);
          }
          return {
            description: meta.desc,
            statusLabel: meta.label,
            badgeClass: meta.badge,
            documentName: docName || '—',
            actorLabel: log.actor ? log.actor.username : 'anonymous',
            timestamp: log.timestamp,
          };
        })
      );

      return res.render('dashboard', {
        currentUser: req.user,
        csrfToken: req.session.csrfToken,
        ownedDocs,
        sharedDocs,
        recentActivity,
        stats: {
          totalDocuments: ownedDocs.length,
          sharedDocuments: totalOutgoingShares,
          receivedDocuments: sharedDocs.length,
          recentActivities: logs.length,
        },
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/documents', requireAuth, async (req, res, next) => {
    try {
      const { ownedDocs } = await loadOwnedDocsWithShares(req.user.id);
      return res.render('documents', {
        currentUser: req.user,
        csrfToken: req.session.csrfToken,
        ownedDocs,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/shared', requireAuth, async (req, res, next) => {
    try {
      const sharedDocs = await loadSharedDocsWithOwner(req.user.id);
      return res.render('shared', {
        currentUser: req.user,
        csrfToken: req.session.csrfToken,
        sharedDocs,
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/audit', requireAuth, async (req, res, next) => {
    try {
      const owned = req.user.role === 'admin' ? [] : await Document.findByOwner(req.user.id);
      const logs = await loadScopedAuditLogs(
        req.user,
        owned.map((d) => d.id)
      );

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
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline');
    return res.render('profile', {
      currentUser: req.user,
      csrfToken: req.session.csrfToken,
    });
  });

  return router;
}

module.exports = { createPagesRouter };
