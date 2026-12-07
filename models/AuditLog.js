const { getDb } = require('../config/firebase');

const COLLECTION = 'auditLogs';

const AUDIT_ACTIONS = [
  'login',
  'logout',
  'upload',
  'share',
  'revoke',
  'view',
  'download',
  'delete',
  'denied',
];

function formatSeqDocId(seq) {
  return String(seq).padStart(12, '0');
}

function normalizeAudit(snap) {
  if (!snap || !snap.exists) return null;
  const data = snap.data();
  return {
    id: snap.id,
    _id: snap.id,
    seq: data.seq,
    actor: data.actor || null,
    action: data.action,
    documentId: data.documentId || null,
    targetUser: data.targetUser || null,
    ip: data.ip,
    timestamp: data.timestamp instanceof Date ? data.timestamp : new Date(data.timestamp),
    prevHash: data.prevHash,
    hash: data.hash,
  };
}

function rejectMutation(op) {
  return Promise.reject(new Error(`AuditLog is append-only: ${op} is forbidden`));
}

const AuditLog = {
  COLLECTION,
  formatSeqDocId,

  async findAllOrderedAsc() {
    const snap = await getDb().collection(COLLECTION).orderBy('seq', 'asc').get();
    return snap.docs.map(normalizeAudit);
  },

  async findRecent(limitCount = 200) {
    const snap = await getDb()
      .collection(COLLECTION)
      .orderBy('seq', 'desc')
      .limit(limitCount)
      .get();
    return snap.docs.map(normalizeAudit);
  },

  async findByDocumentId(documentId, limitCount = 200) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('documentId', '==', documentId)
      .get();
    return snap.docs
      .map(normalizeAudit)
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limitCount);
  },

  async findByDocIds(docIds, limitCount = 200) {
    if (!docIds || docIds.length === 0) return [];
    const all = await this.findAllOrderedAsc();
    const idSet = new Set(docIds);
    return all
      .filter((e) => e.documentId && idSet.has(e.documentId))
      .sort((a, b) => b.seq - a.seq)
      .slice(0, limitCount);
  },

  async findUploadDocIdsByActor(actorId) {
    const snap = await getDb()
      .collection(COLLECTION)
      .where('actor', '==', actorId)
      .where('action', '==', 'upload')
      .get();
    return snap.docs.map((d) => d.data().documentId).filter(Boolean);
  },

  // Enforce append-only semantics at the application data-access layer (G5).
  updateOne: () => rejectMutation('updateOne'),
  updateMany: () => rejectMutation('updateMany'),
  findOneAndUpdate: () => rejectMutation('findOneAndUpdate'),
  replaceOne: () => rejectMutation('replaceOne'),
  findOneAndReplace: () => rejectMutation('findOneAndReplace'),
  deleteOne: () => rejectMutation('deleteOne'),
  deleteMany: () => rejectMutation('deleteMany'),
  findOneAndDelete: () => rejectMutation('findOneAndDelete'),
  remove: () => rejectMutation('remove'),
};

module.exports = {
  AuditLog,
  AUDIT_ACTIONS,
};
