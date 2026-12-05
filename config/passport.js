const crypto = require('crypto');
const passport = require('passport');
const { Strategy: GoogleStrategy } = require('passport-google-oauth20');
const User = require('../models/User');

/**
 * Find or create a local User record from a Google OAuth profile.
 * Never grants admin role; new accounts are always 'user'.
 */
async function findOrCreateGoogleUser(profile) {
  const emailObj = Array.isArray(profile.emails) ? profile.emails[0] : null;
  const email = emailObj && emailObj.value ? emailObj.value.trim().toLowerCase() : null;
  const isVerified =
    emailObj &&
    emailObj.verified !== false &&
    (!profile._json || profile._json.email_verified !== false);

  if (!email || !isVerified) {
    throw new Error('Google account must provide a verified email address');
  }

  let user = await User.findOne({ $or: [{ googleId: profile.id }, { email }] });

  if (user) {
    // Link Google ID to an existing account with the same verified email.
    if (!user.googleId) {
      user.googleId = profile.id;
      await user.save();
    }
    return user;
  }

  const baseUsername = (email.split('@')[0] || 'user')
    .replace(/[^a-z0-9_-]/gi, '')
    .toLowerCase()
    .slice(0, 36) || 'user';

  let username = baseUsername;
  const existingUsername = await User.findOne({ username });
  if (existingUsername) {
    username = `${baseUsername}-${crypto.randomBytes(3).toString('hex')}`;
  }

  const displayName =
    (profile.displayName && profile.displayName.trim().slice(0, 100)) || username;

  user = await User.create({
    name: displayName,
    username,
    email,
    passwordHash: null,
    googleId: profile.id,
    authProvider: 'google',
    role: 'user',
  });

  return user;
}

/**
 * Configure Passport Google OAuth 2.0 strategy when env credentials are present.
 */
function configurePassport(env) {
  if (!env.googleOAuthEnabled) {
    return;
  }

  passport.use(
    new GoogleStrategy(
      {
        clientID: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        callbackURL: env.GOOGLE_CALLBACK_URL,
        // Use OAuth state parameter to prevent login CSRF.
        state: true,
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          const user = await findOrCreateGoogleUser(profile);
          return done(null, user);
        } catch (err) {
          return done(err);
        }
      }
    )
  );
}

module.exports = {
  configurePassport,
  findOrCreateGoogleUser,
};
