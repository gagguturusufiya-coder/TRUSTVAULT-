# Prompt Log

## Entry 1 — Architecture & Planning
- **Prompt**: Initial TrustVault specification requesting a security-focused document-sharing app (Node.js/Express, MongoDB Atlas + Mongoose, server-side sessions, GridFS, security gates G1–G5, tests, and documentation), starting with an implementation plan, data models, and route list before coding.
- **What the AI got wrong**: N/A (planning phase).
- **How I caught it**: N/A.
- **What I changed**: Approved the 6-milestone plan with adjustments for 10 MB max upload size, specific allowed file types (PDF, DOC, DOCX, TXT, XLS, XLSX, PPT, PPTX, PNG, JPG, JPEG), Google OAuth sign-in, and multi-instance concurrency-safe audit sequence generation.

## Entry 2 — Milestone 1 (Scaffold & Config)
- **Prompt**: Proceed with Milestone 1 (project scaffold, env validation, DB/GridFS config, error handling, and Jest + Supertest + `mongodb-memory-server` test harness).
- **What the AI got wrong**: Initially installed `mongoose@^9.13.2`, which failed inside Jest's VM environment with `MongooseServerSelectionError: Missing required sub-document 'driver' in the client metadata document`.
- **How I caught it**: Running `npm test` on Milestone 1 failed all 7 tests in `tests/health.test.js` with that Mongoose driver error, while a standalone Node check outside Jest succeeded.
- **What I changed**: Switched to Mongoose 8 LTS (`mongoose@^8.13.2`), after which all 7 Milestone 1 tests passed.

## Entry 3 — Milestone 2 (Authentication, Sessions & Security Middleware)
- **Prompt**: Implement Milestone 2 (`User` model, bcrypt cost 12, `express-session` + `connect-mongo`, Google OAuth, `seedAdmin.js`, Helmet, NoSQL injection protection, rate limiting, session-backed CSRF protection, auth routes, and `tests/auth.test.js`).
- **What the AI got wrong**: Imported `connect-mongo` as a default export (`const MongoStore = require('connect-mongo')`), which threw `TypeError: MongoStore.create is not a function` in `connect-mongo` v6.
- **How I caught it**: Running `npm test` failed 9 tests across `tests/auth.test.js` and `tests/health.test.js` with `MongoStore.create is not a function`.
- **What I changed**: Updated `app.js` to use the named export `const { MongoStore } = require('connect-mongo')`, after which all 15 tests passed.

## Entry 4 — Milestone 3 (Central Policy, Documents, GridFS & Sharing)
- **Prompt**: Implement Milestone 3 (`Document` and `Share` models with unique compound index, centralized `authorize(user, doc, action)` in `services/policy.js` covering G1–G4, GridFS `storageService.js`, Multer memoryStorage with 10 MB limit and MIME+extension validation, document routes, `tests/gates.test.js`, and `tests/hardening.test.js`).
- **What the AI got wrong**: None during Milestone 3; all 24 tests across 4 suites passed on the first run.
- **How I caught it**: Verified via `npm test`.
- **What I changed**: No fixes required.

## Entry 5 — Milestone 4 (Tamper-Evident Audit Trail)
- **Prompt**: Implement Milestone 4 (`AuditLog` model with append-only pre-hooks, SHA-256 hash chain using canonical JSON and `GENESIS`, multi-instance concurrency-safe `seq` generation with `E11000` retry, audit logging for all 9 actions, `GET /api/audit` and `GET /api/audit/verify`, and `tests/audit.test.js`).
- **What the AI got wrong**: None during Milestone 4; all 29 tests across 5 suites passed on the first run.
- **How I caught it**: Verified via `npm test`.
- **What I changed**: No fixes required.

## Entry 6 — Milestone 5 (Minimal EJS UI)
- **Prompt**: Implement Milestone 5 (EJS templates for `login`, `signup`, `dashboard`, `audit`, external CSS/JS compatible with Helmet CSP, CSRF headers on all state-changing calls, Google OAuth button, and `tests/ui.test.js`).
- **What the AI got wrong**: None during Milestone 5; all 33 tests across 6 suites passed on the first run.
- **How I caught it**: Verified via `npm test`.
- **What I changed**: No fixes required.

## Entry 7 — Milestone 6 (Documentation, Threat Model & CI)
- **Prompt**: Implement Milestone 6 (`README.md`, `THREATS.md`, `PROMPTS.md`, `.github/workflows/ci.yml`, final security verification).
- **What the AI got wrong**: Starting 6 separate `MongoMemoryServer` instances in `C:\...\Temp` hit `mongod` `fassert()` due to low free disk space (~50 MB) on `C:`.
- **How I caught it**: Observed `Mongod internal error (fassert() failure)` and checked `Get-PSDrive C, D`.
- **What I changed**: Added `tests/globalSetup.js` and `tests/globalTeardown.js` to run a single shared `MongoMemoryServer` instance with `dbPath` in `.tmp-mongod/` (gitignored).

## Entry 8 — Phases 1–9 Alignment with `TRUSTVAULT_BUILD_PROMPT.md`
- **Prompt**: Inspect existing project against `TRUSTVAULT_BUILD_PROMPT.md`, produce a 9-phase implementation plan, and execute Phases 1–9 sequentially with testing after each phase:
  - Phase 1: `MAX_FILE_SIZE` + `CORS_ORIGIN` allowlist
  - Phase 2: `POST /api/auth/register` + `User.name`
  - Phase 3: `/api/documents/upload`, `/mine`, `/shared` + server-generated `storedName`
  - Phase 4: `Share.status` / `revokedAt` + `GET /api/documents/:id/shares`
  - Phase 5: `DELETE /api/documents/:id/shares/:shareId`
  - Phase 6: `AuditHead` model + `GET /api/documents/:id/audit` + `GET /api/admin/audit/verify`
  - Phase 7: Dark navy/blue sidebar dashboard, summary cards, search/filter, Share/Preview/History modals, `/profile`
  - Phase 8: Session expiration test (Scenario 12)
  - Phase 9: `SECURITY_TEST_PLAN.md`, `PROMPTS.md`, `README.md`, `THREATS.md`
- **What the AI got wrong**: None during Phases 1–9; every phase passed `npm test` on the first run (ending at 41/41 tests passing across 6 suites).
- **How I caught it**: Verified via `npm test` after each phase.
- **What I changed**: No fixes required.

## Entry 9 — Firebase Migration (Option B)
- **Prompt**: User requested using Firebase instead of MongoDB Atlas for the database; flagged the conflict with `TRUSTVAULT_BUILD_PROMPT.md` and obtained explicit confirmation for Option B (migrating to Firebase Firestore + Firebase Storage via `firebase-admin`).
- **What the AI got wrong**: None during migration; all 42 tests across 6 suites passed on the first run after migrating models, session store, storage, audit transactions, and test harness.
- **How I caught it**: Verified via `npm test`.
- **What I changed**: Replaced `mongoose`, `connect-mongo`, and `mongodb-memory-server` with `firebase-admin`, `FirestoreSessionStore`, Firestore ACID transactions for `AuditLog`/`AuditHead`, and Firebase Storage for private document blobs.

## Entry 10 — Live Cloud Firestore `Timestamp`, Index & Spark-Plan Fixes
- **Prompt**: Fix live startup and runtime errors when connecting to Cloud Firestore on the Spark plan (`FIREBASE_STORAGE_BUCKET` missing, `Invalid or missing CSRF token`, `Google sign-in failed`, and `FAILED_PRECONDITION: The query requires an index`).
- **What the AI got wrong**:
  1. `config/firebase.js` used `admin.apps.length` instead of `firebase-admin/app` `getApps()`, causing `TypeError: Cannot read properties of undefined (reading 'length')`.
  2. `FirestoreSessionStore.get()` and models assumed Firestore returned JS `Date` objects instead of `Timestamp` objects with `.toDate()`, causing sessions to immediately expire as `NaN`.
  3. `Document.findByOwner`, `Share.findActiveBy*`, and `AuditLog.findUploadDocIdsByActor` combined `.where()` + `.orderBy()` or multiple `.where()` clauses, triggering Firestore `FAILED_PRECONDITION` composite-index errors.
- **How I caught it**: Running `node server.js` against live Cloud Firestore surfaced each error in the server logs and browser flows.
- **What I changed**:
  - Made `FIREBASE_STORAGE_BUCKET` optional with a private 512 KB chunked Firestore storage fallback (`fileChunks`) and switched to `firebase-admin` v13 modular imports.
  - Added `toDate()` in `config/firebase.js` and a regression test in `tests/auth.test.js`.
  - Switched all Firestore queries to single-field `.where()` queries with in-memory filtering/sorting.

## Entry 11 — Enterprise UI Redesign, Profile Edit/Avatar Upload & Purple-Blue-Navy Theme
- **Prompt**: Redesign the UI into an enterprise SaaS dashboard (collapsible sidebar, topbar, 4 real-data stat cards, Recent Activity, dedicated `/documents` and `/shared` pages, Audit filters/pagination, Profile Edit + native File Explorer avatar upload with 5 MB & magic-byte validation, and Purple/Blue/Navy/Gray/White CSS variables).
- **What the AI got wrong**: Running all 7 Jest suites hit `Committing semi space failed` on Windows due to low `C:` pagefile space until bounded with `--max-semi-space-size=16`.
- **How I caught it**: Observed V8 allocation failure in Jest output and verified with `node --max-semi-space-size=16 ./node_modules/jest/bin/jest.js --runInBand`.
- **What I changed**: Added `routes/profile.js`, `public/js/profile.js`, `views/documents.ejs`, `views/shared.ejs`, `tests/profile.test.js`, and CSS variables in `public/css/styles.css`; all 51 tests across 7 suites pass.

## Entry 12 — Cybersecurity Sky-Blue Theme, Demo Accounts Panel, Profile Logout & List/Grid Views
- **Prompt**: Add a Logout button to Account Profile, add an expandable Demo Accounts panel on `/login` matching the reference design, apply the uploaded glowing circuit-shield cybersecurity background with soft sky-blue cards and Sky Blue sidebar (`#172554`, `#38BDF8`, `#0284C7`, `#075985`), and add List/Grid view toggles across all data pages.
- **What the AI got wrong**: Initial attempt to add Demo Accounts without the reference image paused appropriately because those `@trustvault.demo` credentials were not in `README.md`; once the reference image was provided, the exact credentials and design were implemented cleanly.
- **How I caught it**: Verified `README.md` contents with `Select-String` before writing any credentials, and verified UI changes via `tests/ui.test.js` and `tests/profile.test.js`.
- **What I changed**: Updated `views/profile.ejs`, `public/js/nav.js`, `views/login.ejs`, `public/js/auth.js`, `public/css/styles.css`, `public/images/trustvault-cyber-bg.jpg`, `views/partials/sharedDocsSection.ejs`, `views/dashboard.ejs`, `views/audit.ejs`, `public/js/dashboard.js`, `public/js/audit.js`, and `tests/ui.test.js` / `tests/profile.test.js`.


## Entry 13 — Mobile/Render Readiness, Password Flows, Drag-and-Drop Upload, Audit Trail & Profile Drawer
- **Prompt**: Improve mobile loading/Google OAuth callback handling, add `render.yaml` for Render HTTPS deployment, add Forgot Password / Change Password, fix Profile inline rendering (`Content-Disposition: inline`) and convert Profile into a right-side slide-out drawer inside Dashboard (without Authentication Provider), add Drag-and-Drop document upload (`Upload` button + privacy note + exact `ALLOWED_FILE_TYPES` list), add rotating ▼/▲ arrows on `<select>` dropdowns, improve Audit Trail (`1..N` `displaySeq`, `YYYY-MM-DD, HH:mm` UTC, exact document filenames, full IPv4/IPv6 addresses, single **Filter by Date**, **Sort By** dropdown, Hash column hidden from UI), set solid `#5A04E5` login/page background, and add/then remove an experimental Settings page per user direction.
- **What the AI got wrong**:
  1. Initial buffered `zlib.gzip` middleware intercepted `res.write` streams and broke chunked file downloads (`tests/hardening.test.js` 600 KB download returned 0 bytes); fixed by wrapping `res.send` only so file streams bypass buffering.
  2. `.auth-wrapper` in `public/css/styles.css` still painted `trustvault-cyber-bg.jpg` over `body.classic-violet-body` until explicitly replaced with solid `#5A04E5`.
- **How I caught it**: Running `tests/hardening.test.js` immediately caught the gzip streaming regression, and `Select-String` on `public/css/styles.css` located `.auth-wrapper` background image override.
- **What I changed**: Updated `app.js`, `config/env.js`, `server.js`, `render.yaml`, `models/User.js`, `models/AuditLog.js`, `services/sessionStore.js`, `routes/auth.js`, `routes/profile.js`, `routes/docs.js`, `routes/pages.js`, `views/login.ejs`, `views/dashboard.ejs`, `views/audit.ejs`, `views/profile.ejs`, `views/partials/profileSection.ejs`, `views/partials/uploadSection.ejs`, `views/partials/sidebar.ejs`, `public/js/*`, `public/css/styles.css`, and `tests/profile.test.js` / `tests/ui.test.js` (53 tests across 7 suites passing).


## Entry 14 — Vercel Serverless Deployment & Empty-on-Load Login Fields
- **Prompt**: Add Vercel serverless deployment (`api/index.js`, `vercel.json` with `STORAGE_BACKEND=firestore` and safe `seedAdmin` singleton initialization), fix `"Invalid export found in module '/var/task/app.js'"` in Vercel Runtime Logs, and ensure `/login` email and password fields always start empty on load while preserving Demo Accounts click-to-autofill.
- **What the AI got wrong**: Initial `vercel.json` omitted `"framework": null`, causing Vercel's Express preset to auto-detect root `app.js` (which exports `{ createApp }`, an object) instead of `api/index.js`.
- **How I caught it**: Inspected Vercel Runtime Logs (`Invalid export found in module '/var/task/ap...'`) alongside `app.js` and `api/index.js`.
- **What I changed**: Created `api/index.js` and `vercel.json` (with `"framework": null`, `includeFiles: "{views,public}/**"`, and `rewrites`), and updated `views/login.ejs` and `public/js/auth.js` to clear `localStorage` auto-fill and keep login inputs empty on fresh page load.


## Entry 15 — Project Demo Video & Documentation Sync
- **Prompt**: Compress and rename the TrustVault demo video, add a clickable YouTube demo thumbnail and download link to `README.md`, and keep `PROMPTS.md` and `README.md` synchronized with the repository.
- **What the AI got wrong**: None.
- **How I caught it**: Verified recent git commits (`73c0d08`, `d5e139d`, `fc8dffb`) and confirmed `README.md` and `PROMPTS.md` reflect all current directories and features.
- **What I changed**: Added `demo-video/` to the `README.md` architecture tree alongside the YouTube demo thumbnail/download section, and recorded Entry 15 in `PROMPTS.md`.


## Entry 16 — Nodemailer SMTP Password-Reset Email Delivery
- **Prompt**: Add real SMTP email delivery for Forgot Password reset links (`services/emailService.js`, `SMTP_HOST`/`SMTP_PORT`/`SMTP_USER`/`SMTP_PASS` in `config/env.js`, and `sendPasswordResetEmail` in `routes/auth.js`), and update `PROMPTS.md` and `README.md`.
- **What the AI got wrong**: None.
- **How I caught it**: Inspected `services/emailService.js`, `config/env.js`, and `routes/auth.js` to verify that reset tokens, URLs, and SMTP credentials are never logged on failure and `resetUrl` is omitted in production responses.
- **What I changed**: Documented `services/emailService.js` and the `SMTP_*` environment variables in `README.md`, and recorded Entry 16 in `PROMPTS.md`.

 

## Entry 17 — Updated Live Vercel Deployment URL

- **Prompt**: Update the TrustVault live deployment URL in the GitHub repository documentation and make the current production application link easy to access.
- **What the AI got wrong**: The GitHub repository About section still displayed the previous Vercel deployment URL.
- **How I caught it**: Compared the old GitHub About website link with the current TrustVault deployment URL.
- **What I changed**: Updated the Live Demo link in `README.md` to `https://trustvault-rho-gray.vercel.app/` and prepared the GitHub repository About section for the same URL update.

