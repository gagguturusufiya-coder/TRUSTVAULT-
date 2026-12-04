const bcrypt = require('bcrypt');
const User = require('../models/User');

const BCRYPT_ROUNDS = 12;

/**
 * Idempotently seed the initial admin account from environment variables.
 * Never hardcodes credentials; skips if ADMIN_EMAIL/ADMIN_PASSWORD are unset.
 */
async function seedAdmin(env) {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) {
    return null;
  }

  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const username = (env.ADMIN_USERNAME || 'admin').trim().toLowerCase();

  const existing = await User.findOne({ email });
  if (existing) {
    // Do not silently overwrite an existing user's password or role.
    return existing;
  }

  const passwordHash = await bcrypt.hash(env.ADMIN_PASSWORD, BCRYPT_ROUNDS);
  const admin = await User.create({
    username,
    email,
    passwordHash,
    authProvider: 'local',
    role: 'admin',
  });

  return admin;
}

module.exports = { seedAdmin, BCRYPT_ROUNDS };
