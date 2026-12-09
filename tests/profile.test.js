const request = require('supertest');
const { createApp } = require('../app');
const User = require('../models/User');
const { verifyAuditChain } = require('../services/auditService');
const { setupTestDB, clearTestDB, teardownTestDB } = require('./setup');

// Minimal valid 1x1 PNG header + bytes
const VALID_PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

// Minimal valid JPEG header + bytes
const VALID_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46,
  0x49, 0x46, 0x00, 0x01,
]);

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

describe('Profile Page, Edit Profile & Avatar Upload', () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterEach(async () => {
    await clearTestDB();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  test('Profile endpoints require authentication and render Edit/Change Photo UI', async () => {
    const app = createApp();
    expect((await request(app).get('/api/profile')).status).toBe(401);
    expect((await request(app).get('/api/profile/avatar')).status).toBe(401);
    expect((await request(app).get('/profile')).status).toBe(302);

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const pageRes = await alice.agent.get('/profile');
    expect(pageRes.status).toBe(200);
    expect(pageRes.text).toContain('Edit Profile');
    expect(pageRes.text).toContain('Change Photo');
    expect(pageRes.text).toContain('id="profile-logout-btn"');
    expect(pageRes.text).toContain('accept="image/png,image/jpeg,image/webp"');

    // Logout destroys session and redirects /profile to /login
    const logoutRes = await alice.agent
      .post('/api/auth/logout')
      .set('x-csrf-token', alice.csrf);
    expect(logoutRes.status).toBe(200);
    expect((await alice.agent.get('/api/profile')).status).toBe(401);
    const afterLogoutPage = await alice.agent.get('/profile');
    expect(afterLogoutPage.status).toBe(302);
    expect(afterLogoutPage.headers.location).toBe('/login');
  });

  test('PUT /api/profile updates name & username, blocks role/email spoofing, and persists across re-login', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });

    const updateRes = await alice.agent
      .put('/api/profile')
      .set('x-csrf-token', alice.csrf)
      .send({
        name: 'Alice Updated',
        username: 'alice_new',
        role: 'admin',
        email: 'hacked@example.com',
        authProvider: 'google',
      });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.user.name).toBe('Alice Updated');
    expect(updateRes.body.user.username).toBe('alice_new');
    expect(updateRes.body.user.role).toBe('user');
    expect(updateRes.body.user.email).toBe('alice@example.com');
    expect(updateRes.body.user.authProvider).toBe('local');

    // Refresh /profile reflects updated values
    const refreshed = await alice.agent.get('/profile');
    expect(refreshed.text).toContain('Alice Updated');
    expect(refreshed.text).toContain('alice_new');

    // Logout and log back in -> changes persist
    await alice.agent.post('/api/auth/logout').set('x-csrf-token', alice.csrf);

    const newAgent = request.agent(app);
    const csrf2 = (await newAgent.get('/api/auth/csrf')).body.csrfToken;
    const loginRes = await newAgent
      .post('/api/auth/login')
      .set('x-csrf-token', csrf2)
      .send({ email: 'alice@example.com', password: 'StrongPassword123!' });
    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.name).toBe('Alice Updated');
    expect(loginRes.body.user.username).toBe('alice_new');
  });

  test('User B cannot edit User A profile and duplicate usernames are rejected', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });

    // Bob tries to take Alice's username -> 409
    const dupRes = await bob.agent
      .put('/api/profile')
      .set('x-csrf-token', bob.csrf)
      .send({ name: 'Bob', username: 'alice' });
    expect(dupRes.status).toBe(409);

    // Bob passes Alice's userId in body -> only Bob's own profile is updated, Alice is untouched
    await bob.agent
      .put('/api/profile')
      .set('x-csrf-token', bob.csrf)
      .send({ id: alice.user.id, userId: alice.user.id, name: 'Bob Edited', username: 'bob2' });

    const dbAlice = await User.findById(alice.user.id);
    expect(dbAlice.username).toBe('alice');
  });

  test('POST /api/profile/avatar uploads valid PNG/JPEG, rejects invalid/spoofed/>5MB images, and keeps audit chain valid', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });

    // Rejects non-image extension
    const txtRes = await alice.agent
      .post('/api/profile/avatar')
      .set('x-csrf-token', alice.csrf)
      .attach('avatar', Buffer.from('not an image'), {
        filename: 'evil.txt',
        contentType: 'text/plain',
      });
    expect(txtRes.status).toBe(400);

    // Rejects spoofed magic bytes (.png containing HTML)
    const spoofRes = await alice.agent
      .post('/api/profile/avatar')
      .set('x-csrf-token', alice.csrf)
      .attach('avatar', Buffer.from('<script>alert(1)</script>'), {
        filename: 'fake.png',
        contentType: 'image/png',
      });
    expect(spoofRes.status).toBe(400);

    // Rejects > 5 MB image
    const tooBig = Buffer.concat([VALID_PNG, Buffer.alloc(5 * 1024 * 1024)]);
    const bigRes = await alice.agent
      .post('/api/profile/avatar')
      .set('x-csrf-token', alice.csrf)
      .attach('avatar', tooBig, {
        filename: 'huge.png',
        contentType: 'image/png',
      });
    expect(bigRes.status).toBe(413);

    // Accepts valid PNG and serves it securely
    const okRes = await alice.agent
      .post('/api/profile/avatar')
      .set('x-csrf-token', alice.csrf)
      .attach('avatar', VALID_PNG, {
        filename: '../../my-avatar.png',
        contentType: 'image/png',
      });
    expect(okRes.status).toBe(200);
    expect(okRes.body.user.hasAvatar).toBe(true);
    expect(okRes.body.user.avatarPath).toBeUndefined();

    const getAvatar = await alice.agent.get('/api/profile/avatar');
    expect(getAvatar.status).toBe(200);
    expect(getAvatar.headers['x-content-type-options']).toBe('nosniff');
    expect(getAvatar.headers['content-type']).toBe('image/png');

    // Replace with JPEG -> old avatar cleaned up, new JPEG served
    const jpegRes = await alice.agent
      .post('/api/profile/avatar')
      .set('x-csrf-token', alice.csrf)
      .attach('avatar', VALID_JPEG, {
        filename: 'photo.jpg',
        contentType: 'image/jpeg',
      });
    expect(jpegRes.status).toBe(200);

    const getJpeg = await alice.agent.get('/api/profile/avatar');
    expect(getJpeg.status).toBe(200);
    expect(getJpeg.headers['content-type']).toBe('image/jpeg');

    // Audit chain remains valid with profile/avatar entries
    const verify = await verifyAuditChain();
    expect(verify.valid).toBe(true);
  });

  test('GET /profile renders inline HTML (never triggers download) and PUT /api/profile/password updates password', async () => {
    const app = createApp();
    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });

    const profileRes = await alice.agent.get('/profile');
    expect(profileRes.status).toBe(200);
    expect(profileRes.headers['content-type']).toContain('text/html');
    expect(profileRes.headers['content-disposition']).toBe('inline');
    expect(profileRes.text).toContain('Change Password');

    const wrongPwd = await alice.agent
      .put('/api/profile/password')
      .set('x-csrf-token', alice.csrf)
      .send({ currentPassword: 'WrongPassword!', newPassword: 'NewStrongPassword123!' });
    expect(wrongPwd.status).toBe(401);

    const okPwd = await alice.agent
      .put('/api/profile/password')
      .set('x-csrf-token', alice.csrf)
      .send({ currentPassword: 'StrongPassword123!', newPassword: 'NewStrongPassword123!' });
    expect(okPwd.status).toBe(200);

    // Login with the new password works
    const loginAgent = request.agent(app);
    const loginCsrf = (await loginAgent.get('/api/auth/csrf')).body.csrfToken;
    const loginRes = await loginAgent
      .post('/api/auth/login')
      .set('x-csrf-token', loginCsrf)
      .send({ email: 'alice@example.com', password: 'NewStrongPassword123!' });
    expect(loginRes.status).toBe(200);
  });

  test('Forgot password and reset password flow updates password securely', async () => {
    const app = createApp();
    await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });

    const agent = request.agent(app);
    const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;

    const forgotRes = await agent
      .post('/api/auth/forgot-password')
      .set('x-csrf-token', csrf)
      .send({ email: 'alice@example.com' });
    expect(forgotRes.status).toBe(200);
    expect(forgotRes.body.resetUrl).toContain('resetToken=');

    const resetToken = new URL(forgotRes.body.resetUrl).searchParams.get('resetToken');
    const resetRes = await agent
      .post('/api/auth/reset-password')
      .set('x-csrf-token', csrf)
      .send({ token: resetToken, newPassword: 'ResetPassword123!' });
    expect(resetRes.status).toBe(200);

    // Token is single-use
    const reuseRes = await agent
      .post('/api/auth/reset-password')
      .set('x-csrf-token', csrf)
      .send({ token: resetToken, newPassword: 'AnotherPassword123!' });
    expect(reuseRes.status).toBe(400);

    // Login with reset password succeeds
    const loginRes = await agent
      .post('/api/auth/login')
      .set('x-csrf-token', csrf)
      .send({ email: 'alice@example.com', password: 'ResetPassword123!' });
    expect(loginRes.status).toBe(200);
  });
});
