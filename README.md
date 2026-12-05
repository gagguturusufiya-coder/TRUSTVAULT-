# TrustVault

TrustVault is a security-focused document-sharing web application built with Node.js, Express, MongoDB Atlas, GridFS, and EJS. Every document operation is gated by a single centralized server-side authorization policy, files are stored privately in MongoDB GridFS (never on local disk), and all security-relevant actions are recorded in a tamper-evident, SHA-256 hash-chained audit log.

---

## Features

- **Accounts & Authentication**: Email/password signup and login (`bcrypt` cost 12), optional Google OAuth 2.0 sign-in, server-side sessions (`express-session` + `connect-mongo`), session regeneration on login/signup, and idempotent admin seeding via environment variables.
- **Private-by-Default Document Storage**: Files uploaded via Multer `memoryStorage` (10 MB max) with extension + MIME-type allowlist validation and stored in MongoDB GridFS (`uploads` bucket).
- **Granular Sharing & Immediate Revocation**: Owners share one document per target user (`view` or `download` level, enforced by a unique compound index `{ documentId, userId }`). Revocation deletes the `Share` record and takes effect immediately on the next request.
- **Centralized Policy Gate (`authorize`)**: Every `/view`, `/download`, `/share`, `/revoke`, and `/delete` route calls `services/policy.js` (`authorize(user, doc, action)`). Unshared documents return `404` so document existence is not leaked.
- **Tamper-Evident Audit Trail**: Append-only `auditlogs` collection with Mongoose mutation-blocking hooks, protected `AuditHead` (`auditheads`) chain head, multi-instance concurrency-safe `seq` + `E11000` retry, SHA-256 hash chaining (`GENESIS` -> `prevHash` -> `hash`), owner-scoped audit viewing, and admin-only chain verification (`GET /api/admin/audit/verify` and `GET /api/audit/verify`).
- **Hardening**: Helmet security headers (strict `script-src 'self'` CSP), session-backed synchronizer-token CSRF protection, `express-mongo-sanitize` NoSQL injection filtering, rate limiting on auth and API routes, and sanitized error responses with no stack traces.

---

## Tech Stack & Architecture

- **Runtime**: Node.js (LTS) + Express 4
- **Database & File Storage**: MongoDB Atlas + Mongoose 8 + MongoDB GridFS
- **Sessions & Auth**: `express-session`, `connect-mongo`, `bcrypt`, `passport`, `passport-google-oauth20`
- **Security & Validation**: `helmet`, `express-rate-limit`, `express-mongo-sanitize`, `zod`, custom session-backed CSRF middleware
- **UI**: Server-rendered EJS templates + external CSS/JS (`public/`)
- **Testing**: Jest + Supertest + `mongodb-memory-server`

```text
trustvault/
├── .github/workflows/ci.yml   # GitHub Actions CI
├── config/
│   ├── db.js                  # Mongoose connection + GridFSBucket
│   ├── env.js                 # Zod environment validation (fail-fast)
│   ├── passport.js            # Google OAuth 2.0 strategy
│   └── seedAdmin.js           # Idempotent admin seeding
├── middleware/
│   ├── auth.js                # requireAuth, requireAdmin
│   ├── csrf.js                # Session-backed CSRF protection
│   ├── errorHandler.js        # Safe 404 & error responses
│   ├── rateLimit.js           # Auth & API rate limiters
│   └── upload.js              # Multer memoryStorage + MIME/ext/size validation
├── models/
│   ├── AuditLog.js            # Append-only audit schema + pre-hooks
│   ├── Document.js            # Document metadata schema
│   ├── Share.js               # Unique (documentId, userId) share schema
│   └── User.js                # User schema
├── public/                    # Static UI CSS & CSP-safe JS only
├── routes/
│   ├── audit.js               # GET /api/audit, GET /api/audit/verify
│   ├── auth.js                # Signup, login, logout, Google OAuth, CSRF
│   ├── docs.js                # Upload, list, view, download, share, revoke, delete
│   └── pages.js               # EJS page routes
├── services/
│   ├── auditService.js        # SHA-256 hash chain & verification
│   ├── policy.js              # Centralized authorize(user, doc, action)
│   └── storageService.js      # GridFS stream & delete helpers
├── tests/                     # Jest + Supertest suites
├── views/                     # EJS templates (login, signup, dashboard, audit)
├── app.js                     # Express app factory
└── server.js                  # Entrypoint
```

---

## Prerequisites & Local Setup

1. **Prerequisites**: Node.js 20+ (LTS) and a MongoDB Atlas cluster (or local MongoDB).
2. **Install dependencies**:
   ```bash
   npm install
   ```
3. **Configure environment variables**:
   ```bash
   cp .env.example .env
   ```
   Generate a strong `SESSION_SECRET`:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
4. **Run locally**:
   ```bash
   npm start
   ```
   Open `http://localhost:3000`.

---

## Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | No (default `3000`) | HTTP listen port |
| `NODE_ENV` | No (default `development`) | `development`, `production`, or `test` |
| `MONGODB_URI` | Yes (non-test) | MongoDB Atlas connection string |
| `SESSION_SECRET` | Yes | 32+ char random secret in production (no placeholder allowed) |
| `ADMIN_USERNAME` | No (default `admin`) | Seeded admin username |
| `ADMIN_EMAIL` | Optional | Seeded admin email |
| `ADMIN_PASSWORD` | If `ADMIN_EMAIL` set | Seeded admin password (min 12 chars) |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | Optional | Google OAuth 2.0 Client Secret |
| `GOOGLE_CALLBACK_URL` | If Google OAuth set | e.g. `http://localhost:3000/api/auth/google/callback` |
| `MAX_FILE_SIZE` / `MAX_UPLOAD_BYTES` | No (default `10485760`) | Max upload size in bytes (capped at 10 MB) |
| `CORS_ORIGIN` | Optional | Comma-separated allowed origins for production CORS (with `credentials: true`) |

---

## MongoDB Atlas & Least-Privilege Database User

1. Create a free/shared cluster in **MongoDB Atlas**.
2. Under **Database Access**, create a dedicated database user for TrustVault following the **principle of least privilege**:
   - Grant **only** `readWrite` on the `trustvault` database (for example, role `readWrite@trustvault`).
   - Do **not** grant `atlasAdmin`, `dbAdminAnyDatabase`, `userAdminAnyDatabase`, or `clusterAdmin`.
   - With `readWrite` on `trustvault`, the application can read/write `users`, `documents`, `shares`, `sessions`, `auditlogs`, and `uploads.files`/`uploads.chunks`, while being unable to drop databases or manage Atlas users.
3. Under **Network Access**, restrict IP access to your local IP (for dev) or your Render/Railway outbound IPs.

---

## Google OAuth 2.0 Configuration (Public Login for Everyone)

1. Open [Google Cloud Console](https://console.cloud.google.com/) -> **APIs & Services** -> **OAuth consent screen**:
   - Choose **User Type: External** so any Google account (not just your organization) can sign in.
   - Add only the non-sensitive scopes: `openid`, `email`, and `profile`.
   - Under **Publishing status**, click **Publish App** to move from *Testing* to **In production**. (If left in *Testing* mode, Google blocks everyone except manually listed test users.)
2. Go to **APIs & Services** -> **Credentials** -> **Create Credentials** -> **OAuth client ID** (Web application):
   - **Authorized JavaScript origins**: `http://localhost:3000` and `https://<your-app-domain>`
   - **Authorized redirect URIs**:
     - Local: `http://localhost:3000/api/auth/google/callback`
     - Production: `https://<your-app-domain>/api/auth/google/callback`
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL` in your `.env` (or hosting provider dashboard). Never commit credentials to Git.
4. Once deployed, verify end-to-end with **two different Google accounts** (new registration + existing account login) before considering public Google login verified.

---

## Running Tests

Tests run against `mongodb-memory-server` (no external MongoDB required):

```bash
npm test
```

Test suites (41 tests total; see [SECURITY_TEST_PLAN.md](SECURITY_TEST_PLAN.md) for scenario mapping):
- `tests/health.test.js` — Environment validation (`MAX_FILE_SIZE`, `CORS_ORIGIN`), `/health`, GridFS initialization, safe 404s
- `tests/auth.test.js` — Bcrypt hashing, `/register` & `/signup`, login/logout, session regeneration, session expiration, Google OAuth, NoSQL sanitization, rate limiting
- `tests/gates.test.js` — Security gates G1–G4, `/api/documents/*`, active/revoked `Share` status, immediate revocation
- `tests/hardening.test.js` — Upload size/extension/MIME validation, filename sanitization, CSRF checks
- `tests/audit.test.js` — Hash chain, `AuditHead` tail-truncation detection, append-only hooks, tamper detection, concurrency/E11000 retries, `/api/documents/:id/audit`, `/api/admin/audit/verify`
- `tests/ui.test.js` — EJS views, sidebar navigation, summary cards, search/filter, modals, `/profile`, admin verify button

---

## API Endpoints

- **Auth**: `POST /api/auth/register`, `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me`, `GET /api/auth/csrf`, `GET /api/auth/google`, `GET /api/auth/google/callback`
- **Documents & Sharing**: `POST /api/documents/upload` (and `POST /api/docs`), `GET /api/documents/mine`, `GET /api/documents/shared` (and `GET /api/docs`), `GET /api/documents/:id/view`, `GET /api/documents/:id/download`, `DELETE /api/documents/:id`, `POST /api/documents/:id/share`, `GET /api/documents/:id/shares`, `DELETE /api/documents/:id/shares/:shareId` (and `DELETE /api/docs/:id/share/:userId`)
- **Audit**: `GET /api/documents/:id/audit`, `GET /api/audit`, `GET /api/admin/audit/verify` (and `GET /api/audit/verify`)
- **Pages**: `/login`, `/signup`, `/dashboard`, `/audit`, `/profile`

---

## Deployment Instructions (Render / Railway)

1. Push the repository to GitHub (verify `.env` is ignored and no secrets are committed).
2. Create a new Web Service on **Render** or **Railway**:
   - **Build Command**: `npm ci`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/health`
3. Configure environment variables in the platform dashboard:
   - `NODE_ENV=production`
   - `MONGODB_URI=<your Atlas least-privilege URI>`
   - `SESSION_SECRET=<fresh 64-hex-char random secret>`
   - `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL=https://<your-domain>/api/auth/google/callback`
4. **HTTPS & Cookies**: `app.set('trust proxy', 1)` and `cookie.secure = true` are automatically enabled when `NODE_ENV=production`, ensuring session cookies are only transmitted over HTTPS behind Render/Railway's TLS proxy.

---

## Demo Walkthrough

1. **Register & Login**: Visit `/signup`, create User A (`alice`) and User B (`bob`) — or sign in with Google.
2. **Upload**: As Alice, upload a PDF or PNG on `/dashboard`. It is stored in GridFS and private by default.
3. **Share (View-Only)**: In **My Documents**, enter `bob@example.com`, choose **View**, and click **Share**.
4. **Verify View vs Download**: Log in as Bob. Under **Shared With Me**, Bob sees the file with **View Only** and can open `/api/docs/:id/view` inline, but `/api/docs/:id/download` returns `403 Forbidden`.
5. **Upgrade & Download**: As Alice, re-share with Bob at **Download** level. Bob can now download the file (`Content-Disposition: attachment`).
6. **Immediate Revoke**: As Alice, click `×` next to Bob's share chip and confirm. Bob's previously working `/view` and `/download` URLs immediately return `404`.
7. **Audit & Chain Verification**: Visit `/audit` as Alice to see events for her documents. Log in as the seeded Admin, visit `/audit`, and click **Verify Audit Chain** to recompute and confirm all SHA-256 hashes from `GENESIS`.
