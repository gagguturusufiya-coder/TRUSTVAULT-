const rateLimit = require('express-rate-limit');

/**
 * Create a rate limiter for authentication endpoints (login/signup)
 * to mitigate brute-force and credential-stuffing attacks.
 */
function createAuthLimiter(options = {}) {
  return rateLimit({
    windowMs: options.windowMs || 15 * 60 * 1000, // 15 minutes
    max: options.max || 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts. Please try again later.' },
  });
}

/**
 * General API rate limiter to prevent abuse.
 */
function createApiLimiter(options = {}) {
  return rateLimit({
    windowMs: options.windowMs || 15 * 60 * 1000,
    max: options.max || 300,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
  });
}

module.exports = {
  createAuthLimiter,
  createApiLimiter,
};
