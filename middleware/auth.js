const User = require('../models/User');

/**
 * Require an authenticated session and load the fresh user record from Firestore.
 * Loading from DB on every request ensures role/account changes take effect immediately.
 */
async function requireAuth(req, res, next) {
  try {
    if (!req.session || !req.session.userId) {
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      return res.redirect('/login');
    }

    const user = await User.findById(req.session.userId);
    if (!user) {
      req.session.destroy(() => {});
      if (req.originalUrl.startsWith('/api/')) {
        return res.status(401).json({ error: 'Authentication required' });
      }
      return res.redirect('/login');
    }

    req.user = User.toPublicJSON(user);
    res.locals.currentUser = req.user;
    return next();
  } catch (err) {
    return next(err);
  }
}

/**
 * Require the authenticated user to have the 'admin' role (checked from DB).
 */
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({ error: 'Forbidden' });
  }
  return next();
}

module.exports = {
  requireAuth,
  requireAdmin,
};
