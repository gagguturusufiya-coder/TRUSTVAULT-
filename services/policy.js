const Share = require('../models/Share');

/**
 * Single centralized authorization policy for all document operations (G1–G4).
 *
 * Actions: 'view' | 'download' | 'share' | 'revoke' | 'delete'
 *
 * Security guarantees:
 * - G1: Returns 404 (not 403) when user has no access so document existence is not leaked.
 * - G2: Queries Share directly from MongoDB on every request (no caching, no JWT perms).
 * - G3: 'view' permission allows 'view' only; 'download' allows 'view' and 'download'.
 * - G4: 'share', 'revoke', and 'delete' require document ownership (ownerId) or admin role.
 */
async function authorize(user, doc, action) {
  if (!user || !doc) {
    return { allowed: false, status: 404, reason: 'not_found' };
  }

  const userId = user._id.toString();
  const ownerId = doc.ownerId.toString();
  const isOwner = userId === ownerId;
  const isAdmin = user.role === 'admin';

  if (isOwner || isAdmin) {
    return { allowed: true, status: 200, level: isOwner ? 'owner' : 'admin' };
  }

  // Always read the live active Share record from the database (G2: immediate revoke).
  const share = await Share.findOne({
    documentId: doc._id,
    userId: user._id,
  }).lean();

  // No active share record -> treat as non-existent (404) so doc IDs cannot be enumerated (G1).
  if (!share || share.status === 'revoked') {
    return { allowed: false, status: 404, reason: 'not_found' };
  }

  // Non-owners (even with a share) can never share, revoke, or delete (G4).
  if (action === 'share' || action === 'revoke' || action === 'delete') {
    return { allowed: false, status: 403, reason: 'owner_required' };
  }

  if (action === 'view') {
    return { allowed: true, status: 200, level: share.permission };
  }

  if (action === 'download') {
    if (share.permission === 'download') {
      return { allowed: true, status: 200, level: 'download' };
    }
    // View-only user is explicitly refused on /download (G3).
    return { allowed: false, status: 403, reason: 'download_not_permitted' };
  }

  return { allowed: false, status: 403, reason: 'invalid_action' };
}

module.exports = { authorize };
