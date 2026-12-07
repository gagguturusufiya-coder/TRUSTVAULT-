const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const cors = require('cors');
const mongoSanitize = require('express-mongo-sanitize');
const passport = require('passport');

const { getEnv } = require('./config/env');
const { configurePassport } = require('./config/passport');
const { FirestoreSessionStore } = require('./services/sessionStore');
const { ensureCsrfToken } = require('./middleware/csrf');
const { createApiLimiter } = require('./middleware/rateLimit');
const { createAuthRouter } = require('./routes/auth');
const { createDocsRouter } = require('./routes/docs');
const { createAuditRouter } = require('./routes/audit');
const { createProfileRouter } = require('./routes/profile');
const { createPagesRouter } = require('./routes/pages');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

/**
 * Create and configure the Express application.
 * Exported as a factory so Supertest can test it without binding a port.
 */
function createApp() {
  const env = getEnv();
  const app = express();

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  app.disable('x-powered-by');
  if (env.isProduction) {
    // Trust reverse proxy (Render/Railway) so secure cookies work behind TLS termination.
    app.set('trust proxy', 1);
  }

  app.use(helmet());
  // Enforce strict origin allowlist when CORS_ORIGIN is configured; never use wildcard with credentials.
  if (env.corsOrigins.length > 0) {
    app.use(
      cors({
        origin(origin, callback) {
          if (!origin || env.corsOrigins.includes(origin)) {
            return callback(null, true);
          }
          return callback(null, false);
        },
        credentials: true,
      })
    );
  }
  // Serve only static UI CSS/JS assets; user documents are never stored on disk.
  app.use(express.static(path.join(__dirname, 'public')));
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false, limit: '1mb' }));

  // Strip dot/dollar operator keys from user input as an extra defense-in-depth layer.
  app.use(mongoSanitize());

  app.use(
    session({
      name: 'trustvault.sid',
      secret: env.SESSION_SECRET,
      resave: false,
      saveUninitialized: false,
      store: new FirestoreSessionStore({ ttlSeconds: 24 * 60 * 60 }),
      cookie: {
        httpOnly: true,
        sameSite: 'lax',
        secure: env.isProduction,
        maxAge: 24 * 60 * 60 * 1000, // 24 hours
      },
    })
  );

  configurePassport(env);
  app.use(passport.initialize());

  app.use(ensureCsrfToken);
  app.use('/api', createApiLimiter());

  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/api/auth', createAuthRouter());
  const docsRouter = createDocsRouter();
  app.use('/api/docs', docsRouter);
  app.use('/api/documents', docsRouter);
  app.use('/api/audit', createAuditRouter());
  app.use('/api/admin/audit', createAuditRouter());
  app.use('/api/profile', createProfileRouter());
  app.use('/', createPagesRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
