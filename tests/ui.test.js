const request = require('supertest');
const { createApp } = require('../app');
const { seedAdmin } = require('../config/seedAdmin');
const { resetEnvCache } = require('../config/env');
const { setupTestDB, clearTestDB, teardownTestDB } = require('./setup');

async function signupAndGetAgent(app, { username, email }) {
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  const res = await agent
    .post('/api/auth/signup')
    .set('x-csrf-token', csrf)
    .send({ username, email, password: 'StrongPassword123!' });
  expect(res.status).toBe(201);
  const nextCsrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  return { agent, csrf: nextCsrf, user: res.body.user };
}

describe('Milestone 5: Minimal EJS UI Pages', () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterEach(async () => {
    await clearTestDB();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  test('Public /login and /signup pages render with CSRF token and no admin role selector', async () => {
    const app = createApp();
    const loginRes = await request(app).get('/login');
    expect(loginRes.status).toBe(200);
    expect(loginRes.text).toContain('Sign in to your vault');
    expect(loginRes.text).toContain('name="csrf-token"');
    expect(loginRes.text).toContain('Demo Accounts');
    expect(loginRes.text).toContain('admin@trustvault.demo');
    expect(loginRes.text).toContain('partner@external.demo');

    const signupRes = await request(app).get('/signup');
    expect(signupRes.status).toBe(200);
    expect(signupRes.text).toContain('Create your account');
    expect(signupRes.text).not.toContain('value="admin"');
  });

  test('Google OAuth button appears on /login and /signup when configured', async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/api/auth/google/callback';
    resetEnvCache();

    const app = createApp();
    const loginRes = await request(app).get('/login');
    expect(loginRes.text).toContain('Continue with Google');

    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALLBACK_URL;
    resetEnvCache();
  });

  test('Unauthenticated /dashboard and /audit redirect to /login', async () => {
    const app = createApp();
    const dashRes = await request(app).get('/dashboard');
    expect(dashRes.status).toBe(302);
    expect(dashRes.headers.location).toBe('/login');

    const auditRes = await request(app).get('/audit');
    expect(auditRes.status).toBe(302);
    expect(auditRes.headers.location).toBe('/login');
  });

  test('Authenticated /dashboard shows My Documents, Shared With Me, and /audit scopes Verify button to admin', async () => {
    const app = createApp();
    await seedAdmin({
      ADMIN_USERNAME: 'admin',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const uploadRes = await alice.agent
      .post('/api/docs')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('ui test doc'), {
        filename: 'handbook.txt',
        contentType: 'text/plain',
      });
    const docId = uploadRes.body.document._id;

    await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'view' });

    // Bob's dashboard shows handbook.txt under Shared With Me as View Only without download link
    const bobDash = await bob.agent.get('/dashboard');
    expect(bobDash.status).toBe(200);
    expect(bobDash.text).toContain('handbook.txt');
    expect(bobDash.text).toContain('View Only');
    expect(bobDash.text).not.toContain(`/api/docs/${docId}/download`);

    // Normal user /audit does not show Verify Audit Chain button
    const aliceAudit = await alice.agent.get('/audit');
    expect(aliceAudit.status).toBe(200);
    expect(aliceAudit.text).not.toContain('Verify Audit Chain');

    // Admin /audit shows Verify Audit Chain button
    const adminAgent = request.agent(app);
    const adminCsrf = (await adminAgent.get('/api/auth/csrf')).body.csrfToken;
    await adminAgent
      .post('/api/auth/login')
      .set('x-csrf-token', adminCsrf)
      .send({ email: 'admin@example.com', password: 'AdminPassword123!' });

    const adminAudit = await adminAgent.get('/audit');
    expect(adminAudit.status).toBe(200);
    expect(adminAudit.text).toContain('Verify Audit Chain');
  });

  test('Phase 7: Dashboard renders sidebar, stat cards, search/filter, modals, and /profile', async () => {
    const app = createApp();
    expect((await request(app).get('/profile')).status).toBe(302);

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const dashRes = await alice.agent.get('/dashboard');
    expect(dashRes.status).toBe(200);
    expect(dashRes.text).toContain('Total Documents');
    expect(dashRes.text).toContain('Shared Documents');
    expect(dashRes.text).toContain('Received Documents');
    expect(dashRes.text).toContain('Recent Activities');
    expect(dashRes.text).toContain('id="doc-search"');
    expect(dashRes.text).toContain('id="share-modal"');
    expect(dashRes.text).toContain('id="preview-modal"');
    expect(dashRes.text).toContain('id="history-modal"');
    expect(dashRes.text).toContain('href="/profile"');

    const profileRes = await alice.agent.get('/profile');
    expect(profileRes.status).toBe(200);
    expect(profileRes.text).toContain('alice@example.com');
    expect(profileRes.text).toContain('Account Profile');
  });

  test('Dedicated /documents and /shared pages enforce auth and render real document data', async () => {
    const app = createApp();
    expect((await request(app).get('/documents')).status).toBe(302);
    expect((await request(app).get('/shared')).status).toBe(302);

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    const docId = (
      await alice.agent
        .post('/api/documents/upload')
        .set('x-csrf-token', alice.csrf)
        .attach('file', Buffer.from('enterprise ui doc'), {
          filename: 'policy.pdf',
          contentType: 'application/pdf',
        })
    ).body.document._id;

    await alice.agent
      .post(`/api/documents/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'view' });

    const aliceDocs = await alice.agent.get('/documents');
    expect(aliceDocs.status).toBe(200);
    expect(aliceDocs.text).toContain('policy.pdf');
    expect(aliceDocs.text).toContain('id="owned-grid-view"');

    const bobShared = await bob.agent.get('/shared');
    expect(bobShared.status).toBe(200);
    expect(bobShared.text).toContain('policy.pdf');
    expect(bobShared.text).toContain('alice@example.com');
    expect(bobShared.text).toContain('View Only');
    expect(bobShared.text).toContain('id="shared-grid-view"');
    expect(bobShared.text).not.toContain(`/api/documents/${docId}/download`);

    const aliceDash = await alice.agent.get('/dashboard');
    expect(aliceDash.text).toContain('Recent Activity');
    expect(aliceDash.text).toContain('Uploaded');
    expect(aliceDash.text).toContain('id="activity-grid-view"');

    const aliceAudit = await alice.agent.get('/audit');
    expect(aliceAudit.status).toBe(200);
    expect(aliceAudit.text).toContain('id="audit-grid-view"');
    expect(aliceAudit.text).toContain('policy.pdf');
    expect(aliceAudit.text).not.toContain('<th>Hash</th>');
    expect(aliceAudit.text).toContain('Filter by Date');
    expect(aliceAudit.text).not.toContain('id="audit-date-to"');
    expect(aliceAudit.text).toContain('id="audit-sort"');
    expect(aliceAudit.text).toContain('Name (A-Z)');
    expect(aliceAudit.text).toMatch(/\d{4}-\d{2}-\d{2}, \d{2}:\d{2}/);
  });
});
