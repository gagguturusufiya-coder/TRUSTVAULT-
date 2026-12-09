# TrustVault Security Test Plan (`SECURITY_TEST_PLAN.md`)

All scenarios below are implemented as automated Jest + Supertest integration tests running against the in-memory Firestore and Storage test adapter (`NODE_ENV=test`). Run the full suite with:

```bash
npm test
```

---

## Core 12 Security Scenarios

| # | Scenario | Expected Result | Automated Test (File & Name) |
| --- | --- | --- | --- |
| 1 | An unauthenticated user cannot access a document | `GET /api/docs`, `/view`, and `/download` return `401 Unauthorized` | `tests/gates.test.js` — `G1: Unauthenticated requests are rejected and unshared docs return 404 (no existence leak)` |
| 2 | User A cannot access User B's private document | Unshared document returns `404 Not Found` (not `403`, preventing ID enumeration) | `tests/gates.test.js` — `G1: Unauthenticated requests are rejected and unshared docs return 404 (no existence leak)` |
| 3 | A `VIEW`-only user cannot download a document | `/view` succeeds (`200`, `Content-Disposition: inline`, `X-Content-Type-Options: nosniff`); `/download` returns `403 Forbidden` | `tests/gates.test.js` — `G3: View-only user succeeds on /view (inline) and is refused on /download (attachment)` |
| 4 | A `DOWNLOAD` user can download an authorized document | `/download` returns `200` with `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` | `tests/gates.test.js` — `G3: View-only user succeeds on /view (inline) and is refused on /download (attachment)` & `Phase 3: /api/documents/upload, /mine, /shared, and server-generated storedName` |
| 5 | A revoked user immediately loses access | Revoking sets `status: 'revoked'` + `revokedAt`; next request immediately fails with `404` | `tests/gates.test.js` — `G2: Share grants access, re-sharing updates single record, and revoke blocks immediately` |
| 6 | A revoked user's old URL cannot access the document | Previously copied `/view` and `/download` URLs immediately return `404` | `tests/gates.test.js` — `Phase 5: DELETE /api/documents/:id/shares/:shareId marks share revoked and blocks old URLs immediately` |
| 7 | A non-owner cannot share another person's document | Shared user receives `403 Forbidden`; unshared user receives `404 Not Found` | `tests/gates.test.js` — `G4: Non-owner cannot share, revoke, or delete; client ownerId is ignored; admin can delete` |
| 8 | A non-owner cannot delete another person's document | Shared user receives `403 Forbidden`; unshared user receives `404 Not Found`; owner/admin succeeds | `tests/gates.test.js` — `G4: Non-owner cannot share, revoke, or delete; client ownerId is ignored; admin can delete` |
| 9 | Normal users cannot edit or delete audit records | No update/delete routes exist; model-layer methods reject `updateOne`, `updateMany`, `findOneAndUpdate`, `deleteOne`, `deleteMany`, `findOneAndDelete` | `tests/audit.test.js` — `Append-only enforcement: update/delete operations on AuditLog and AuditHead are rejected` |
| 10 | Audit verification detects modified or missing records | `/api/admin/audit/verify` and `/api/audit/verify` report `valid: false` with `firstBrokenSeq` on modified, middle-deleted, or tail-truncated entries | `tests/audit.test.js` — `Tampering detection: modifying or deleting a stored entry breaks /api/audit/verify` & `Phase 6: AuditHead detects tail truncation, /api/documents/:id/audit, and /api/admin/audit/verify` |
| 11 | Invalid file uploads are rejected | Disallowed extensions (`.exe`, `.html`), MIME spoofing, `> 10 MB` files (`413`), and 0-byte files (`400`) are rejected; filenames are sanitized | `tests/hardening.test.js` — `Rejects disallowed extensions (.exe, .html, .js) and MIME spoofing`, `Rejects files exceeding 10 MB and empty (0-byte) files`, `Sanitizes path traversal and header-injection characters from filenames` |
| 12 | Session expiration prevents further access | Expired session in Firestore `sessions` collection causes `/api/auth/me` and `/api/documents/mine` to return `401` | `tests/auth.test.js` — `Session expiration prevents further access to protected routes` |

---

## Additional Hardening Tests

- **CSRF Protection**: `tests/auth.test.js` (`Signup requires CSRF token and blocks missing/invalid token`) and `tests/hardening.test.js` (`Upload requires CSRF token`).
- **Role Escalation & Password Hashing**: `tests/auth.test.js` (`Signup hashes password with bcrypt cost 12, ignores role escalation, and hides passwordHash` and `POST /api/auth/register supports name field, forces user role, and authenticates session`).
- **Session Fixation Protection**: `tests/auth.test.js` (`Login regenerates session ID, sets httpOnly/SameSite=Lax cookie, and returns generic error on failure`).
- **NoSQL Injection & Rate Limiting**: `tests/auth.test.js` (`NoSQL injection payload in login is sanitized and rejected` and `Rate limiter blocks excessive login attempts with 429`).
- **Concurrent Audit Writes**: `tests/audit.test.js` (`Concurrent audit writes via Firestore transactions maintain an unbroken chain`).
- **CORS & Env Fail-Fast**: `tests/health.test.js` (`validateEnv supports MAX_FILE_SIZE and CORS_ORIGIN allowlist` and `validateEnv fails safely when SESSION_SECRET is missing`).
- **Password Reset, Change Password & Profile Inline Rendering**: `tests/profile.test.js` (`GET /profile renders inline HTML (never triggers download) and PUT /api/profile/password updates password` and `Forgot password and reset password flow updates password securely`).
- **Audit Trail UI & Document Name Mapping**: `tests/ui.test.js` (`Authenticated /dashboard shows My Documents, Shared With Me, and /audit scopes Verify button to admin` verifies exact document filenames, `YYYY-MM-DD, HH:mm` timestamps, single `Filter by Date`, `Sort By`, and Hash column hidden from UI).
