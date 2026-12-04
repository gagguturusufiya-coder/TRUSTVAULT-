const fs = require('fs');
const path = require('path');

const dbPath = path.join(__dirname, '..', '.tmp-mongod');

module.exports = async function globalTeardown() {
  if (globalThis.__MONGOD__) {
    await globalThis.__MONGOD__.stop();
    globalThis.__MONGOD__ = null;
  }
  fs.rmSync(dbPath, { recursive: true, force: true });
};
