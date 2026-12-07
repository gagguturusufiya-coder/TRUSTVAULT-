const { getDb, toDate } = require('../config/firebase');

const COLLECTION = 'documents';

function isValidId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(id);
}

function normalizeDoc(snap) {
  if (!snap || !snap.exists) return null;
  const data = snap.data();
  return {
    id: snap.id,
    _id: snap.id,
    ownerId: data.ownerId,
    originalName: data.originalName,
    storedName: data.storedName,
    storagePath: data.storagePath,
    mimeType: data.mimeType,
    size: data.size,
    createdAt: toDate(data.createdAt),
  };
}

function toPublicJSON(doc) {
  if (!doc) return null;
  // Strip internal storagePath and storedName so storage locations are never exposed.
  return {
    id: doc.id,
    _id: doc.id,
    ownerId: doc.ownerId,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    size: doc.size,
    createdAt: doc.createdAt,
  };
}

const Document = {
  isValidId,

  async findById(id) {
    if (!isValidId(id)) return null;
    const snap = await getDb().collection(COLLECTION).doc(id).get();
    return normalizeDoc(snap);
  },

  async findByOwner(ownerId) {
    // Query on single field `ownerId` and sort in memory to avoid requiring a composite Firestore index.
    const snap = await getDb()
      .collection(COLLECTION)
      .where('ownerId', '==', ownerId)
      .get();
    return snap.docs.map(normalizeDoc).sort((a, b) => b.createdAt - a.createdAt);
  },

  async create({ ownerId, originalName, storedName, storagePath, mimeType, size }) {
    const docRef = getDb().collection(COLLECTION).doc();
    const record = {
      ownerId,
      originalName,
      storedName,
      storagePath,
      mimeType,
      size,
      createdAt: new Date(),
    };
    await docRef.set(record);
    return normalizeDoc(await docRef.get());
  },

  async deleteById(id) {
    if (!isValidId(id)) return;
    await getDb().collection(COLLECTION).doc(id).delete();
  },

  toPublicJSON,
};

module.exports = Document;
