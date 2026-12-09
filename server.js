const os = require('os');
const { getEnv } = require('./config/env');
const { initFirebase } = require('./config/firebase');
const { seedAdmin } = require('./config/seedAdmin');
const { createApp } = require('./app');

function getLanUrls(port) {
  const interfaces = os.networkInterfaces();
  const urls = [];
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) {
        urls.push(`http://${entry.address}:${port}`);
      }
    }
  }
  return urls;
}

async function start() {
  const env = getEnv();
  initFirebase();
  await seedAdmin(env);

  const app = createApp();
  app.listen(env.PORT, env.HOST, () => {
    console.log(`TrustVault listening on http://${env.HOST}:${env.PORT} (${env.NODE_ENV})`);
    if (!env.isProduction) {
      console.log(`Local:   http://localhost:${env.PORT}`);
      const lanUrls = getLanUrls(env.PORT);
      for (const url of lanUrls) {
        console.log(`Network: ${url}`);
      }
    }
  });
}

start().catch((err) => {
  console.error('Failed to start TrustVault:', err.message);
  process.exit(1);
});
