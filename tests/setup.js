const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');
const { connectDB, disconnectDB } = require('../config/db');
const { resetEnvCache } = require('../config/env');

let localMongoServer = null;

async function setupTestDB() {
  process.env.NODE_ENV = 'test';
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars!!';
  resetEnvCache();

  let uri = process.env.MONGOD_URI;
  if (!uri) {
    localMongoServer = await MongoMemoryServer.create();
    uri = localMongoServer.getUri();
  }

  process.env.MONGODB_URI = uri;
  await connectDB(uri);
  return uri;
}

async function clearTestDB() {
  if (mongoose.connection.readyState !== 1) return;
  const collections = await mongoose.connection.db.collections();
  for (const collection of collections) {
    await collection.deleteMany({});
  }
}

async function teardownTestDB() {
  await disconnectDB();
  if (localMongoServer) {
    await localMongoServer.stop();
    localMongoServer = null;
  }
}

module.exports = {
  setupTestDB,
  clearTestDB,
  teardownTestDB,
};
