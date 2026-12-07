const request = require('supertest');
const { createApp } = require('../app');
const Document = require('../models/Document');
const Share = require('../models/Share');
const { seedAdmin } = require('../config/seedAdmin');
const { getDb, getBucket } = require('../config/firebase');
const { setupTestDB, clearTestDB, teardownTestDB } = require('./setup');

async function signupAndGetAgent(app, { username, email, password = 'StrongPassword123!' }) {
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const res = await agent
    .post('/api/auth/signup')
    .set('x-csrf-token', csrf)
    .send({ username, email, password });
  expect(res.status).toBe(201);
  const nextCsrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  return { agent, csrf: nextCsrf, user: res.body.user };
}

async function loginAndGetAgent(app, { email, password }) {
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const res = await agent
    .post('/api/auth/login')
    .set('x-csrf-token', csrf)
    .send({ email, password });
  expect(res.status).toBe(200);
  const nextCsrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  return { agent, csrf: nextCsrf, user: res.body.user };
}

describe('Security Gates G1–G4 (Policy, Firebase Storage, Sharing & Revocation)', () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterEach(async () => {
    await clearTestDB();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  test('G1: Unauthenticated requests are rejected and unshared docs return 404 (no existence leak)', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const uploadRes = await alice.agent
      .post('/api/docs')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('secret alice text'), {
        filename: 'secret.txt',
        contentType: 'text/plain',
      });

    expect(uploadRes.status).toBe(201);
    const docId = uploadRes.body.document._id;
    expect(uploadRes.body.document.storagePath).toBeUndefined();

    // Unauthenticated access rejected with 401
    expect((await request(app).get('/api/docs')).status).toBe(401);
    expect((await request(app).get(`/api/docs/${docId}/view`)).status).toBe(401);
    expect((await request(app).get(`/api/docs/${docId}/download`)).status).toBe(401);

    // Bob cannot list, view, or download Alice's unshared doc -> 404 (not 403)
    const bobList = await bob.agent.get('/api/docs');
    expect(bobList.status).toBe(200);
    expect(bobList.body.owned).toHaveLength(0);
    expect(bobList.body.shared).toHaveLength(0);

    expect((await bob.agent.get(`/api/docs/${docId}/view`)).status).toBe(404);
    expect((await bob.agent.get(`/api/docs/${docId}/download`)).status).toBe(404);

    // Unknown ID and malformed ID both return 404
    expect((await bob.agent.get('/api/docs/nonexistentdocid12345/view')).status).toBe(404);
    expect((await bob.agent.get('/api/docs/bad!/view')).status).toBe(404);
  });

  test('G2: Share grants access, re-sharing updates single record, and revoke blocks immediately', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const uploadRes = await alice.agent
      .post('/api/docs')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('hello shared world'), {
        filename: 'notes.txt',
        contentType: 'text/plain',
      });
    const docId = uploadRes.body.document._id;

    // Share as view
    const share1 = await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'view' });
    expect(share1.status).toBe(200);
    expect(share1.body.share.permission).toBe('view');

    // Bob can view
    const viewUrl = `/api/docs/${docId}/view`;
    expect((await bob.agent.get(viewUrl)).status).toBe(200);

    // Re-sharing updates the same Share record instead of creating duplicates
    const share2 = await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob', permission: 'download' });
    expect(share2.status).toBe(200);
    expect(share2.body.share.permission).toBe('download');
    expect(await Share.countByDocument(docId)).toBe(1);

    // Owner revokes Bob's access
    const revokeRes = await alice.agent
      .delete(`/api/docs/${docId}/share/${bob.user.id}`)
      .set('x-csrf-token', alice.csrf);
    expect(revokeRes.status).toBe(200);

    // Same URL immediately fails with 404
    expect((await bob.agent.get(viewUrl)).status).toBe(404);
    expect((await bob.agent.get(`/api/docs/${docId}/download`)).status).toBe(404);
  });

  test('G3: View-only user succeeds on /view (inline) and is refused on /download (attachment)', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const uploadRes = await alice.agent
      .post('/api/docs')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('%PDF-1.4 fake pdf content'), {
        filename: 'report.pdf',
        contentType: 'application/pdf',
      });
    const docId = uploadRes.body.document._id;

    await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'view' });

    const viewRes = await bob.agent.get(`/api/docs/${docId}/view`);
    expect(viewRes.status).toBe(200);
    expect(viewRes.headers['content-disposition']).toMatch(/^inline;/);
    expect(viewRes.headers['x-content-type-options']).toBe('nosniff');

    const dlRes = await bob.agent.get(`/api/docs/${docId}/download`);
    expect(dlRes.status).toBe(403);

    // Upgrade to download -> /download works with attachment header
    await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'download' });

    const dlAllowedRes = await bob.agent.get(`/api/docs/${docId}/download`);
    expect(dlAllowedRes.status).toBe(200);
    expect(dlAllowedRes.headers['content-disposition']).toMatch(/^attachment;/);
    expect(dlAllowedRes.headers['x-content-type-options']).toBe('nosniff');
  });

  test('G4: Non-owner cannot share, revoke, or delete; client ownerId is ignored; admin can delete', async () => {
    const app = createApp();
    await seedAdmin({
      ADMIN_USERNAME: 'admin',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });
    const carol = await signupAndGetAgent(app, { username: 'carol', email: 'carol@example.com' });
    const admin = await loginAndGetAgent(app, {
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });

    // Alice uploads while attempting to spoof ownerId in form field
    const uploadRes = await alice.agent
      .post('/api/docs')
      .set('x-csrf-token', alice.csrf)
      .field('ownerId', bob.user.id)
      .attach('file', Buffer.from('owned by alice'), {
        filename: 'contract.txt',
        contentType: 'text/plain',
      });
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.document.ownerId).toBe(alice.user.id);
    const docId = uploadRes.body.document._id;

    // Unshared Carol cannot share or delete -> 404
    expect(
      (
        await carol.agent
          .post(`/api/docs/${docId}/share`)
          .set('x-csrf-token', carol.csrf)
          .send({ identifier: 'bob@example.com', permission: 'view' })
      ).status
    ).toBe(404);
    expect(
      (await carol.agent.delete(`/api/docs/${docId}`).set('x-csrf-token', carol.csrf)).status
    ).toBe(404);

    // Share with Bob (download), Bob still cannot share, revoke, or delete -> 403
    await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'download' });

    expect(
      (
        await bob.agent
          .post(`/api/docs/${docId}/share`)
          .set('x-csrf-token', bob.csrf)
          .send({ identifier: 'carol@example.com', permission: 'view' })
      ).status
    ).toBe(403);
    expect(
      (
        await bob.agent
          .delete(`/api/docs/${docId}/share/${bob.user.id}`)
          .set('x-csrf-token', bob.csrf)
      ).status
    ).toBe(403);
    expect(
      (await bob.agent.delete(`/api/docs/${docId}`).set('x-csrf-token', bob.csrf)).status
    ).toBe(403);

    // Admin can delete document, and cleanup removes Document, Shares, and Storage file
    const dbDoc = await Document.findById(docId);
    const storagePath = dbDoc.storagePath;

    const adminDelete = await admin.agent
      .delete(`/api/docs/${docId}`)
      .set('x-csrf-token', admin.csrf);
    expect(adminDelete.status).toBe(200);

    expect(await Document.findById(docId)).toBeNull();
    expect(await Share.countByDocument(docId)).toBe(0);
    if (storagePath.startsWith('firestore-chunks/')) {
      const chunks = await getDb()
        .collection('fileChunks')
        .where('fileKey', '==', dbDoc.storedName)
        .get();
      expect(chunks.empty).toBe(true);
    } else {
      const [exists] = await getBucket().file(storagePath).exists();
      expect(exists).toBe(false);
    }
  });

  test('Phase 3: /api/documents/upload, /mine, /shared, and server-generated storedName', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const uploadRes = await alice.agent
      .post('/api/documents/upload')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('phase 3 content'), {
        filename: 'brief.pdf',
        contentType: 'application/pdf',
      });

    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.document.storedName).toBeUndefined();
    expect(uploadRes.body.document.storagePath).toBeUndefined();

    const docId = uploadRes.body.document._id;
    const dbDoc = await Document.findById(docId);
    expect(dbDoc.storedName).toMatch(/^[0-9a-f-]+\.pdf$/i);
    expect(dbDoc.storedName).not.toBe('brief.pdf');

    const mineRes = await alice.agent.get('/api/documents/mine');
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.documents).toHaveLength(1);

    await alice.agent
      .post(`/api/documents/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'download' });

    const sharedRes = await bob.agent.get('/api/documents/shared');
    expect(sharedRes.status).toBe(200);
    expect(sharedRes.body.documents).toHaveLength(1);
    expect(sharedRes.body.documents[0].permission).toBe('download');

    expect((await bob.agent.get(`/api/documents/${docId}/download`)).status).toBe(200);
  });

  test('Phase 4: GET /api/documents/:id/shares returns active shares to owner and blocks non-owners', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });
    const carol = await signupAndGetAgent(app, { username: 'carol', email: 'carol@example.com' });

    const uploadRes = await alice.agent
      .post('/api/documents/upload')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('share list doc'), {
        filename: 'list.txt',
        contentType: 'text/plain',
      });
    const docId = uploadRes.body.document._id;

    await alice.agent
      .post(`/api/documents/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'view' });

    const ownerShares = await alice.agent.get(`/api/documents/${docId}/shares`);
    expect(ownerShares.status).toBe(200);
    expect(ownerShares.body.shares).toHaveLength(1);
    expect(ownerShares.body.shares[0].status).toBe('active');
    expect(ownerShares.body.shares[0].permission).toBe('view');

    // Shared user (Bob) and unshared user (Carol) cannot list document shares
    expect((await bob.agent.get(`/api/documents/${docId}/shares`)).status).toBe(403);
    expect((await carol.agent.get(`/api/documents/${docId}/shares`)).status).toBe(404);
  });

  test('Phase 5: DELETE /api/documents/:id/shares/:shareId marks share revoked and blocks old URLs immediately', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const docId = (
      await alice.agent
        .post('/api/documents/upload')
        .set('x-csrf-token', alice.csrf)
        .attach('file', Buffer.from('revoke by shareId'), {
          filename: 'revokeme.txt',
          contentType: 'text/plain',
        })
    ).body.document._id;

    const shareRes = await alice.agent
      .post(`/api/documents/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'download' });
    const shareId = shareRes.body.share._id;

    const viewUrl = `/api/documents/${docId}/view`;
    const downloadUrl = `/api/documents/${docId}/download`;
    expect((await bob.agent.get(viewUrl)).status).toBe(200);
    expect((await bob.agent.get(downloadUrl)).status).toBe(200);

    // Revoke by shareId
    const revokeRes = await alice.agent
      .delete(`/api/documents/${docId}/shares/${shareId}`)
      .set('x-csrf-token', alice.csrf);
    expect(revokeRes.status).toBe(200);

    // Old URLs fail immediately
    expect((await bob.agent.get(viewUrl)).status).toBe(404);
    expect((await bob.agent.get(downloadUrl)).status).toBe(404);

    // Share record retains revoked status and revokedAt timestamp
    const dbShare = await Share.findById(shareId);
    expect(dbShare.status).toBe('revoked');
    expect(dbShare.revokedAt).toBeInstanceOf(Date);

    // Excluded from active share lists
    expect((await bob.agent.get('/api/documents/shared')).body.documents).toHaveLength(0);
    expect((await alice.agent.get(`/api/documents/${docId}/shares`)).body.shares).toHaveLength(0);
  });
});
