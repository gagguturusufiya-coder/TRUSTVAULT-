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
- **Prompt**: Implement Milestone 5 (clean, responsive SaaS-style EJS templates for `login`, `signup`, `dashboard`, `audit`, external CSS/JS compatible with Helmet CSP, CSRF headers on all state-changing calls, Google OAuth button, and `tests/ui.test.js`).
- **What the AI got wrong**: None during Milestone 5; all 33 tests across 6 suites passed on the first run.
- **How I caught it**: Verified via `npm test`.
- **What I changed**: No fixes required.

## Entry 7 — Milestone 6 (Documentation, Threat Model & CI)
- **Prompt**: Implement Milestone 6 (`README.md`, `THREATS.md`, `PROMPTS.md` finalization, `.github/workflows/ci.yml`, final security verification, and final commit).
- **What the AI got wrong**: An `edit_file` call in Milestone 5 accidentally inserted a duplicate Entry 6 above Entry 5 in `PROMPTS.md`. Also, starting 6 separate `MongoMemoryServer` instances in `C:\...\Temp` hit `mongod` `fassert()` due to low free disk space (~50 MB) on `C:`.
- **How I caught it**: Read `PROMPTS.md` in full before finalizing, and observed `Mongod internal error (fassert() failure)` + `Get-PSDrive C, D` during the full test run.
- **What I changed**: Removed the duplicate entry in `PROMPTS.md`, and added `tests/globalSetup.js` + `tests/globalTeardown.js` to run a single shared `MongoMemoryServer` instance with `dbPath` in `.tmp-mongod/` (gitignored), after which all 33 tests across 6 suites passed.

## Major Implementation Decisions
- **Express 4 LTS + Mongoose 8 LTS**: Chosen over Mongoose 9 for Jest VM compatibility and `connect-mongo` v6 stability.
- **Session-backed Synchronizer CSRF Token**: Implemented directly in `middleware/csrf.js` using `crypto.timingSafeEqual` rather than deprecated `csurf`, keeping the logic transparent and easy to audit.
- **CSP-Safe External UI Scripts**: Kept all client-side JS in `public/js/*.js` instead of inline `<script>` tags so Helmet's default `script-src 'self'` Content Security Policy remains intact.
- **Multi-Instance Audit Serialization**: Combined a unique MongoDB index on `AuditLog.seq` with an `E11000` retry loop (plus an in-process queue) so concurrent writers across multiple server instances cannot fork the hash chain, without requiring a MongoDB replica set for local tests.
