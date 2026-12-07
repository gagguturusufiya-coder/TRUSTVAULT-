const request = require('supertest');
const bcrypt = require('bcrypt');
const passport = require('passport');
const { createApp } = require('../app');
const User = require('../models/User');
const { getDb } = require('../config/firebase');
const { FirestoreSessionStore, SESSIONS_COLLECTION } = require('../services/sessionStore');
const { seedAdmin } = require('../config/seedAdmin');
const { findOrCreateGoogleUser } = require('../config/passport');
const { resetEnvCache } = require('../config/env');
const { setupTestDB, clearTestDB, teardownTestDB } = require('./setup');

function extractSessionCookie(res) {
  const cookies = res.headers['set-cookie'] || [];
  const sidCookie = cookies.find((c) => c.startsWith('trustvault.sid='));
  return sidCookie || null;
}

function extractSidValue(cookieStr) {
  if (!cookieStr) return null;
  const match = cookieStr.match(/trustvault\.sid=([^;]+)/);
  return match ? match[1] : null;
}

describe('Milestone 2: Authentication, Sessions, Google OAuth & Security Middleware', () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterEach(async () => {
    await clearTestDB();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  test('Signup requires CSRF token and blocks missing/invalid token', async () => {
    const app = createApp();
    const res = await request(app).post('/api/auth/signup').send({
      username: 'alice',
      email: 'alice@example.com',
      password: 'Password123!',
    });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/CSRF/i);
  });

  test('Signup hashes password with bcrypt cost 12, ignores role escalation, and hides passwordHash', async () => {
    const app = createApp();
    const agent = request.agent(app);

    const csrfRes = await agent.get('/api/auth/csrf');
    const csrfToken = csrfRes.body.csrfToken;

    const res = await agent
      .post('/api/auth/signup')
      .set('x-csrf-token', csrfToken)
      .send({
        username: 'alice',
        email: 'alice@example.com',
        password: 'StrongPassword123!',
        role: 'admin', // Attempted privilege escalation
      });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('user');
    expect(res.body.user.passwordHash).toBeUndefined();

    const dbUser = await User.findByEmail('alice@example.com');
    expect(dbUser).not.toBeNull();
    expect(dbUser.role).toBe('user');
    expect(dbUser.passwordHash).toMatch(/^\$2[aby]\$12\$/);
    expect(await bcrypt.compare('StrongPassword123!', dbUser.passwordHash)).toBe(true);
  });

  test('Login regenerates session ID, sets httpOnly/SameSite=Lax cookie, and returns generic error on failure', async () => {
    const app = createApp();
    const agent = request.agent(app);

    const csrf1 = (await agent.get('/api/auth/csrf')).body.csrfToken;
    await agent
      .post('/api/auth/signup')
      .set('x-csrf-token', csrf1)
      .send({
        username: 'bob',
        email: 'bob@example.com',
        password: 'BobPassword123!',
      });

    // Logout so we have a clean pre-login session
    const csrfAfterSignup = (await agent.get('/api/auth/csrf')).body.csrfToken;
    await agent.post('/api/auth/logout').set('x-csrf-token', csrfAfterSignup);

    // Obtain a fresh pre-login session cookie and CSRF token
    const preLoginCsrfRes = await agent.get('/api/auth/csrf');
    const preLoginCookie = extractSessionCookie(preLoginCsrfRes);
    const preLoginSid = extractSidValue(preLoginCookie);
    const preLoginCsrf = preLoginCsrfRes.body.csrfToken;

    // Wrong password returns generic 401
    const badLogin = await agent
      .post('/api/auth/login')
      .set('x-csrf-token', preLoginCsrf)
      .send({ email: 'bob@example.com', password: 'WrongPassword!' });
    expect(badLogin.status).toBe(401);
    expect(badLogin.body.error).toBe('Invalid email or password');

    // Valid login regenerates session ID
    const goodLogin = await agent
      .post('/api/auth/login')
      .set('x-csrf-token', preLoginCsrf)
      .send({ email: 'bob@example.com', password: 'BobPassword123!' });

    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.user.email).toBe('bob@example.com');

    const postLoginCookie = extractSessionCookie(goodLogin);
    const postLoginSid = extractSidValue(postLoginCookie);
    expect(postLoginSid).toBeTruthy();
    expect(postLoginSid).not.toBe(preLoginSid);
    expect(postLoginCookie).toMatch(/HttpOnly/i);
    expect(postLoginCookie).toMatch(/SameSite=Lax/i);

    // /me works after login
    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.username).toBe('bob');
  });

  test('Logout destroys session and subsequent /me returns 401', async () => {
    const app = createApp();
    const agent = request.agent(app);

    const csrf1 = (await agent.get('/api/auth/csrf')).body.csrfToken;
    await agent
      .post('/api/auth/signup')
      .set('x-csrf-token', csrf1)
      .send({
        username: 'carol',
        email: 'carol@example.com',
        password: 'CarolPassword123!',
      });

    const csrf2 = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const logoutRes = await agent.post('/api/auth/logout').set('x-csrf-token', csrf2);
    expect(logoutRes.status).toBe(200);

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(401);
  });

  test('NoSQL injection payload in login is sanitized and rejected', async () => {
    const app = createApp();
    const agent = request.agent(app);

    const csrf1 = (await agent.get('/api/auth/csrf')).body.csrfToken;
    await agent
      .post('/api/auth/signup')
      .set('x-csrf-token', csrf1)
      .send({
        username: 'dave',
        email: 'dave@example.com',
        password: 'DavePassword123!',
      });

    const csrf2 = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const res = await agent
      .post('/api/auth/login')
      .set('x-csrf-token', csrf2)
      .send({
        email: { $ne: null },
        password: 'DavePassword123!',
      });

    expect(res.status).toBe(400);
  });

  test('seedAdmin is idempotent and creates an admin user from env vars', async () => {
    const env = {
      ADMIN_USERNAME: 'rootadmin',
      ADMIN_EMAIL: 'admin@trustvault.local',
      ADMIN_PASSWORD: 'SuperStrongAdminPassword123!',
    };

    const first = await seedAdmin(env);
    const second = await seedAdmin(env);

    expect(first.role).toBe('admin');
    expect(second.id).toBe(first.id);
    const count = await User.countByEmail('admin@trustvault.local');
    expect(count).toBe(1);
  });

  test('Google OAuth creates user with role=user, blocks password login, and callback establishes session', async () => {
    const googleUser = await findOrCreateGoogleUser({
      id: 'google-sub-12345',
      emails: [{ value: 'guser@example.com' }],
    });

    expect(googleUser.role).toBe('user');
    expect(googleUser.authProvider).toBe('google');
    expect(googleUser.passwordHash).toBeNull();

    // Unconfigured Google OAuth returns 503 safely
    const appUnconfigured = createApp();
    const unconfRes = await request(appUnconfigured).get('/api/auth/google');
    expect(unconfRes.status).toBe(503);

    // Google-only user cannot log in via password endpoint
    const agent = request.agent(appUnconfigured);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
    const pwAttempt = await agent
      .post('/api/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'guser@example.com', password: 'AnyPassword123!' });
    expect(pwAttempt.status).toBe(401);
    expect(pwAttempt.body.error).toBe('Invalid email or password');

    // Configured Google OAuth callback establishes a valid authenticated session
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/api/auth/google/callback';
    resetEnvCache();

    const appConfigured = createApp();
    jest.spyOn(passport, 'authenticate').mockImplementation((strategy, options, cb) => {
      return (req, res, next) => cb(null, googleUser);
    });

    const oauthAgent = request.agent(appConfigured);
    const cbRes = await oauthAgent.get('/api/auth/google/callback');
    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.location).toBe('/dashboard');

    const meRes = await oauthAgent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('guser@example.com');
    expect(meRes.body.user.role).toBe('user');

    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALLBACK_URL;
    resetEnvCache();
  });

  test('Rate limiter blocks excessive login attempts with 429', async () => {
    const app = createApp();
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;

    let lastStatus = 0;
    for (let i = 0; i < 16; i += 1) {
      const res = await agent
        .post('/api/auth/login')
        .set('x-csrf-token', csrf)
        .send({ email: 'nobody@example.com', password: 'wrong' });
      lastStatus = res.status;
    }

    expect(lastStatus).toBe(429);
  });

  test('POST /api/auth/register supports name field, forces user role, and authenticates session', async () => {
    const app = createApp();
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;

    const res = await agent
      .post('/api/auth/register')
      .set('x-csrf-token', csrf)
      .send({
        name: 'Alice Example',
        email: 'alice.reg@example.com',
        password: 'StrongPassword123!',
        role: 'admin',
      });

    expect(res.status).toBe(201);
    expect(res.body.user.name).toBe('Alice Example');
    expect(res.body.user.role).toBe('user');

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.email).toBe('alice.reg@example.com');
  });

  test('Session expiration prevents further access to protected routes', async () => {
    const app = createApp();
    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;

    await agent
      .post('/api/auth/register')
      .set('x-csrf-token', csrf)
      .send({
        name: 'Expiry User',
        email: 'expiry@example.com',
        password: 'StrongPassword123!',
      });

    expect((await agent.get('/api/auth/me')).status).toBe(200);

    // Expire all stored sessions in Firestore
    const sessionsSnap = await getDb().collection(SESSIONS_COLLECTION).get();
    await Promise.all(
      sessionsSnap.docs.map((d) =>
        getDb()
          .collection(SESSIONS_COLLECTION)
          .doc(d.id)
          .update({ expires: new Date(Date.now() - 60 * 1000) })
      )
    );

    expect((await agent.get('/api/auth/me')).status).toBe(401);
    expect((await agent.get('/api/documents/mine')).status).toBe(401);
  });

  test('Public Google OAuth allows any verified Google account, rejects unverified email, and redirects on failure', async () => {
    const g1 = await findOrCreateGoogleUser({
      id: 'google-sub-a1',
      displayName: 'Public User One',
      emails: [{ value: 'person1@gmail.com', verified: true }],
    });
    const g2 = await findOrCreateGoogleUser({
      id: 'google-sub-b2',
      displayName: 'Public User Two',
      emails: [{ value: 'person2@company.org', verified: true }],
    });

    expect(g1.role).toBe('user');
    expect(g1.name).toBe('Public User One');
    expect(g2.role).toBe('user');
    expect(g2.name).toBe('Public User Two');
    expect(g1._id.toString()).not.toBe(g2._id.toString());

    // Existing Google user logs back in cleanly
    const g1Again = await findOrCreateGoogleUser({
      id: 'google-sub-a1',
      displayName: 'Public User One',
      emails: [{ value: 'person1@gmail.com', verified: true }],
    });
    expect(g1Again._id.toString()).toBe(g1._id.toString());

    // Unverified Google email is rejected
    await expect(
      findOrCreateGoogleUser({
        id: 'google-sub-unverified',
        emails: [{ value: 'spoof@example.com', verified: false }],
      })
    ).rejects.toThrow(/verified email/i);

    // Failed OAuth callback redirects to /login?error=oauth_failed
    process.env.GOOGLE_CLIENT_ID = 'test-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
    process.env.GOOGLE_CALLBACK_URL = 'http://localhost:3000/api/auth/google/callback';
    resetEnvCache();

    const app = createApp();
    jest.spyOn(passport, 'authenticate').mockImplementation((strategy, options, cb) => {
      return (req, res, next) => cb(new Error('access_denied'), null);
    });

    const failRes = await request(app).get('/api/auth/google/callback');
    expect(failRes.status).toBe(302);
    expect(failRes.headers.location).toBe('/login?error=oauth_failed');

    delete process.env.GOOGLE_CLIENT_ID;
    delete process.env.GOOGLE_CLIENT_SECRET;
    delete process.env.GOOGLE_CALLBACK_URL;
    resetEnvCache();
  });

  test('FirestoreSessionStore handles Firestore Timestamp objects with toDate()', async () => {
    const sid = 'firestore-ts-sid';
    await getDb()
      .collection(SESSIONS_COLLECTION)
      .doc(sid)
      .set({
        session: JSON.stringify({ csrfToken: 'abc123', cookie: {} }),
        expires: { toDate: () => new Date(Date.now() + 60 * 1000) },
      });

    const store = new FirestoreSessionStore();
    const sess = await new Promise((resolve, reject) => {
      store.get(sid, (err, data) => (err ? reject(err) : resolve(data)));
    });
    expect(sess).not.toBeNull();
    expect(sess.csrfToken).toBe('abc123');
  });
});
