const { getEnv } = require('./config/env');
const { initFirebase } = require('./config/firebase');
const { seedAdmin } = require('./config/seedAdmin');
const { createApp } = require('./app');

async function start() {
  const env = getEnv();
  initFirebase();
  await seedAdmin(env);

  const app = createApp();
  app.listen(env.PORT, () => {
    console.log(`TrustVault listening on port ${env.PORT} (${env.NODE_ENV})`);
  });
}

start().catch((err) => {
  console.error('Failed to start TrustVault:', err.message);
  process.exit(1);
});
