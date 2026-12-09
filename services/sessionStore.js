const session = require('express-session');
const { getDb, toDate } = require('../config/firebase');

const SESSIONS_COLLECTION = 'sessions';

/**
 * Firestore-backed server-side session store for express-session.
 * Stores session payloads and enforces expiration timestamps on every read.
 */
class FirestoreSessionStore extends session.Store {
  constructor(options = {}) {
    super();
    this.ttlMs = (options.ttlSeconds || 24 * 60 * 60) * 1000;
  }

  get(sid, callback) {
    (async () => {
      const snap = await getDb().collection(SESSIONS_COLLECTION).doc(sid).get();
      if (!snap.exists) {
        return callback(null, null);
      }
      const record = snap.data();
      const expiresDate = toDate(record.expires);
      const expiresAt = expiresDate ? expiresDate.getTime() : 0;
      if (!expiresAt || expiresAt <= Date.now()) {
        await getDb().collection(SESSIONS_COLLECTION).doc(sid).delete().catch(() => {});
        return callback(null, null);
      }
      const sess = JSON.parse(record.session);
      return callback(null, sess);
    })().catch((err) => callback(err));
  }

  set(sid, sess, callback = () => {}) {
    (async () => {
      const maxAge = sess && sess.cookie && sess.cookie.maxAge ? sess.cookie.maxAge : this.ttlMs;
      const expires = new Date(Date.now() + maxAge);
      await getDb()
        .collection(SESSIONS_COLLECTION)
        .doc(sid)
        .set({
          session: JSON.stringify(sess),
          userId: sess && sess.userId ? sess.userId : null,
          expires,
          updatedAt: new Date(),
        });
      return callback(null);
    })().catch((err) => callback(err));
  }

  destroy(sid, callback = () => {}) {
    (async () => {
      await getDb().collection(SESSIONS_COLLECTION).doc(sid).delete();
      return callback(null);
    })().catch((err) => callback(err));
  }

  touch(sid, sess, callback = () => {}) {
    this.set(sid, sess, callback);
  }

  async destroyAllForUser(userId) {
    if (!userId) return 0;
    const db = getDb();
    const snap = await db
      .collection(SESSIONS_COLLECTION)
      .where('userId', '==', userId)
      .get();
    await Promise.all(snap.docs.map((d) => db.collection(SESSIONS_COLLECTION).doc(d.id).delete()));
    return snap.size;
  }
}

module.exports = { FirestoreSessionStore, SESSIONS_COLLECTION };
