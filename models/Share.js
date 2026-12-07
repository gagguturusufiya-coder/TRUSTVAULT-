const { getDb } = require('../config/firebase');

const COLLECTION = 'shares';

// Deterministic ID enforces at most one share record per (documentId, userId) pair.
function makeShareId(documentId, userId) {
  return `${documentId}_${userId}`;
}

function normalizeShare(snap) {
  if (!snap || !snap.exists) return null;
  const data = snap.data();
  return {
    id: snap.id,
    _id: snap.id,
    documentId: data.documentId,
    userId: data.userId,
    permission: data.permission,
    grantedBy: data.grantedBy,
    status: data.status || 'active',
    revokedAt: data.revokedAt ? (data.revokedAt instanceof Date ? data.revokedAt : new Date(data.revokedAt)) : null,
    updatedAt: data.updatedAt instanceof Date ? data.updatedAt : new Date(data.updatedAt),
  };
}

function toPublicJSON(share) {
  if (!share) return null;
  return {
    id: share.id,
    _id: share.id,
    documentId: share.documentId,
    userId: share.userId,
    permission: share.permission,
    grantedBy: share.grantedBy,
    status: share.status,
    revokedAt: share.revokedAt,
    updatedAt: share.updatedAt,
  };
}

const Share = {
  makeShareId,

  async findOne(documentId, userId) {
    if (!documentId || !userId) return null;
    const snap = await getDb().collection(COLLECTION).doc(makeShareId(documentId, userId)).get();
    return normalizeShare(snap);
  },

  async findById(shareId) {
    if (!shareId || typeof shareId !== 'string') return null;
    const snap = await getDb().collection(COLLECTION).doc(shareId).get();
    return normalizeShare(snap);
  },

  async findActiveByDocument(documentId) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('documentId', '==', documentId)
      .where('status', '==', 'active')
      .get();
    return snap.docs.map(normalizeShare).sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async findActiveByUser(userId) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('userId', '==', userId)
      .where('status', '==', 'active')
      .get();
    return snap.docs.map(normalizeShare).sort((a, b) => b.updatedAt - a.updatedAt);
  },

  async upsertActive({ documentId, userId, permission, grantedBy }) {
    const id = makeShareId(documentId, userId);
    const ref = getDb().collection(COLLECTION).doc(id);
    const now = new Date();
    await ref.set({
      documentId,
      userId,
      permission,
      grantedBy,
      status: 'active',
      revokedAt: null,
      updatedAt: now,
    });
    return normalizeShare(await ref.get());
  },

  async revoke({ documentId, targetId }) {
    const db = getDb();
    let ref = db.collection(COLLECTION).doc(targetId);
    let snap = await ref.get();

    // Support revoking by either shareId (`docId_userId`) or raw `userId`.
    if (!snap.exists || snap.data().documentId !== documentId) {
      ref = db.collection(COLLECTION).doc(makeShareId(documentId, targetId));
      snap = await ref.get();
    }

    if (!snap.exists || snap.data().documentId !== documentId || snap.data().status === 'revoked') {
      return null;
    }

    const now = new Date();
    await ref.update({
      status: 'revoked',
      revokedAt: now,
      updatedAt: now,
    });
    return normalizeShare(await ref.get());
  },

  async deleteByDocument(documentId) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('documentId', '==', documentId)
      .get();
    await Promise.all(snap.docs.map((d) => getDb().collection(COLLECTION).doc(d.id).delete()));
  },

  async countByDocument(documentId) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('documentId', '==', documentId)
      .get();
    return snap.size;
  },

  toPublicJSON,
};

module.exports = Share;
