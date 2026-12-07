const { getDb } = require('../config/firebase');

const COLLECTION = 'auditHeads';
const HEAD_DOC_ID = 'audit-chain-head';

function rejectDeletion(op) {
  return Promise.reject(new Error(`AuditHead cannot be deleted: ${op} is forbidden`));
}

const AuditHead = {
  COLLECTION,
  HEAD_DOC_ID,

  async getHead() {
    const snap = await getDb().collection(COLLECTION).doc(HEAD_DOC_ID).get();
    if (!snap.exists) return null;
    const data = snap.data();
    return {
      id: snap.id,
      _id: snap.id,
      currentHash: data.currentHash,
      sequenceNumber: data.sequenceNumber,
      updatedAt: data.updatedAt instanceof Date ? data.updatedAt : new Date(data.updatedAt),
    };
  },

  deleteOne: () => rejectDeletion('deleteOne'),
  deleteMany: () => rejectDeletion('deleteMany'),
  findOneAndDelete: () => rejectDeletion('findOneAndDelete'),
  remove: () => rejectDeletion('remove'),
};

module.exports = { AuditHead };
