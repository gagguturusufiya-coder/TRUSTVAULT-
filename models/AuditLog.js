const mongoose = require('mongoose');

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

const auditLogSchema = new mongoose.Schema(
  {
    seq: {
      type: Number,
      required: true,
      unique: true,
    },
    actor: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    action: {
      type: String,
      required: true,
      enum: AUDIT_ACTIONS,
    },
    documentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Document',
      default: null,
      index: true,
    },
    targetUser: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    ip: {
      type: String,
      required: true,
    },
    timestamp: {
      type: Date,
      required: true,
    },
    prevHash: {
      type: String,
      required: true,
    },
    hash: {
      type: String,
      required: true,
    },
  },
  {
    toJSON: {
      transform(doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Enforce append-only semantics at the Mongoose layer (G5).
const BLOCKED_MUTATION_HOOKS = [
  'updateOne',
  'updateMany',
  'findOneAndUpdate',
  'replaceOne',
  'findOneAndReplace',
  'deleteOne',
  'deleteMany',
  'findOneAndDelete',
  'remove',
];

for (const hook of BLOCKED_MUTATION_HOOKS) {
  auditLogSchema.pre(hook, function blockAuditMutation() {
    throw new Error(`AuditLog is append-only: ${hook} is forbidden`);
  });
}

const AuditLog = mongoose.model('AuditLog', auditLogSchema);

module.exports = {
  AuditLog,
  AUDIT_ACTIONS,
};
