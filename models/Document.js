const mongoose = require('mongoose');

const documentSchema = new mongoose.Schema(
  {
    ownerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    // Sanitized original filename stored as display metadata only; never used as a path.
    originalName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 255,
    },
    // Unique server-generated storage identifier used inside GridFS (never exposed).
    storedName: {
      type: String,
      default: null,
    },
    mimeType: {
      type: String,
      required: true,
    },
    size: {
      type: Number,
      required: true,
      min: 1,
    },
    // Internal GridFS file reference; stripped from JSON responses.
    gridFsId: {
      type: mongoose.Schema.Types.ObjectId,
      required: true,
    },
    createdAt: {
      type: Date,
      default: Date.now,
    },
  },
  {
    toJSON: {
      transform(doc, ret) {
        delete ret.gridFsId;
        delete ret.storedName;
        delete ret.__v;
        return ret;
      },
    },
  }
);

const Document = mongoose.model('Document', documentSchema);

module.exports = Document;
