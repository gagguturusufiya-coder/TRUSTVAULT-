const express = require('express');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

/**
 * Create and configure the Express application.
 * Exported as a factory so Supertest can test it without binding a port.
 */
function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
