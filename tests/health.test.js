const request = require('supertest');
const { createApp } = require('../app');
const { validateEnv, resetEnvCache } = require('../config/env');
const { setupTestDB, teardownTestDB } = require('./setup');
const { getBucket } = require('../config/firebase');

describe('Scaffold, Env Validation, Firebase & Error Handling', () => {
  beforeAll(async () => {
    await setupTestDB();
  });

  afterAll(async () => {
    await teardownTestDB();
  });

  test('GET /health returns 200 ok', async () => {
    const app = createApp();
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
  });

  test('Unknown API route returns 404 without stack trace', async () => {
    const app = createApp();
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'Not found' });
    expect(JSON.stringify(res.body)).not.toContain('Error:');
  });

  test('Firebase Storage bucket is initialized', () => {
    const bucket = getBucket();
    expect(bucket).toBeDefined();
    expect(typeof bucket.file).toBe('function');
  });

  test('validateEnv fails safely when SESSION_SECRET or Firebase config is missing', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'proj',
        FIREBASE_CLIENT_EMAIL: 'sa@proj.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: 'key',
        FIREBASE_STORAGE_BUCKET: 'proj.appspot.com',
      })
    ).toThrow(/Invalid environment configuration/);

    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        SESSION_SECRET: 'a-very-long-production-session-secret-32-chars',
      })
    ).toThrow(/FIREBASE_PROJECT_ID/);
  });

  test('validateEnv succeeds in production without FIREBASE_STORAGE_BUCKET (Spark plan fallback)', () => {
    const parsed = validateEnv({
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'proj',
      FIREBASE_CLIENT_EMAIL: 'sa@proj.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: 'key',
      SESSION_SECRET: 'a-very-long-production-session-secret-32-chars',
    });
    expect(parsed.firebaseStorageEnabled).toBe(false);
    expect(parsed.STORAGE_BACKEND).toBe('auto');
  });

  test('validateEnv fails when SESSION_SECRET is too short or placeholder in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'proj',
        FIREBASE_CLIENT_EMAIL: 'sa@proj.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: 'key',
        FIREBASE_STORAGE_BUCKET: 'proj.appspot.com',
        SESSION_SECRET: 'replace-with-at-least-32-char-random-secret',
      })
    ).toThrow(/placeholder/);
  });

  test('validateEnv fails when only one Google OAuth credential is provided', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        FIREBASE_PROJECT_ID: 'proj',
        FIREBASE_CLIENT_EMAIL: 'sa@proj.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: 'key',
        FIREBASE_STORAGE_BUCKET: 'proj.appspot.com',
        SESSION_SECRET: 'dev-secret-at-least-16-chars',
        GOOGLE_CLIENT_ID: 'only-id',
      })
    ).toThrow(/GOOGLE_CLIENT_SECRET/);
  });

  test('validateEnv rejects MAX_UPLOAD_BYTES above 10 MB', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'test',
        SESSION_SECRET: 'test-secret-123456',
        MAX_UPLOAD_BYTES: String(11 * 1024 * 1024),
      })
    ).toThrow(/MAX_UPLOAD_BYTES/);
  });

  test('validateEnv supports MAX_FILE_SIZE and CORS_ORIGIN allowlist', async () => {
    const parsed = validateEnv({
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-secret-123456',
      MAX_FILE_SIZE: '5242880',
      CORS_ORIGIN: 'https://app.example.com, https://admin.example.com',
    });
    expect(parsed.MAX_FILE_SIZE).toBe(5242880);
    expect(parsed.MAX_UPLOAD_BYTES).toBe(5242880);
    expect(parsed.corsOrigins).toEqual(['https://app.example.com', 'https://admin.example.com']);

    process.env.CORS_ORIGIN = 'https://app.example.com';
    resetEnvCache();
    const app = createApp();

    const allowedRes = await request(app)
      .get('/health')
      .set('Origin', 'https://app.example.com');
    expect(allowedRes.headers['access-control-allow-origin']).toBe('https://app.example.com');
    expect(allowedRes.headers['access-control-allow-credentials']).toBe('true');

    const blockedRes = await request(app)
      .get('/health')
      .set('Origin', 'https://evil.example.com');
    expect(blockedRes.headers['access-control-allow-origin']).toBeUndefined();

    delete process.env.CORS_ORIGIN;
    resetEnvCache();
  });
});
