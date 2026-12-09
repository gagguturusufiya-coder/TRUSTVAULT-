const { getDb, toDate } = require('../config/firebase');

const COLLECTION = 'users';

const DEFAULT_SETTINGS = {
  notifications: {
    documentUpload: true,
    documentSharing: true,
    documentAccess: true,
    securityAlerts: true,
  },
  appearance: 'system',
};

function mergeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const notif = src.notifications && typeof src.notifications === 'object' ? src.notifications : {};
  const appearance = ['light', 'dark', 'system'].includes(src.appearance)
    ? src.appearance
    : DEFAULT_SETTINGS.appearance;
  return {
    notifications: {
      documentUpload:
        typeof notif.documentUpload === 'boolean'
          ? notif.documentUpload
          : DEFAULT_SETTINGS.notifications.documentUpload,
      documentSharing:
        typeof notif.documentSharing === 'boolean'
          ? notif.documentSharing
          : DEFAULT_SETTINGS.notifications.documentSharing,
      documentAccess:
        typeof notif.documentAccess === 'boolean'
          ? notif.documentAccess
          : DEFAULT_SETTINGS.notifications.documentAccess,
      securityAlerts:
        typeof notif.securityAlerts === 'boolean'
          ? notif.securityAlerts
          : DEFAULT_SETTINGS.notifications.securityAlerts,
    },
    appearance,
  };
}

function normalizeUser(snap) {
  if (!snap || !snap.exists) return null;
  const data = snap.data();
  return {
    id: snap.id,
    _id: snap.id,
    name: data.name || null,
    username: data.username,
    email: data.email,
    passwordHash: data.passwordHash || null,
    googleId: data.googleId || null,
    authProvider: data.authProvider || 'local',
    role: data.role || 'user',
    avatarPath: data.avatarPath || null,
    avatarMimeType: data.avatarMimeType || null,
    settings: mergeSettings(data.settings),
    createdAt: toDate(data.createdAt),
  };
}

function toPublicJSON(user) {
  if (!user) return null;
  return {
    id: user.id,
    _id: user.id,
    name: user.name || user.username,
    username: user.username,
    email: user.email,
    role: user.role,
    authProvider: user.authProvider,
    hasAvatar: Boolean(user.avatarPath),
    avatarUrl: user.avatarPath ? '/api/profile/avatar' : null,
    settings: mergeSettings(user.settings),
    createdAt: user.createdAt,
  };
}

const User = {
  async findById(id) {
    if (!id || typeof id !== 'string') return null;
    const snap = await getDb().collection(COLLECTION).doc(id).get();
    return normalizeUser(snap);
  },

  async findByEmail(email) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('email', '==', email.trim().toLowerCase())
      .limit(1)
      .get();
    return snap.empty ? null : normalizeUser(snap.docs[0]);
  },

  async findByUsername(username) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('username', '==', username.trim().toLowerCase())
      .limit(1)
      .get();
    return snap.empty ? null : normalizeUser(snap.docs[0]);
  },

  async findByIdentifier(identifier) {
    const val = identifier.trim().toLowerCase();
    return (await this.findByEmail(val)) || (await this.findByUsername(val));
  },

  async findByGoogleIdOrEmail(googleId, email) {
    if (googleId) {
      const byGoogle = await getDb()
        .collection(COLLECTION)
        .where('googleId', '==', googleId)
        .limit(1)
        .get();
      if (!byGoogle.empty) return normalizeUser(byGoogle.docs[0]);
    }
    if (email) {
      return this.findByEmail(email);
    }
    return null;
  },

  async create({ name = null, username, email, passwordHash = null, googleId = null, authProvider = 'local', role = 'user' }) {
    const docRef = getDb().collection(COLLECTION).doc();
    const record = {
      name,
      username: username.trim().toLowerCase(),
      email: email.trim().toLowerCase(),
      passwordHash,
      googleId,
      authProvider,
      role,
      createdAt: new Date(),
    };
    await docRef.set(record);
    return normalizeUser(await docRef.get());
  },

  async linkGoogleId(id, googleId) {
    await getDb().collection(COLLECTION).doc(id).update({ googleId });
    return this.findById(id);
  },

  // Explicitly allow updating only display name and username (never role, email, or authProvider).
  async updateProfile(id, { name, username }) {
    await getDb()
      .collection(COLLECTION)
      .doc(id)
      .update({
        name: name.trim(),
        username: username.trim().toLowerCase(),
      });
    return this.findById(id);
  },

  async updateAvatar(id, { avatarPath, avatarMimeType }) {
    await getDb()
      .collection(COLLECTION)
      .doc(id)
      .update({ avatarPath, avatarMimeType });
    return this.findById(id);
  },

  async updatePassword(id, passwordHash) {
    await getDb()
      .collection(COLLECTION)
      .doc(id)
      .update({ passwordHash });
    return this.findById(id);
  },

  async updateSettings(id, settings) {
    const merged = mergeSettings(settings);
    await getDb()
      .collection(COLLECTION)
      .doc(id)
      .update({ settings: merged });
    return this.findById(id);
  },

  DEFAULT_SETTINGS,

  async createPasswordReset({ userId, email, tokenHash, expiresAt }) {
    const docRef = getDb().collection('passwordResets').doc();
    await docRef.set({
      userId,
      email: email.trim().toLowerCase(),
      tokenHash,
      expiresAt,
      used: false,
      createdAt: new Date(),
    });
    return docRef.id;
  },

  async findValidPasswordReset(tokenHash) {
    const snap = await getDb()
      .collection('passwordResets')
      .where('tokenHash', '==', tokenHash)
      .limit(1)
      .get();
    if (snap.empty) return null;
    const doc = snap.docs[0];
    const data = doc.data();
    const expiresAt = toDate(data.expiresAt);
    if (data.used || !expiresAt || expiresAt.getTime() <= Date.now()) {
      return null;
    }
    return { id: doc.id, ...data, expiresAt };
  },

  async markPasswordResetUsed(resetId) {
    await getDb().collection('passwordResets').doc(resetId).update({
      used: true,
      usedAt: new Date(),
    });
  },

  async countByEmail(email) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('email', '==', email.trim().toLowerCase())
      .get();
    return snap.size;
  },

  toPublicJSON,
};

module.exports = User;
