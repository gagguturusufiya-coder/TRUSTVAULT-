const { Readable } = require('stream');
const { getBucket } = require('../config/db');

/**
 * Stream an in-memory Buffer into MongoDB GridFS.
 * Returns the created GridFS file ObjectId.
 */
function uploadBufferToGridFS({ buffer, filename, contentType, metadata = {} }) {
  return new Promise((resolve, reject) => {
    const bucket = getBucket();
    const uploadStream = bucket.openUploadStream(filename, {
      contentType,
      metadata,
    });

    uploadStream.on('error', (err) => reject(err));
    uploadStream.on('finish', () => resolve(uploadStream.id));

    const readable = Readable.from(buffer);
    readable.on('error', (err) => {
      uploadStream.destroy(err);
      reject(err);
    });
    readable.pipe(uploadStream);
  });
}

/**
 * Open a readable GridFS download stream for the given file ObjectId.
 */
function openDownloadStream(gridFsId) {
  const bucket = getBucket();
  return bucket.openDownloadStream(gridFsId);
}

/**
 * Delete a file from GridFS; ignores missing-file errors so cleanup is idempotent.
 */
async function deleteFromGridFS(gridFsId) {
  if (!gridFsId) return;
  const bucket = getBucket();
  try {
    await bucket.delete(gridFsId);
  } catch (err) {
    if (err && err.message && err.message.includes('FileNotFound')) {
      return;
    }
    throw err;
  }
}

module.exports = {
  uploadBufferToGridFS,
  openDownloadStream,
  deleteFromGridFS,
};
