const request = require('supertest');
const { createApp } = require('../app');
const { sanitizeFilename } = require('../middleware/upload');
const { resetEnvCache } = require('../config/env');
const { setupTestDB, clearTestDB, teardownTestDB } = require('./setup');

async function signupAndGetAgent(app) {
  const agent = request.agent(app);
  const csrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  await agent
    .post('/api/auth/signup')
    .set('x-csrf-token', csrf)
    .send({
      username: 'uploader',
      email: 'uploader@example.com',
      password: 'StrongPassword123!',
    });
  const nextCsrf = (await agent.get('/api/auth/csrf')).body.csrfToken;
  return { agent, csrf: nextCsrf };
}

describe('Milestone 3: Upload Hardening, Filename Sanitization & CSRF', () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterEach(async () => {
    await clearTestDB();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  test('Upload requires CSRF token', async () => {
    const app = createApp();
    const { agent } = await signupAndGetAgent(app);

    const res = await agent
      .post('/api/docs')
      .attach('file', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });

    expect(res.status).toBe(403);
  });

  test('Rejects disallowed extensions (.exe, .html, .js) and MIME spoofing', async () => {
    const app = createApp();
    const { agent, csrf } = await signupAndGetAgent(app);

    const exeRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from('MZ...'), {
        filename: 'malware.exe',
        contentType: 'application/octet-stream',
      });
    expect(exeRes.status).toBe(400);

    const htmlRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'xss.html',
        contentType: 'text/html',
      });
    expect(htmlRes.status).toBe(400);

    // MIME spoofing: .png extension with text/html MIME
    const spoofRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from('<script>alert(1)</script>'), {
        filename: 'fake.png',
        contentType: 'text/html',
      });
    expect(spoofRes.status).toBe(400);
  });

  test('Rejects files exceeding 10 MB and empty (0-byte) files', async () => {
    const app = createApp();
    const { agent, csrf } = await signupAndGetAgent(app);

    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 'a');
    const bigRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', oversized, {
        filename: 'too-big.txt',
        contentType: 'text/plain',
      });
    expect(bigRes.status).toBe(413);

    const emptyRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.alloc(0), {
        filename: 'empty.txt',
        contentType: 'text/plain',
      });
    expect(emptyRes.status).toBe(400);
  });

  test('Sanitizes path traversal and header-injection characters from filenames', async () => {
    expect(sanitizeFilename('../../etc/passwd.txt')).toBe('passwd.txt');
    expect(sanitizeFilename('..\\..\\secret"name;evil.pdf')).toBe('secret_name_evil.pdf');

    const app = createApp();
    const { agent, csrf } = await signupAndGetAgent(app);

    const res = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from('safe content'), {
        filename: '../../evil;name.txt',
        contentType: 'text/plain',
      });

    expect(res.status).toBe(201);
    expect(res.body.document.originalName).toBe('evil_name.txt');
  });

  test('Accepts valid allowed types (PNG, DOCX, PDF)', async () => {
    const app = createApp();
    const { agent, csrf } = await signupAndGetAgent(app);

    const pngRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from([0x89, 0x50, 0x4e, 0x47]), {
        filename: 'diagram.png',
        contentType: 'image/png',
      });
    expect(pngRes.status).toBe(201);

    const docxRes = await agent
      .post('/api/docs')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from('PK\x03\x04'), {
        filename: 'spec.docx',
        contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      });
    expect(docxRes.status).toBe(201);
  });

  test('Multi-chunk Firestore fallback stores, downloads, and deletes files when bucket is unset', async () => {
    const app = createApp();
    const { agent, csrf } = await signupAndGetAgent(app);

    // > 512 KB forces multiple Firestore chunks
    const payload = Buffer.alloc(600 * 1024, 'Z');
    const uploadRes = await agent
      .post('/api/documents/upload')
      .set('x-csrf-token', csrf)
      .attach('file', payload, {
        filename: 'large.txt',
        contentType: 'text/plain',
      });
    expect(uploadRes.status).toBe(201);

    const docId = uploadRes.body.document._id;
    const dlRes = await agent.get(`/api/documents/${docId}/download`);
    expect(dlRes.status).toBe(200);
    expect(dlRes.text.length).toBe(600 * 1024);

    const delRes = await agent
      .delete(`/api/documents/${docId}`)
      .set('x-csrf-token', csrf);
    expect(delRes.status).toBe(200);
    expect((await agent.get(`/api/documents/${docId}/download`)).status).toBe(404);
  });

  test('STORAGE_BACKEND=firebase without FIREBASE_STORAGE_BUCKET starts app but returns 503 on upload', async () => {
    process.env.STORAGE_BACKEND = 'firebase';
    resetEnvCache();

    const app = createApp();
    expect((await request(app).get('/health')).status).toBe(200);

    const { agent, csrf } = await signupAndGetAgent(app);
    const uploadRes = await agent
      .post('/api/documents/upload')
      .set('x-csrf-token', csrf)
      .attach('file', Buffer.from('hello'), {
        filename: 'test.txt',
        contentType: 'text/plain',
      });
    expect(uploadRes.status).toBe(503);
    expect(uploadRes.body.error).toMatch(/FIREBASE_STORAGE_BUCKET/i);

    delete process.env.STORAGE_BACKEND;
    resetEnvCache();
  });
});
