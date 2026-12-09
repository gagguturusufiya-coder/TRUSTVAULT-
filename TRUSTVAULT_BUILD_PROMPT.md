# Project: TrustVault – Secure Document Sharing System

Act as a senior full-stack developer, cybersecurity engineer, and UI/UX designer. Build a complete, functional, secure web application named **TrustVault**.

The main goal is to create a secure document-sharing platform where users can share confidential documents with specific colleagues, control whether they can view or download them, revoke access immediately, and maintain a tamper-evident audit trail.

## 1. Technology Stack

Use the following technologies:

- Frontend: HTML5, CSS3, JavaScript
- Backend: Node.js and Express.js
- Database: MongoDB Atlas with Mongoose
- Authentication: bcrypt password hashing and secure server-side sessions
- Session storage: MongoDB session store
- Security: Helmet, rate limiting, secure cookies, server-side authorization
- File upload: Multer
- Audit integrity: SHA-256 cryptographic hash chaining

Do not replace this stack with Firebase, Supabase, or another backend service.

## 2. User Interface and Design

Create a modern, professional, responsive dashboard.

Design requirements:
- Clean and attractive interface.
- Professional dark navy and blue color theme with white backgrounds.
- Responsive on desktop, tablet, and mobile.
- Sidebar navigation.
- Dashboard cards showing total documents, shared documents, received documents, and recent activities.
- Search and filter documents.
- Attractive login and registration pages.
- Loading indicators, confirmation dialogs, and meaningful success/error messages.

Navigation:
1. Dashboard
2. My Documents
3. Shared With Me
4. Audit Logs
5. Profile
6. Logout

## 3. Authentication

Implement:
- User registration.
- User login.
- User logout.
- Password hashing using bcrypt.
- Server-side session management.
- Session expiration.
- Secure HTTP-only cookies.
- Authentication middleware.
- Login rate limiting.
- Prevent unauthorized users from accessing protected routes.

Never store plain-text passwords or authentication tokens in localStorage.

## 4. Document Upload

Users should be able to:
- Upload PDF, DOC, DOCX, TXT, PNG, and JPG files.
- View uploaded document names, file types, sizes, and upload dates.
- See their own uploaded documents.
- Upload documents with private access by default.

Security requirements:
- Store files outside the publicly accessible frontend directory.
- Generate unique server-side filenames.
- Validate file extensions and MIME types.
- Apply file-size limits.
- Never trust client-provided file paths or filenames.
- Prevent direct public file access.
- Do not expose filesystem paths to users.

## 5. Document Sharing and Permissions

Allow a document owner to share a document with a registered user using their email address.

Permission types:
- VIEW: User can view the document but cannot download it.
- DOWNLOAD: User can view and download the document.

Requirements:
- Only document owners or authorized administrators can share documents.
- A user must not be able to grant permissions to themselves or unauthorized users.
- Display shared users and their permissions.
- Show documents received from other users in the Shared With Me section.
- Validate every sharing request on the backend.

## 6. Immediate Access Revocation

Implement a complete revoke-access feature.

Requirements:
- Document owners can revoke a user's access.
- After revocation, the user must immediately lose access.
- Every document view and download request must check the current permission in MongoDB.
- Do not rely on cached permissions or frontend visibility.
- Previously copied document URLs must stop working after revocation.
- Revoked users must not be able to access documents through direct API requests.
- Provide a confirmation dialog before revoking access.

IMPORTANT: Do not use permanent public file URLs. Every document access must pass through an authenticated and authorized backend endpoint.

## 7. Server-Side Authorization

This is the most important security requirement.

Implement centralized authorization middleware or reusable authorization functions.

For every document view, download, share, revoke, and delete request:
- Verify the user's authenticated session.
- Verify that the document exists.
- Verify the user's current ownership or permission.
- Verify that the permission allows the requested action.
- Reject unauthorized requests with HTTP 401 or 403.
- Never trust document IDs, user IDs, roles, or permissions supplied by the frontend.

A VIEW permission must never allow downloading the original document.

## 8. Audit Logging

Create a tamper-evident audit logging system.

Record these events:
- Successful login.
- Failed login.
- Document upload.
- Document sharing.
- Access revocation.
- Document view.
- Document download.
- Document deletion.

Each audit entry should contain:
- Event ID.
- User ID.
- Action.
- Document ID when applicable.
- Timestamp.
- IP address.
- Previous record hash.
- Current record hash.

Use SHA-256 hash chaining:
- Every new log entry must include the previous log hash.
- Calculate the current hash from a canonical representation of the entry and previous hash.
- Maintain a protected audit-chain head.
- Prevent normal users from editing or deleting audit entries.
- Provide an administrator-only audit verification function.
- Detect deleted, modified, reordered, or corrupted entries.

Use MongoDB transactions where supported to ensure that business operations and their corresponding audit entries are committed consistently.

IMPORTANT: Explain the limitations of a hash chain. For stronger protection against privileged database administrators rewriting the entire chain, implement an external anchoring strategy or document a practical future enhancement. Do not falsely claim that a database-only hash chain is impossible to rewrite.

## 9. Document Management

Implement:
- My Documents page.
- Shared With Me page.
- Document details.
- Document preview for supported formats.
- Download button only for users with DOWNLOAD permission.
- Share document modal.
- Revoke access button.
- Delete document button for the owner.
- Document search and filters.
- Audit history for each document.

Ensure that frontend buttons are also protected by backend authorization.

## 10. Database Models

Create suitable Mongoose models for:

1. User
   - name
   - email
   - passwordHash
   - role
   - createdAt

2. Document
   - ownerId
   - originalName
   - storedName
   - mimeType
   - size
   - storagePath
   - createdAt

3. Share
   - documentId
   - ownerId
   - sharedWithUserId
   - permission
   - status
   - createdAt
   - revokedAt

4. AuditLog
   - userId
   - action
   - documentId
   - timestamp
   - ipAddress
   - previousHash
   - currentHash

5. AuditHead
   - currentHash
   - sequenceNumber

Add appropriate indexes and unique constraints.

## 11. API Endpoints

Create REST APIs, including:

Authentication:
- POST /api/auth/register
- POST /api/auth/login
- POST /api/auth/logout
- GET /api/auth/me

Documents:
- POST /api/documents/upload
- GET /api/documents/mine
- GET /api/documents/shared
- GET /api/documents/:id/view
- GET /api/documents/:id/download
- DELETE /api/documents/:id

Sharing:
- POST /api/documents/:id/share
- GET /api/documents/:id/shares
- DELETE /api/documents/:id/shares/:shareId

Audit:
- GET /api/documents/:id/audit
- GET /api/admin/audit/verify

Use appropriate HTTP status codes and consistent JSON responses.

## 12. Security Testing

Create test cases for the following scenarios:

1. An unauthenticated user cannot access a document.
2. User A cannot access User B's private document.
3. A VIEW-only user cannot download a document.
4. A DOWNLOAD user can download an authorized document.
5. A revoked user immediately loses access.
6. A revoked user's old URL cannot access the document.
7. A non-owner cannot share another person's document.
8. A non-owner cannot delete another person's document.
9. Normal users cannot edit or delete audit records.
10. Audit verification detects modified or missing records.
11. Invalid file uploads are rejected.
12. Session expiration prevents further access.

Create automated backend tests using an appropriate testing framework.

## 13. Documentation

Generate these files:

- README.md: installation, configuration, architecture, API documentation, and deployment instructions.
- THREATS.md: threat model, security risks, mitigations, and test results.
- PROMPTS.md: AI prompts used during development and genuine corrections made.
- SECURITY_TEST_PLAN.md: security testing scenarios and expected results.
- .env.example: required environment variables without real secrets.

Never include real passwords, API keys, MongoDB credentials, or session secrets in the repository.

## 14. Environment Variables

Use:
- PORT
- MONGODB_URI
- SESSION_SECRET
- NODE_ENV
- MAX_FILE_SIZE
- ADMIN_EMAIL

Provide a clear `.env.example` file.

## 15. Deployment

Prepare the application for deployment on a suitable Node.js hosting platform.

Requirements:
- MongoDB Atlas connection.
- Environment variable configuration.
- HTTPS in production.
- Secure session cookies.
- Persistent private file storage.
- Correct production CORS and origin configuration.
- Clear deployment instructions.

Do not assume the application is deployed until a real deployment has been completed and tested.

## 16. Important Development Instructions

Build this application in a structured, maintainable way.

- Generate the complete project folder structure.
- Write actual working frontend and backend code.
- Do not provide pseudocode or incomplete placeholder functions.
- Do not hardcode demo credentials.
- Do not use mock data as a replacement for real database operations.
- Handle errors properly.
- Validate all input on the server.
- Keep frontend and backend responsibilities separate.
- Explain important security decisions in comments.
- Make sure all frontend API calls match the backend endpoints.
- Verify that the application starts successfully.
- Run tests and fix errors before claiming completion.

## 17. Final Deliverables

Provide:
1. Complete TrustVault source code.
2. Working registration and login.
3. Secure document upload and private storage.
4. Individual VIEW and DOWNLOAD permissions.
5. Immediate access revocation.
6. Server-side authorization.
7. Tamper-evident audit logs.
8. Responsive dashboard.
9. Automated security tests.
10. README.md, THREATS.md, PROMPTS.md, and SECURITY_TEST_PLAN.md.
11. Deployment instructions.

Build the project in phases, starting with the backend security foundation, followed by the frontend, integration, and testing.

**Priority:** Security and correctness are more important than visual design. The application must enforce authorization on the server, not merely hide buttons in the frontend.

Do not claim that a security requirement passes unless you have implemented and tested it.

