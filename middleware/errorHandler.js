/**
 * Operational error class for safe, explicit 4xx responses.
 */
class AppError extends Error {
  constructor(statusCode, message) {
    super(message);
    this.statusCode = statusCode;
    this.isOperational = true;
  }
}

function notFoundHandler(req, res) {
  if (req.originalUrl.startsWith('/api/') || req.accepts('json') === 'json') {
    return res.status(404).json({ error: 'Not found' });
  }
  return res.status(404).send('Not found');
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  // Never leak stack traces, database details, or internal errors to clients.
  if (err && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({ error: 'File exceeds maximum allowed size (10 MB)' });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  if (err && err.isOperational && err.statusCode) {
    return res.status(err.statusCode).json({ error: err.message });
  }

  if (process.env.NODE_ENV !== 'test') {
    console.error('Unhandled server error:', err && err.message ? err.message : 'Unknown error');
  }

  return res.status(500).json({ error: 'Internal server error' });
}

module.exports = {
  AppError,
  notFoundHandler,
  errorHandler,
};
