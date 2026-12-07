const crypto = require('crypto');
const { getDb } = require('../config/firebase');
const { AuditLog } = require('../models/AuditLog');
const { AuditHead } = require('../models/AuditHead');

const GENESIS_HASH = 'GENESIS';

function getClientIp(req) {
  if (!req) return 'unknown';
  return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

/**
 * Deterministic canonical JSON serialization for SHA-256 hashing.
 * Keys are in fixed alphabetical order; IDs are strings; Dates are UTC ISO-8601.
 */
function canonicalizeEntry(entry) {
  return JSON.stringify({
    action: entry.action,
    actor: entry.actor ? String(entry.actor) : null,
    documentId: entry.documentId ? String(entry.documentId) : null,
    ip: entry.ip,
    prevHash: entry.prevHash,
    seq: entry.seq,
    targetUser: entry.targetUser ? String(entry.targetUser) : null,
    timestamp: new Date(entry.timestamp).toISOString(),
  });
}

function computeEntryHash(entry) {
  const canonical = canonicalizeEntry(entry);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

/**
 * Record an append-only, hash-chained audit entry using a Firestore ACID transaction.
 * Atomically reads AuditHead, creates the sequential AuditLog entry, and updates AuditHead
 * so concurrent writes across multiple server instances cannot fork the chain.
 */
async function recordAudit({ actor = null, action, documentId = null, targetUser = null, ip }) {
  const db = getDb();
  const headRef = db.collection(AuditHead.COLLECTION).doc(AuditHead.HEAD_DOC_ID);

  return db.runTransaction(async (tx) => {
    const headSnap = await tx.get(headRef);
    const headData = headSnap.exists ? headSnap.data() : null;

    const seq = headData ? headData.sequenceNumber + 1 : 1;
    const prevHash = headData ? headData.currentHash : GENESIS_HASH;
    const timestamp = new Date();

    const entryFields = {
      seq,
      actor: actor ? String(actor) : null,
      action,
      documentId: documentId ? String(documentId) : null,
      targetUser: targetUser ? String(targetUser) : null,
      ip: ip || 'unknown',
      timestamp,
      prevHash,
    };

    const hash = computeEntryHash(entryFields);
    const logRef = db.collection(AuditLog.COLLECTION).doc(AuditLog.formatSeqDocId(seq));

    tx.create(logRef, {
      ...entryFields,
      hash,
    });

    tx.set(headRef, {
      currentHash: hash,
      sequenceNumber: seq,
      updatedAt: timestamp,
    });

    return {
      id: logRef.id,
      _id: logRef.id,
      ...entryFields,
      hash,
    };
  });
}

/**
 * Recompute the entire SHA-256 hash chain from seq=1 and verify against AuditHead.
 */
async function verifyAuditChain() {
  const entries = await AuditLog.findAllOrderedAsc();
  const totalEntries = entries.length;

  if (totalEntries === 0) {
    return {
      valid: true,
      totalEntries: 0,
      firstBrokenSeq: null,
      reason: null,
    };
  }

  for (let i = 0; i < totalEntries; i += 1) {
    const entry = entries[i];
    const expectedSeq = i + 1;

    if (entry.seq !== expectedSeq) {
      return {
        valid: false,
        totalEntries,
        firstBrokenSeq: expectedSeq,
        reason: `Sequence discontinuity: expected seq ${expectedSeq}, found ${entry.seq}`,
      };
    }

    const expectedPrevHash = i === 0 ? GENESIS_HASH : entries[i - 1].hash;
    if (entry.prevHash !== expectedPrevHash) {
      return {
        valid: false,
        totalEntries,
        firstBrokenSeq: entry.seq,
        reason: 'prevHash mismatch',
      };
    }

    const expectedHash = computeEntryHash(entry);
    if (entry.hash !== expectedHash) {
      return {
        valid: false,
        totalEntries,
        firstBrokenSeq: entry.seq,
        reason: 'Hash mismatch (entry tampered)',
      };
    }
  }

  const head = await AuditHead.getHead();
  if (head) {
    const last = entries[totalEntries - 1];
    if (head.sequenceNumber !== totalEntries || head.currentHash !== last.hash) {
      return {
        valid: false,
        totalEntries,
        firstBrokenSeq: head.sequenceNumber,
        reason: 'AuditHead mismatch (tail truncation or head tampering detected)',
      };
    }
  }

  return {
    valid: true,
    totalEntries,
    firstBrokenSeq: null,
    reason: null,
  };
}

module.exports = {
  GENESIS_HASH,
  getClientIp,
  canonicalizeEntry,
  computeEntryHash,
  recordAudit,
  verifyAuditChain,
};
