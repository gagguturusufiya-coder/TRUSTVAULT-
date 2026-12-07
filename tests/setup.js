const { initFirebase, resetFirebaseForTests } = require('../config/firebase');
const { resetEnvCache } = require('../config/env');

async function setupTestDB() {
  process.env.NODE_ENV = 'test';
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars!!';
  resetEnvCache();
  initFirebase();
}

async function clearTestDB() {
  resetFirebaseForTests();
}

async function teardownTestDB() {
  resetFirebaseForTests();
}

module.exports = {
  setupTestDB,
  clearTestDB,
  teardownTestDB,
};
