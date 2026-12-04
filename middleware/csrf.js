const crypto = require('crypto');

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Session-backed synchronizer-token CSRF protection.
 * Ensures every session has a secret token and validates it with timingSafeEqual
 * on all state-changing requests (POST, PUT, PATCH, DELETE).
 */
function ensureCsrfToken(req, res, next) {
  if (req.session && !req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  }
  if (req.session) {
    res.locals.csrfToken = req.session.csrfToken;
  }
  next();
}

function csrfProtection(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const sessionToken = req.session && req.session.csrfToken;
  const providedToken =
    req.get('x-csrf-token') ||
    (req.body && typeof req.body._csrf === 'string' ? req.body._csrf : null);

  if (!sessionToken || !providedToken) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token' });
  }

  const expectedBuf = Buffer.from(sessionToken, 'utf8');
  const providedBuf = Buffer.from(providedToken, 'utf8');

  if (
    expectedBuf.length !== providedBuf.length ||
    !crypto.timingSafeEqual(expectedBuf, providedBuf)
  ) {
    return res.status(403).json({ error: 'Invalid or missing CSRF token' });
  }

  return next();
}

module.exports = {
  ensureCsrfToken,
  csrfProtection,
};
