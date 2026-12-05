const request = require('supertest');
const mongoose = require('mongoose');
const { createApp } = require('../app');
const { AuditLog } = require('../models/AuditLog');
const { AuditHead } = require('../models/AuditHead');
const { seedAdmin } = require('../config/seedAdmin');
const {
  GENESIS_HASH,
  recordAudit,
  verifyAuditChain,
} = require('../services/auditService');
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

describe('Milestone 4: Tamper-Evident Audit Trail (G5)', () => {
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

  test('All 9 audit actions create exactly one entry each and form a valid GENESIS-linked hash chain', async () => {
    const app = createApp();
    await seedAdmin({
      ADMIN_USERNAME: 'admin',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });
    const admin = await loginAndGetAgent(app, {
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    }); // 1: login (admin)

    // 2: denied (wrong password)
    const badAgent = request.agent(app);
    const badCsrf = (await badAgent.get('/api/auth/csrf')).body.csrfToken;
    await badAgent
      .post('/api/auth/login')
      .set('x-csrf-token', badCsrf)
      .send({ email: 'alice@example.com', password: 'WrongPassword!' });

    // 3: upload
    const uploadRes = await alice.agent
      .post('/api/docs')
      .set('x-csrf-token', alice.csrf)
      .attach('file', Buffer.from('audit test doc'), {
        filename: 'audit.txt',
        contentType: 'text/plain',
      });
    const docId = uploadRes.body.document._id;

    // 4: share
    await alice.agent
      .post(`/api/docs/${docId}/share`)
      .set('x-csrf-token', alice.csrf)
      .send({ identifier: 'bob@example.com', permission: 'download' });

    // 5: view
    await bob.agent.get(`/api/docs/${docId}/view`);

    // 6: download
    await bob.agent.get(`/api/docs/${docId}/download`);

    // 7: revoke
    await alice.agent
      .delete(`/api/docs/${docId}/share/${bob.user.id}`)
      .set('x-csrf-token', alice.csrf);

    // 8: delete
    await alice.agent.delete(`/api/docs/${docId}`).set('x-csrf-token', alice.csrf);

    // 9: logout
    await alice.agent.post('/api/auth/logout').set('x-csrf-token', alice.csrf);

    const entries = await AuditLog.find().sort({ seq: 1 }).lean();
    expect(entries.map((e) => e.action)).toEqual([
      'login',
      'denied',
      'upload',
      'share',
      'view',
      'download',
      'revoke',
      'delete',
      'logout',
    ]);
    expect(entries[0].seq).toBe(1);
    expect(entries[0].prevHash).toBe(GENESIS_HASH);

    // Admin verify endpoint reports valid chain
    const verifyRes = await admin.agent.get('/api/audit/verify');
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body).toEqual({
      valid: true,
      totalEntries: 9,
      firstBrokenSeq: null,
      reason: null,
    });
  });

  test('Append-only enforcement: Mongoose update/delete operations on AuditLog are rejected', async () => {
    const entry = await recordAudit({
      actor: new mongoose.Types.ObjectId(),
      action: 'login',
      ip: '127.0.0.1',
    });

    await expect(
      AuditLog.updateOne({ _id: entry._id }, { $set: { action: 'logout' } })
    ).rejects.toThrow(/append-only/i);

    await expect(
      AuditLog.updateMany({}, { $set: { ip: '0.0.0.0' } })
    ).rejects.toThrow(/append-only/i);

    await expect(
      AuditLog.findOneAndUpdate({ _id: entry._id }, { $set: { action: 'logout' } })
    ).rejects.toThrow(/append-only/i);

    await expect(AuditLog.deleteOne({ _id: entry._id })).rejects.toThrow(/append-only/i);
    await expect(AuditLog.deleteMany({})).rejects.toThrow(/append-only/i);
    await expect(AuditLog.findOneAndDelete({ _id: entry._id })).rejects.toThrow(/append-only/i);
  });

  test('Tampering detection: modifying or deleting a stored entry breaks /api/audit/verify', async () => {
    const app = createApp();
    await seedAdmin({
      ADMIN_USERNAME: 'admin',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });
    const admin = await loginAndGetAgent(app, {
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });

    await recordAudit({ actor: admin.user.id, action: 'upload', ip: '127.0.0.1' });
    await recordAudit({ actor: admin.user.id, action: 'view', ip: '127.0.0.1' });

    // Tamper with seq=2 directly at the MongoDB driver level
    await mongoose.connection.db
      .collection('auditlogs')
      .updateOne({ seq: 2 }, { $set: { action: 'delete' } });

    const verifyTampered = await admin.agent.get('/api/audit/verify');
    expect(verifyTampered.status).toBe(200);
    expect(verifyTampered.body.valid).toBe(false);
    expect(verifyTampered.body.firstBrokenSeq).toBe(2);
    expect(verifyTampered.body.reason).toMatch(/tampered/i);

    // Deleting a middle entry causes sequence discontinuity detection
    await mongoose.connection.db.collection('auditlogs').deleteOne({ seq: 2 });
    const verifyGap = await admin.agent.get('/api/audit/verify');
    expect(verifyGap.body.valid).toBe(false);
    expect(verifyGap.body.firstBrokenSeq).toBe(2);
    expect(verifyGap.body.reason).toMatch(/discontinuity/i);
  });

  test('Concurrent audit writes and duplicate seq (E11000) retries maintain an unbroken chain', async () => {
    // Simulate duplicate-key collision on the first insert attempt (as happens across instances)
    const realCreate = AuditLog.create.bind(AuditLog);
    let injectedConflict = false;
    jest.spyOn(AuditLog, 'create').mockImplementation(async (doc) => {
      if (!injectedConflict) {
        injectedConflict = true;
        const dupErr = new Error('E11000 duplicate key error');
        dupErr.code = 11000;
        throw dupErr;
      }
      return realCreate(doc);
    });

    const writes = [];
    for (let i = 0; i < 15; i += 1) {
      writes.push(
        recordAudit({
          actor: new mongoose.Types.ObjectId(),
          action: 'view',
          ip: `10.0.0.${i}`,
        })
      );
    }

    await Promise.all(writes);
    expect(injectedConflict).toBe(true);

    const verification = await verifyAuditChain();
    expect(verification).toEqual({
      valid: true,
      totalEntries: 15,
      firstBrokenSeq: null,
      reason: null,
    });
  });

  test('Audit access control: normal user sees only own document logs; /verify is admin-only', async () => {
    const app = createApp();
    await seedAdmin({
      ADMIN_USERNAME: 'admin',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });
    const admin = await loginAndGetAgent(app, {
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });

    // Unauthenticated rejected
    expect((await request(app).get('/api/audit')).status).toBe(401);
    expect((await request(app).get('/api/audit/verify')).status).toBe(401);

    // Normal user cannot call /verify
    expect((await alice.agent.get('/api/audit/verify')).status).toBe(403);

    // Alice and Bob each upload a document
    const aliceDoc = (
      await alice.agent
        .post('/api/docs')
        .set('x-csrf-token', alice.csrf)
        .attach('file', Buffer.from('alice'), { filename: 'alice.txt', contentType: 'text/plain' })
    ).body.document._id;

    const bobDoc = (
      await bob.agent
        .post('/api/docs')
        .set('x-csrf-token', bob.csrf)
        .attach('file', Buffer.from('bob'), { filename: 'bob.txt', contentType: 'text/plain' })
    ).body.document._id;

    // Alice only sees logs for aliceDoc
    const aliceAudit = await alice.agent.get('/api/audit');
    expect(aliceAudit.status).toBe(200);
    expect(aliceAudit.body.logs).toHaveLength(1);
    expect(aliceAudit.body.logs[0].documentId).toBe(aliceDoc);

    // Admin sees all logs (admin login + alice upload + bob upload = 3)
    const adminAudit = await admin.agent.get('/api/audit');
    expect(adminAudit.status).toBe(200);
    expect(adminAudit.body.logs.length).toBe(3);
    expect(adminAudit.body.logs.some((l) => l.documentId === bobDoc)).toBe(true);
  });

  test('Phase 6: AuditHead detects tail truncation, /api/documents/:id/audit, and /api/admin/audit/verify', async () => {
    const app = createApp();
    await seedAdmin({
      ADMIN_USERNAME: 'admin',
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'AdminPassword123!',
    });

    const alice = await signupAndGetAgent(app, { username: 'alice', email: 'alice@example.com' });
    const bob = await signupAndGetAgent(app, { username: 'bob', email: 'bob@example.com' });
    const admin = await loginAndGetAgent(app, {
      email: 'admin@example.com',
      password: 'AdminPassword123!',
    });

    const docId = (
      await alice.agent
        .post('/api/documents/upload')
        .set('x-csrf-token', alice.csrf)
        .attach('file', Buffer.from('phase 6 audit'), {
          filename: 'p6.txt',
          contentType: 'text/plain',
        })
    ).body.document._id;

    // Owner and admin can fetch per-document audit logs; non-owner cannot
    const ownerDocAudit = await alice.agent.get(`/api/documents/${docId}/audit`);
    expect(ownerDocAudit.status).toBe(200);
    expect(ownerDocAudit.body.logs).toHaveLength(1);
    expect(ownerDocAudit.body.logs[0].action).toBe('upload');

    expect((await bob.agent.get(`/api/documents/${docId}/audit`)).status).toBe(404);
    expect((await alice.agent.get('/api/admin/audit/verify')).status).toBe(403);

    const adminVerify = await admin.agent.get('/api/admin/audit/verify');
    expect(adminVerify.status).toBe(200);
    expect(adminVerify.body.valid).toBe(true);

    const head = await AuditHead.findById('audit-chain-head').lean();
    expect(head).not.toBeNull();
    expect(head.sequenceNumber).toBe(adminVerify.body.totalEntries);

    // Deleting the tail entry directly in MongoDB is caught by AuditHead mismatch
    await mongoose.connection.db
      .collection('auditlogs')
      .deleteOne({ seq: head.sequenceNumber });

    const afterTruncate = await admin.agent.get('/api/admin/audit/verify');
    expect(afterTruncate.body.valid).toBe(false);
    expect(afterTruncate.body.reason).toMatch(/AuditHead mismatch/i);
  });
});
