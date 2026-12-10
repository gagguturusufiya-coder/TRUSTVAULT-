const { getEnv } = require('../config/env');
const { initFirebase } = require('../config/firebase');
const { seedAdmin } = require('../config/seedAdmin');
const { createApp } = require('../app');

let appInstance = null;
let initPromise = null;

/**
 * Initialize Firebase Admin, idempotently seed the admin account once per container
 * lifecycle, and cache the Express app instance across warm Vercel invocations.
 */
async function ensureAppInitialized() {
  if (appInstance) {
    return appInstance;
  }
  if (!initPromise) {
    initPromise = (async () => {
      const env = getEnv();
      initFirebase();
      await seedAdmin(env);
      appInstance = createApp();
      return appInstance;
    })().catch((err) => {
      initPromise = null;
      throw err;
    });
  }
  return initPromise;
}

module.exports = async function handler(req, res) {
  const app = await ensureAppInitialized();
  return app(req, res);
};
