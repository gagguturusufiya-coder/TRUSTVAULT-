const fs = require('fs');
const path = require('path');
const { MongoMemoryServer } = require('mongodb-memory-server');

const dbPath = path.join(__dirname, '..', '.tmp-mongod');

module.exports = async function globalSetup() {
  fs.mkdirSync(dbPath, { recursive: true });
  const mongoServer = await MongoMemoryServer.create({
    instance: { dbPath },
  });
  globalThis.__MONGOD__ = mongoServer;
  process.env.MONGOD_URI = mongoServer.getUri();
};
