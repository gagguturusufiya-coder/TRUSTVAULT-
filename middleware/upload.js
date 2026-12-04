const path = require('path');
const multer = require('multer');
const { getEnv } = require('../config/env');
const { AppError } = require('../middleware/errorHandler');

// Strict extension -> allowed MIME types mapping to prevent MIME spoofing.
const ALLOWED_FILE_TYPES = {
  '.pdf': ['application/pdf'],
  '.doc': ['application/msword'],
  '.docx': ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  '.txt': ['text/plain'],
  '.xls': ['application/vnd.ms-excel'],
  '.xlsx': ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  '.ppt': ['application/vnd.ms-powerpoint'],
  '.pptx': ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  '.png': ['image/png'],
  '.jpg': ['image/jpeg'],
  '.jpeg': ['image/jpeg'],
};

/**
 * Sanitize client-supplied filenames so they are safe for display and Content-Disposition
 * headers; never used as a filesystem path.
 */
function sanitizeFilename(rawName) {
  if (!rawName || typeof rawName !== 'string') {
    return 'document';
  }
  // Strip any directory traversal or path prefixes
  const base = path.basename(rawName.replace(/\\/g, '/'));
  // Remove control chars, quotes, semicolons, and path-like chars
  const cleaned = base
    .replace(/[\x00-\x1f\x7f"';/\\]/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();

  return (cleaned || 'document').slice(0, 200);
}

function isAllowedFile(originalname, mimetype) {
  const ext = path.extname(originalname || '').toLowerCase();
  const allowedMimes = ALLOWED_FILE_TYPES[ext];
  if (!allowedMimes) {
    return false;
  }
  const normalizedMime = (mimetype || '').split(';')[0].trim().toLowerCase();
  return allowedMimes.includes(normalizedMime);
}

function createUploadMiddleware() {
  const env = getEnv();
  return multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: env.MAX_UPLOAD_BYTES, // 10 MB max
      files: 1,
    },
    fileFilter(req, file, cb) {
      if (!isAllowedFile(file.originalname, file.mimetype)) {
        return cb(
          new AppError(
            400,
            'Unsupported or mismatched file type. Allowed: PDF, DOC, DOCX, TXT, XLS, XLSX, PPT, PPTX, PNG, JPG, JPEG'
          )
        );
      }
      return cb(null, true);
    },
  }).single('file');
}

module.exports = {
  ALLOWED_FILE_TYPES,
  sanitizeFilename,
  isAllowedFile,
  createUploadMiddleware,
};
