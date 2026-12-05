const crypto = require('crypto');
const { AuditLog } = require('../models/AuditLog');
const { AuditHead } = require('../models/AuditHead');

const GENESIS_HASH = 'GENESIS';
const MAX_APPEND_RETRIES = 25;

// In-process queue minimizes unnecessary DB collisions within a single instance,
// while the unique `seq` index + retry loop guarantees safety across multiple instances.
let inProcessQueue = Promise.resolve();

function getClientIp(req) {
  if (!req) return 'unknown';
  return req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
}

/**
 * Deterministic canonical JSON serialization for SHA-256 hashing.
 * Keys are in fixed alphabetical order; ObjectIds are hex strings; Dates are UTC ISO-8601.
 */
function canonicalizeEntry(entry) {
  return JSON.stringify({
    action: entry.action,
    actor: entry.actor ? entry.actor.toString() : null,
    documentId: entry.documentId ? entry.documentId.toString() : null,
    ip: entry.ip,
    prevHash: entry.prevHash,
    seq: entry.seq,
    targetUser: entry.targetUser ? entry.targetUser.toString() : null,
    timestamp: new Date(entry.timestamp).toISOString(),
  });
}

function computeEntryHash(entry) {
  const canonical = canonicalizeEntry(entry);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function syncAuditHead(seq, hash) {
  const updated = await AuditHead.findOneAndUpdate(
    { _id: 'audit-chain-head', sequenceNumber: { $lt: seq } },
    { $set: { currentHash: hash, sequenceNumber: seq, updatedAt: new Date() } },
    { new: true }
  );
  if (updated) return updated;

  const existing = await AuditHead.findById('audit-chain-head').lean();
  if (existing) return existing;

  try {
    return await AuditHead.create({
      _id: 'audit-chain-head',
      currentHash: hash,
      sequenceNumber: seq,
      updatedAt: new Date(),
    });
  } catch (err) {
    if (err && err.code === 11000) {
      return AuditHead.findOneAndUpdate(
        { _id: 'audit-chain-head', sequenceNumber: { $lt: seq } },
        { $set: { currentHash: hash, sequenceNumber: seq, updatedAt: new Date() } },
        { new: true }
      );
    }
    throw err;
  }
}

async function appendWithRetry({ actor = null, action, documentId = null, targetUser = null, ip }) {
  for (let attempt = 0; attempt < MAX_APPEND_RETRIES; attempt += 1) {
    const lastEntry = await AuditLog.findOne().sort({ seq: -1 }).lean();
    const seq = lastEntry ? lastEntry.seq + 1 : 1;
    const prevHash = lastEntry ? lastEntry.hash : GENESIS_HASH;
    const timestamp = new Date();

    const entryFields = {
      seq,
      actor,
      action,
      documentId,
      targetUser,
      ip: ip || 'unknown',
      timestamp,
      prevHash,
    };

    const hash = computeEntryHash(entryFields);

    try {
      const created = await AuditLog.create({
        ...entryFields,
        hash,
      });
      await syncAuditHead(seq, hash);
      return created;
    } catch (err) {
      // E11000 duplicate key on `seq`: another concurrent writer (same or remote instance)
      // claimed this sequence number first. Re-read latest head and retry.
      if (err && err.code === 11000) {
        const jitterMs = 2 + Math.floor(Math.random() * 15);
        await sleep(jitterMs);
        continue;
      }
      throw err;
    }
  }

  throw new Error('Failed to append audit log entry after maximum concurrency retries');
}

/**
 * Record an append-only, hash-chained audit entry.
 * Never silently swallows errors.
 */
function recordAudit(params) {
  const run = () => appendWithRetry(params);
  const next = inProcessQueue.then(run, run);
  // Keep queue alive even if one append rejects.
  inProcessQueue = next.catch(() => {});
  return next;
}

/**
 * Recompute the entire SHA-256 hash chain from seq=1 and report the first broken entry.
 */
async function verifyAuditChain() {
  const entries = await AuditLog.find().sort({ seq: 1 }).lean();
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

  const head = await AuditHead.findById('audit-chain-head').lean();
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
