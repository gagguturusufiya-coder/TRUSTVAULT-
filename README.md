# TrustVault

TrustVault is a security-focused document-sharing web application built with Node.js, Express, Firebase (Cloud Firestore + Firebase Storage via `firebase-admin`), and EJS. Every document operation is gated by a single centralized server-side authorization policy, files are stored privately in Firebase Storage (never on local disk or public URLs), and all security-relevant actions are recorded in a tamper-evident, SHA-256 hash-chained audit log.

---
## Live Demo

[Open TrustVault](https://trustvault-rho-gray.vercel.app/)    (Open in MicrsoftEdge and Firefox)

---

## Features

- **Accounts, Profile & Authentication**: Email/password signup and login (`bcrypt` cost 12), **Forgot Password / Reset Password** (single-use SHA-256 hashed 15-minute `passwordResets` tokens delivered via **Nodemailer SMTP** when configured), **Change Password**, public Google OAuth 2.0 sign-in (with proxy-aware HTTPS callback resolution), server-side sessions (`express-session` + `FirestoreSessionStore`), session regeneration on login/signup, idempotent admin seeding via environment variables, and a right-side slide-out **Profile** drawer inside Dashboard (plus `/profile`) with name/username editing and magic-byte-verified avatar uploads (5 MB limit).
- **Private-by-Default Document Storage**: Files uploaded via Multer `memoryStorage` (10 MB max, allowlist: PDF, DOC, DOCX, TXT, XLS, XLSX, PPT, PPTX, PNG, JPG, JPEG) and stored privately in Firebase Storage (Blaze plan) or private 512 KB chunked Firestore storage (`fileChunks`, Spark free plan)—never on local disk or public URLs.
- **Granular Sharing & Immediate Revocation**: Owners share one document per target user (`view` or `download` level, enforced by deterministic `shares` document ID `${documentId}_${userId}`). Revocation marks `status: 'revoked'` + `revokedAt` and takes effect immediately on the next request.
- **Centralized Policy Gate (`authorize`)**: Every `/view`, `/download`, `/share`, `/revoke`, and `/delete` route calls `services/policy.js` (`authorize(user, doc, action)`). Unshared documents return `404` so document existence is not leaked.
- **Tamper-Evident Audit Trail**: Append-only `auditLogs` collection with application-layer mutation/deletion rejection, protected `AuditHead` (`auditHeads`) chain head, Firestore ACID transactions (`db.runTransaction`) preventing concurrent chain forks across multiple instances, SHA-256 hash chaining (`GENESIS` -> `prevHash` -> `hash`), owner-scoped audit viewing, and admin-only chain verification (`GET /api/admin/audit/verify` and `GET /api/audit/verify`).
- **Hardening**: Helmet security headers (strict `script-src 'self'` CSP), session-backed synchronizer-token CSRF protection, `express-mongo-sanitize` key filtering, rate limiting on auth and API routes, and sanitized error responses with no stack traces.

---

## Tech Stack & Architecture

- **Runtime**: Node.js (LTS) + Express 4
- **Database & File Storage**: Firebase Cloud Firestore + Firebase Storage (`firebase-admin`)
- **Sessions & Auth**: `express-session`, `FirestoreSessionStore`, `bcrypt`, `passport`, `passport-google-oauth20`
- **Security & Validation**: `helmet`, `cors`, `express-rate-limit`, `express-mongo-sanitize`, `zod`, custom session-backed CSRF middleware
- **UI**: Server-rendered EJS templates + CSP-safe external CSS/JS (`public/`) with a solid `#5A04E5` violet auth/page backdrop, `#172554`/`#38BDF8` collapsible sidebar, crisp white cards, expandable **Demo Accounts** autofill panel and **Forgot Password** modal on `/login`, summary stat cards, **Drag-and-Drop** document upload (`Upload` button + privacy note + full supported-formats list), rotating dropdown arrows (`▼`/`▲`) across all `<select>` filters, **List | Grid** toggles across all data views, Share/Preview/History modals, Audit Trail (`1..N` sequential numbering, `YYYY-MM-DD, HH:mm` UTC timestamps, exact document filenames, full IPv4/IPv6 addresses, single **Filter by Date**, **Sort By** dropdown), and a right-side slide-out **Profile** drawer inside Dashboard.
- **Testing**: Jest + Supertest (with in-memory Firestore/Storage adapter in `NODE_ENV=test`)

```text
trustvault/
├── .github/workflows/ci.yml   # GitHub Actions CI
├── api/
│   └── index.js               # Vercel serverless entrypoint (caches app & seeds admin once)
├── demo-video/                # Compressed TrustVault project demo video
├── config/
│   ├── env.js                 # Zod environment validation (fail-fast)
│   ├── firebase.js            # Firebase Admin SDK + in-memory test adapter + toDate()
│   ├── passport.js            # Google OAuth 2.0 strategy
│   └── seedAdmin.js           # Idempotent admin seeding
├── middleware/
│   ├── auth.js                # requireAuth, requireAdmin
│   ├── csrf.js                # Session-backed CSRF protection
│   ├── errorHandler.js        # Safe 404 & error responses
│   ├── rateLimit.js           # Auth & API rate limiters
│   └── upload.js              # Multer memoryStorage + MIME/ext/size validation
├── models/
│   ├── AuditHead.js           # Protected audit-chain head
│   ├── AuditLog.js            # Append-only audit log model
│   ├── Document.js            # Document metadata model
│   ├── Share.js               # Unique (documentId, userId) share model
│   └── User.js                # User & profile/avatar model
├── public/                    # Static UI CSS (CSS variables) & CSP-safe JS only
├── scripts/
│   └── dev-preview.js         # Local Antigravity/VS Code preview launcher
├── routes/
│   ├── audit.js               # GET /api/audit, GET /api/audit/verify
│   ├── auth.js                # Register, signup, login, logout, Google OAuth, CSRF
│   ├── docs.js                # Upload, list, view, download, share, revoke, delete, doc audit
│   ├── pages.js               # EJS page routes (/dashboard, /documents, /shared, /audit, /profile)
│   └── profile.js             # GET/PUT /api/profile, POST/GET /api/profile/avatar
├── services/
│   ├── auditService.js        # Firestore ACID transaction SHA-256 hash chain & verification
│   ├── emailService.js        # Nodemailer SMTP password-reset email delivery
│   ├── policy.js              # Centralized authorize(user, doc, action)
│   ├── sessionStore.js        # FirestoreSessionStore for express-session
│   └── storageService.js      # Firebase Storage & Firestore chunked storage helpers
├── tests/                     # 7 Jest + Supertest suites (53 tests)
├── views/                     # EJS templates (login, signup, dashboard, documents, shared, audit, profile)
├── render.yaml                # Render Blueprint for HTTPS production deployment
├── vercel.json                # Vercel serverless config ("framework": null, includes views/public)
├── app.js                     # Express app factory
└── server.js                  # Local HTTP entrypoint (npm start)
```

---

## Prerequisites & Local Setup

1. **Prerequisites**: Node.js 20+ (LTS) and a Firebase project with **Cloud Firestore** enabled (and **Firebase Storage** if on the Blaze plan).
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
| `FIREBASE_PROJECT_ID` | Yes (non-test) | Firebase project ID |
| `FIREBASE_CLIENT_EMAIL` | Yes (non-test) | Firebase service account `client_email` |
| `FIREBASE_PRIVATE_KEY` | Yes (non-test) | Firebase service account `private_key` (with `\n` escaped) |
| `FIREBASE_STORAGE_BUCKET` | Optional | Firebase Storage bucket name (Blaze plan). Leave blank on Spark free plan to use private chunked Firestore storage. |
| `STORAGE_BACKEND` | No (default `auto`) | `auto`, `firestore`, or `firebase` |
| `SESSION_SECRET` | Yes | 32+ char random secret in production (no placeholder allowed) |
| `ADMIN_USERNAME` | No (default `admin`) | Seeded admin username |
| `ADMIN_EMAIL` | Optional | Seeded admin email |
| `ADMIN_PASSWORD` | If `ADMIN_EMAIL` set | Seeded admin password (min 12 chars) |
| `GOOGLE_CLIENT_ID` | Optional | Google OAuth 2.0 Client ID |
| `GOOGLE_CLIENT_SECRET` | Optional | Google OAuth 2.0 Client Secret |
| `GOOGLE_CALLBACK_URL` | If Google OAuth set | e.g. `http://localhost:3000/api/auth/google/callback` |
| `SMTP_HOST` | No (default `smtp.gmail.com`) | SMTP server hostname for password-reset emails |
| `SMTP_PORT` | No (default `465`) | SMTP port (`465` uses TLS/SSL) |
| `SMTP_USER` | Optional | SMTP account email/username (enables email delivery when set with `SMTP_PASS`) |
| `SMTP_PASS` | Optional | SMTP password or app password |
| `MAX_FILE_SIZE` / `MAX_UPLOAD_BYTES` | No (default `10485760`) | Max upload size in bytes (capped at 10 MB) |
| `CORS_ORIGIN` | Optional | Comma-separated allowed origins for production CORS (with `credentials: true`) |

---

## Firebase Project, IAM & Security Rules Setup

1. Create a project in the [Firebase Console](https://console.firebase.google.com/) and enable **Cloud Firestore** (and optionally **Firebase Storage** if on the Blaze plan; on the Spark free plan, leave `FIREBASE_STORAGE_BUCKET` blank and TrustVault automatically stores private file chunks in Firestore).
2. **Lock down client SDK access** (all reads/writes go exclusively through the Express backend via `firebase-admin`):
   - Firestore Rules: `allow read, write: if false;`
   - Storage Rules: `allow read, write: if false;`
3. **Least-Privilege Service Account**:
   - In Google Cloud IAM, create a dedicated service account for TrustVault with **Cloud Datastore User** (`roles/datastore.user`) and **Storage Object Admin** (`roles/storage.objectAdmin`, scoped to your bucket) — do not grant `Editor` or `Owner`.
   - Generate a JSON key and copy `project_id`, `client_email`, and `private_key` into `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY` in `.env` (never commit the JSON key or `.env`).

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

Tests run against the built-in in-memory Firestore and Storage test adapter in `NODE_ENV=test` (no external Firebase credentials required):

```bash
npm test
```

Test suites (53 tests total; see [SECURITY_TEST_PLAN.md](SECURITY_TEST_PLAN.md) for scenario mapping):
- `tests/health.test.js` — Environment validation (`MAX_FILE_SIZE`, `CORS_ORIGIN`, Spark-plan fallback), `/health`, storage initialization, safe 404s
- `tests/auth.test.js` — Bcrypt hashing, `/register` & `/signup`, login/logout, session regeneration, session expiration, Firestore `Timestamp` handling, Google OAuth, NoSQL sanitization, rate limiting
- `tests/gates.test.js` — Security gates G1–G4, `/api/documents/*`, active/revoked `Share` status, immediate revocation
- `tests/hardening.test.js` — Upload size/extension/MIME validation, filename sanitization, CSRF checks, multi-chunk Firestore fallback, `STORAGE_BACKEND=firebase` 503 handling
- `tests/audit.test.js` — Hash chain, `AuditHead` tail-truncation detection, append-only enforcement, tamper detection, Firestore transaction concurrency, `/api/documents/:id/audit`, `/api/admin/audit/verify`
- `tests/ui.test.js` — EJS views, sidebar navigation, summary cards, `/documents`, `/shared`, `/profile`, Audit Trail (`policy.pdf` document names, `YYYY-MM-DD, HH:mm` timestamps, `Filter by Date`, `Sort By`), search/filter, modals, admin verify button
- `tests/profile.test.js` — Profile auth & inline rendering (`Content-Disposition: inline`), `PUT /api/profile` (name/username updates, role/email spoofing protection, cross-user isolation), `PUT /api/profile/password`, `POST /api/auth/forgot-password` & `/reset-password`, and `POST/GET /api/profile/avatar` (5 MB limit, magic-byte validation, audit chain integrity)

---

## API Endpoints

- **Auth**: `POST /api/auth/register`, `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `POST /api/auth/logout-all`, `POST /api/auth/forgot-password`, `POST /api/auth/reset-password`, `GET /api/auth/me`, `GET /api/auth/csrf`, `GET /api/auth/google`, `GET /api/auth/google/callback`
- **Profile**: `GET /api/profile`, `PUT /api/profile`, `PUT /api/profile/password`, `POST /api/profile/avatar`, `GET /api/profile/avatar`
- **Documents & Sharing**: `POST /api/documents/upload` (and `POST /api/docs`), `GET /api/documents/mine`, `GET /api/documents/shared` (and `GET /api/docs`), `GET /api/documents/:id/view`, `GET /api/documents/:id/download`, `DELETE /api/documents/:id`, `POST /api/documents/:id/share`, `GET /api/documents/:id/shares`, `DELETE /api/documents/:id/shares/:shareId` (and `DELETE /api/docs/:id/share/:userId`)
- **Audit**: `GET /api/documents/:id/audit`, `GET /api/audit`, `GET /api/admin/audit/verify` (and `GET /api/audit/verify`)
- **Pages**: `/login`, `/signup`, `/dashboard`, `/documents`, `/shared`, `/audit`, `/profile`

---

## Deployment Instructions (Vercel / Render / Railway)

### Option A: Vercel (Serverless)
1. Push the repository to GitHub (verify `.env` is ignored and no secrets are committed).
2. Import the GitHub repository in **Vercel** — [vercel.json](vercel.json) sets `"framework": null` so Vercel routes all requests to [api/index.js](api/index.js) (bundling `views/` and `public/`) instead of root `app.js`.
3. Configure environment variables in Vercel Project Settings:
   - `NODE_ENV=production`, `STORAGE_BACKEND=firestore`
   - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`
   - `SESSION_SECRET=<fresh 64-hex-char random secret>`
   - `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
   - `CORS_ORIGIN=https://<your-vercel-domain>.vercel.app`
   - `MAX_FILE_SIZE=4194304`, `MAX_UPLOAD_BYTES=4194304` *(recommended because Vercel Serverless Functions enforce a ~4.5 MB request/response body limit)*
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL=https://<your-vercel-domain>.vercel.app/api/auth/google/callback`

### Option B: Render / Railway (Full 10 MB Uploads)
1. Push the repository to GitHub (verify `.env` is ignored and no secrets are committed).
2. Create a new Web Service on **Render** (via [render.yaml](render.yaml)) or **Railway**:
   - **Build Command**: `npm ci`
   - **Start Command**: `npm start`
   - **Health Check Path**: `/health`
3. Configure environment variables in the platform dashboard:
   - `NODE_ENV=production`
   - `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` (and optional `FIREBASE_STORAGE_BUCKET` / `STORAGE_BACKEND=auto`)
   - `SESSION_SECRET=<fresh 64-hex-char random secret>`
   - `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
   - `CORS_ORIGIN=https://<your-domain>`
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL=https://<your-domain>/api/auth/google/callback`
4. **HTTPS & Cookies**: `app.set('trust proxy', 1)` and `cookie.secure = true` are automatically enabled when `NODE_ENV=production`, ensuring session cookies are only transmitted over HTTPS behind the platform's TLS proxy.

---

## Demo Walkthrough

1. **Register & Login**: Visit `/signup`, create User A (`alice`) and User B (`bob`) — or sign in with Google.
2. **Upload**: As Alice, upload a PDF or PNG on `/dashboard`. It is stored privately in Firebase Storage (or Firestore `fileChunks` on Spark) and private by default.
3. **Share (View-Only)**: In **My Documents**, enter `bob@example.com`, choose **View**, and click **Share**.
4. **Verify View vs Download**: Log in as Bob. Under **Shared With Me**, Bob sees the file with **View Only** and can open `/api/docs/:id/view` inline, but `/api/docs/:id/download` returns `403 Forbidden`.
5. **Upgrade & Download**: As Alice, re-share with Bob at **Download** level. Bob can now download the file (`Content-Disposition: attachment`).
6. **Immediate Revoke**: As Alice, click `×` next to Bob's share chip and confirm. Bob's previously working `/view` and `/download` URLs immediately return `404`.
7. **Audit & Chain Verification**: Visit `/audit` as Alice to see events for her documents. Log in as the seeded Admin, visit `/audit`, and click **Verify Audit Chain** to recompute and confirm all SHA-256 hashes from `GENESIS`.


## 🎥 TrustVault Project Demo

[![Watch TrustVault Demo](https://img.youtube.com/vi/GcJGb0SVhsM/hqdefault.jpg)](https://www.youtube.com/watch?v=GcJGb0SVhsM)

**Click the thumbnail above to watch the TrustVault project demonstration.**

### 📥 Download Demo Video

[Download TrustVault Demo Video](demo-video/TrustVault-demo%20(1).mp4)
