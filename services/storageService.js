const { getBucket } = require('../config/firebase');

/**
 * Upload an in-memory Buffer to private Firebase Storage under `private-docs/<storedName>`.
 * Files are never made public; all reads go through authenticated backend streams.
 */
async function uploadBufferToStorage({ buffer, storedName, contentType, metadata = {} }) {
  const storagePath = `private-docs/${storedName}`;
  const file = getBucket().file(storagePath);
  await file.save(buffer, {
    resumable: false,
    contentType,
    metadata: {
      metadata,
    },
  });
  return storagePath;
}

/**
 * Open a readable stream from private Firebase Storage.
 */
function openDownloadStream(storagePath) {
  return getBucket().file(storagePath).createReadStream();
}

/**
 * Delete a file from Firebase Storage; ignores missing-file errors for idempotent cleanup.
 */
async function deleteFromStorage(storagePath) {
  if (!storagePath) return;
  await getBucket().file(storagePath).delete({ ignoreNotFound: true });
}

module.exports = {
  uploadBufferToStorage,
  openDownloadStream,
  deleteFromStorage,
};
