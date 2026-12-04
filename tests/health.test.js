const request = require('supertest');
const { createApp } = require('../app');
const { validateEnv } = require('../config/env');
const { setupTestDB, teardownTestDB } = require('./setup');
const { getBucket } = require('../config/db');

describe('Milestone 1: Scaffold, Env Validation, DB & Error Handling', () => {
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

  test('GridFSBucket is initialized after DB connection', () => {
    const bucket = getBucket();
    expect(bucket).toBeDefined();
    expect(bucket.s.options.bucketName).toBe('uploads');
  });

  test('validateEnv fails safely when SESSION_SECRET is missing', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://localhost:27017/tv',
      })
    ).toThrow(/Invalid environment configuration/);
  });

  test('validateEnv fails when SESSION_SECRET is too short or placeholder in production', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://localhost:27017/tv',
        SESSION_SECRET: 'replace-with-at-least-32-char-random-secret',
      })
    ).toThrow(/placeholder/);
  });

  test('validateEnv fails when only one Google OAuth credential is provided', () => {
    expect(() =>
      validateEnv({
        NODE_ENV: 'development',
        MONGODB_URI: 'mongodb://localhost:27017/tv',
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
});
