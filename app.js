const path = require('path');
const zlib = require('zlib');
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

  app.use(
    helmet({
      // In non-production HTTP (e.g. mobile testing over LAN IP), avoid upgrading local asset
      // requests to HTTPS or emitting origin-isolation headers that require a trustworthy origin.
      contentSecurityPolicy: env.isProduction
        ? undefined
        : {
            directives: {
              'upgrade-insecure-requests': null,
            },
          },
      crossOriginOpenerPolicy: env.isProduction ? undefined : false,
      originAgentCluster: env.isProduction,
    })
  );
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
  // Compress buffered HTML, JSON, and text responses >= 1 KB without interfering with file streams.
  app.use((req, res, next) => {
    const acceptEncoding = req.headers['accept-encoding'] || '';
    if (!/\bgzip\b/i.test(acceptEncoding)) {
      return next();
    }

    const origSend = res.send.bind(res);
    res.send = function (body) {
      if (res.headersSent || res.getHeader('Content-Encoding')) {
        return origSend(body);
      }

      const buf = Buffer.isBuffer(body)
        ? body
        : typeof body === 'string'
        ? Buffer.from(body, 'utf8')
        : null;

      if (!buf || buf.length < 1024) {
        return origSend(body);
      }

      const contentType = String(res.getHeader('Content-Type') || '');
      const looksTextOrJson =
        !contentType ||
        /^(text\/|application\/(json|javascript|xml)|image\/svg\+xml)/i.test(contentType);

      if (!looksTextOrJson) {
        return origSend(body);
      }

      if (!contentType && typeof body === 'string') {
        res.type('html');
      }

      return zlib.gzip(buf, (err, compressed) => {
        if (err || res.headersSent) {
          return origSend(body);
        }
        res.removeHeader('Content-Length');
        res.setHeader('Content-Encoding', 'gzip');
        res.setHeader('Vary', 'Accept-Encoding');
        return res.end(compressed);
      });
    };

    return next();
  });

  // Serve only static UI CSS/JS assets with browser caching; user documents are never stored on disk.
  app.use(
    express.static(path.join(__dirname, 'public'), {
      maxAge: env.isProduction ? '7d' : '1h',
      etag: true,
      lastModified: true,
    })
  );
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
