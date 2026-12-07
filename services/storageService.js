const { Readable } = require('stream');
const { getDb, getBucket } = require('../config/firebase');
const { getEnv } = require('../config/env');
const { AppError } = require('../middleware/errorHandler');

const CHUNKS_COLLECTION = 'fileChunks';
const CHUNK_SIZE_BYTES = 512 * 1024; // 512 KB raw (~683 KB base64, safely under Firestore's 1 MB doc limit)
const FIRESTORE_PREFIX = 'firestore-chunks/';

/**
 * Upload an in-memory Buffer to private storage.
 * - Uses Firebase Storage when FIREBASE_STORAGE_BUCKET is configured.
 * - Falls back to private chunked Firestore storage on the Spark plan when bucket is unset.
 * - If STORAGE_BACKEND=firebase is explicitly forced without a bucket, throws 503 on upload.
 */
async function uploadBufferToStorage({ buffer, storedName, contentType, metadata = {} }) {
  const env = getEnv();

  if (env.STORAGE_BACKEND === 'firebase' && !env.firebaseStorageEnabled) {
    throw new AppError(
      503,
      'Firebase Storage is selected (STORAGE_BACKEND=firebase) but FIREBASE_STORAGE_BUCKET is not configured'
    );
  }

  const useFirebaseBucket =
    env.STORAGE_BACKEND === 'firebase' ||
    (env.STORAGE_BACKEND === 'auto' && env.firebaseStorageEnabled);

  if (useFirebaseBucket) {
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

  // Fallback: store encrypted-at-rest private chunks in Firestore (never on local disk or public URLs).
  const db = getDb();
  const totalChunks = Math.max(1, Math.ceil(buffer.length / CHUNK_SIZE_BYTES));
  for (let i = 0; i < totalChunks; i += 1) {
    const slice = buffer.subarray(i * CHUNK_SIZE_BYTES, (i + 1) * CHUNK_SIZE_BYTES);
    const chunkId = `${storedName}_${String(i).padStart(6, '0')}`;
    await db.collection(CHUNKS_COLLECTION).doc(chunkId).set({
      fileKey: storedName,
      index: i,
      data: slice.toString('base64'),
      createdAt: new Date(),
    });
  }

  return `${FIRESTORE_PREFIX}${storedName}`;
}

/**
 * Open a readable stream from private Firebase Storage or Firestore chunks.
 */
function openDownloadStream(storagePath) {
  if (storagePath && storagePath.startsWith(FIRESTORE_PREFIX)) {
    const fileKey = storagePath.slice(FIRESTORE_PREFIX.length);
    const stream = new Readable({ read() {} });

    (async () => {
      const snap = await getDb()
        .collection(CHUNKS_COLLECTION)
        .where('fileKey', '==', fileKey)
        .get();

      if (snap.empty) {
        stream.destroy(new Error('Stored document chunks not found'));
        return;
      }

      const chunks = snap.docs
        .map((d) => d.data())
        .sort((a, b) => a.index - b.index);

      for (const chunk of chunks) {
        if (stream.destroyed) return;
        stream.push(Buffer.from(chunk.data, 'base64'));
      }
      stream.push(null);
    })().catch((err) => {
      if (!stream.destroyed) {
        stream.destroy(err);
      }
    });

    return stream;
  }

  return getBucket().file(storagePath).createReadStream();
}

/**
 * Delete a file from Firebase Storage or Firestore chunks; idempotent for cleanup.
 */
async function deleteFromStorage(storagePath) {
  if (!storagePath) return;

  if (storagePath.startsWith(FIRESTORE_PREFIX)) {
    const fileKey = storagePath.slice(FIRESTORE_PREFIX.length);
    const db = getDb();
    const snap = await db
      .collection(CHUNKS_COLLECTION)
      .where('fileKey', '==', fileKey)
      .get();
    await Promise.all(snap.docs.map((d) => db.collection(CHUNKS_COLLECTION).doc(d.id).delete()));
    return;
  }

  await getBucket().file(storagePath).delete({ ignoreNotFound: true });
}

module.exports = {
  uploadBufferToStorage,
  openDownloadStream,
  deleteFromStorage,
  FIRESTORE_PREFIX,
};
