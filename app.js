const path = require('path');
const express = require('express');
const mongoose = require('mongoose');
const session = require('express-session');
const { MongoStore } = require('connect-mongo');
const helmet = require('helmet');
const cors = require('cors');
const mongoSanitize = require('express-mongo-sanitize');
const passport = require('passport');

const { getEnv } = require('./config/env');
const { configurePassport } = require('./config/passport');
const { ensureCsrfToken } = require('./middleware/csrf');
const { createApiLimiter } = require('./middleware/rateLimit');
const { createAuthRouter } = require('./routes/auth');
const { createDocsRouter } = require('./routes/docs');
const { createAuditRouter } = require('./routes/audit');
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

  // Strip MongoDB operators ($ and .) from user input to prevent NoSQL injection.
  app.use(mongoSanitize());

  const sessionConfig = {
    name: 'trustvault.sid',
    secret: env.SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.isProduction,
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    },
  };

  if (mongoose.connection.readyState === 1) {
    sessionConfig.store = MongoStore.create({
      client: mongoose.connection.getClient(),
      collectionName: 'sessions',
      ttl: 24 * 60 * 60,
    });
  }

  app.use(session(sessionConfig));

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
  app.use('/', createPagesRouter());

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

module.exports = { createApp };
