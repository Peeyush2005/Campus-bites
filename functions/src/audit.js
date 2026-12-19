// ============================================================
//  Kuksi / CampusBites — functions/src/audit.js
//  Server-side auth guards and append-only audit log helper.
// ============================================================

const { HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { ROLES } = require("./constants");

function getDb() {
  return getFirestore();
}

/**
 * Builds an immutable audit log payload.
 */
function buildAuditEntry({
  actorUid,
  actorRole,
  actorName = null,
  vendorId = null,
  action,
  entity,
  entityId,
  before = null,
  after = null,
  metadata = null
}) {
  if (!actorUid || !actorRole || !action || !entity || !entityId) {
    throw new Error("Missing required audit log fields");
  }
  return {
    actorUid,
    actorRole,
    actorName,
    vendorId,
    action,
    entity,
    entityId,
    before,
    after,
    metadata,
    timestamp: FieldValue.serverTimestamp()
  };
}

/**
 * Writes an append-only audit log entry directly or inside a Firestore transaction.
 */
async function writeAuditLog(entry, tx = null) {
  const db = getDb();
  const ref = db.collection("auditLogs").doc();
  const payload = buildAuditEntry(entry);
  if (tx) {
    tx.set(ref, payload);
  } else {
    await ref.set(payload);
  }
  return ref.id;
}

/**
 * Verifies caller is authenticated, has a valid user profile, and is not disabled.
 */
async function requireAuthAndEnabled(request) {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentication required.");
  }
  const uid = request.auth.uid;
  const token = request.auth.token || {};
  if (token.disabled === true) {
    throw new HttpsError("permission-denied", "Account is disabled.");
  }

  const db = getDb();
  const userSnap = await db.collection("users").doc(uid).get();
  if (!userSnap.exists) {
    throw new HttpsError("failed-precondition", "User profile not found.");
  }
  const user = userSnap.data();
  if (user.disabled === true) {
    throw new HttpsError("permission-denied", "Account is disabled.");
  }

  return { uid, token, user };
}

/**
 * Verifies caller holds one of the allowed roles (checked against both token claim and user doc).
 */
async function requireRole(request, allowedRoles) {
  const ctx = await requireAuthAndEnabled(request);
  const claimRole = ctx.token.role;
  const docRole = ctx.user.role;

  if (!claimRole || claimRole !== docRole || !allowedRoles.includes(claimRole)) {
    throw new HttpsError("permission-denied", "Insufficient role permissions.");
  }
  return ctx;
}

/**
 * Verifies caller is owner OR staff for the target vendor with the required permission.
 */
async function requireStaffOrOwner(request, permission, targetVendorId = null) {
  const ctx = await requireRole(request, [ROLES.OWNER, ROLES.STAFF]);
  if (ctx.user.role === ROLES.OWNER) {
    return ctx;
  }

  const staffVendorId = ctx.token.vendorId || ctx.user.vendorId;
  if (!staffVendorId) {
    throw new HttpsError("permission-denied", "Staff account is not assigned to a vendor.");
  }
  if (targetVendorId && staffVendorId !== targetVendorId) {
    throw new HttpsError("permission-denied", "Cross-vendor access is forbidden.");
  }

  const perms = ctx.user.permissions || {};
  const claimPerms = ctx.token.permissions || {};
  if (permission && (perms[permission] !== true || claimPerms[permission] !== true)) {
    throw new HttpsError("permission-denied", `Missing '${permission}' permission.`);
  }

  return ctx;
}

module.exports = {
  buildAuditEntry,
  writeAuditLog,
  requireAuthAndEnabled,
  requireRole,
  requireStaffOrOwner
};
