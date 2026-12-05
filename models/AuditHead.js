const mongoose = require('mongoose');

const auditHeadSchema = new mongoose.Schema({
  _id: {
    type: String,
    default: 'audit-chain-head',
  },
  currentHash: {
    type: String,
    required: true,
    default: 'GENESIS',
  },
  sequenceNumber: {
    type: Number,
    required: true,
    default: 0,
  },
  updatedAt: {
    type: Date,
    default: Date.now,
  },
});

// Prevent deletion of the protected audit-chain head.
for (const hook of ['deleteOne', 'deleteMany', 'findOneAndDelete', 'remove']) {
  auditHeadSchema.pre(hook, function blockHeadDeletion() {
    throw new Error(`AuditHead cannot be deleted: ${hook} is forbidden`);
  });
}

const AuditHead = mongoose.model('AuditHead', auditHeadSchema);

module.exports = { AuditHead };
