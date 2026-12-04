const mongoose = require('mongoose');
const { GridFSBucket } = require('mongodb');

let bucket = null;

/**
 * Connect to MongoDB and initialize the GridFS bucket for private file storage.
 */
async function connectDB(uri) {
  if (!uri) {
    throw new Error('MongoDB connection URI is required');
  }

  await mongoose.connect(uri);
  bucket = new GridFSBucket(mongoose.connection.db, {
    bucketName: 'uploads',
  });

  return { connection: mongoose.connection, bucket };
}

/**
 * Return the active GridFSBucket, lazily initializing it if Mongoose is already connected.
 */
function getBucket() {
  if (bucket) {
    return bucket;
  }
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    bucket = new GridFSBucket(mongoose.connection.db, {
      bucketName: 'uploads',
    });
    return bucket;
  }
  throw new Error('Database is not connected; GridFSBucket unavailable');
}

async function disconnectDB() {
  bucket = null;
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}

module.exports = {
  connectDB,
  getBucket,
  disconnectDB,
};
