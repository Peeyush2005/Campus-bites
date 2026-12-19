// ============================================================
//  Kuksi / CampusBites — functions/src/staff.js
//  Owner-only staff provisioning, permissions, and user disable.
// ============================================================

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const { ROLES, STAFF_PERMISSIONS } = require("./constants");
const { requireRole, writeAuditLog } = require("./audit");

const PASSWORD_REGEX = /^(?=.*[A-Z])(?=.*\d)(?=.*[!@#$%^&*()_\-+={}\[\]:;"'<>,.?/\\|~`]).{8,}$/;

function normalizePermissions(raw) {
  const perms = {};
  for (const key of STAFF_PERMISSIONS) {
    perms[key] = Boolean(raw && raw[key] === true);
  }
  return perms;
}

const createStaffAccount = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);

  const email = typeof request.data?.email === "string" ? request.data.email.trim().toLowerCase() : "";
  const password = typeof request.data?.password === "string" ? request.data.password : "";
  const name = typeof request.data?.name === "string" ? request.data.name.trim().slice(0, 100) : "";
  const vendorId = typeof request.data?.vendorId === "string" ? request.data.vendorId.trim() : "";
  const permissions = normalizePermissions(request.data?.permissions);

  if (!email || !email.includes("@")) {
    throw new HttpsError("invalid-argument", "Valid staff email is required.");
  }
  if (!PASSWORD_REGEX.test(password)) {
    throw new HttpsError(
      "invalid-argument",
      "Password must be at least 8 characters with uppercase, number, and special character."
    );
  }
  if (!name) {
    throw new HttpsError("invalid-argument", "Staff name is required.");
  }
  if (!vendorId) {
    throw new HttpsError("invalid-argument", "vendorId is required.");
  }

  const db = getFirestore();
  const vendorSnap = await db.collection("vendors").doc(vendorId).get();
  if (!vendorSnap.exists) {
    throw new HttpsError("not-found", `Vendor '${vendorId}' does not exist.`);
  }

  const auth = getAuth();
  let userRecord;
  try {
    userRecord = await auth.createUser({
      email,
      password,
      displayName: name,
      disabled: false
    });
  } catch (err) {
    if (err.code === "auth/email-already-exists") {
      throw new HttpsError("already-exists", "An account with this email already exists.");
    }
    throw new HttpsError("internal", err.message || "Failed to create staff auth user.");
  }

  const claims = {
    role: ROLES.STAFF,
    vendorId,
    permissions,
    disabled: false
  };

  try {
    await auth.setCustomUserClaims(userRecord.uid, claims);

    const profile = {
      uid: userRecord.uid,
      name,
      email,
      phone: "",
      role: ROLES.STAFF,
      vendorId,
      permissions,
      coins: 0,
      coinHistory: [],
      disabled: false,
      createdBy: ctx.uid,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    await db.collection("users").doc(userRecord.uid).set(profile);

    await writeAuditLog({
      actorUid: ctx.uid,
      actorRole: ctx.user.role,
      actorName: ctx.user.name || null,
      vendorId,
      action: "staff.created",
      entity: "users",
      entityId: userRecord.uid,
      before: null,
      after: { email, name, role: ROLES.STAFF, vendorId, permissions }
    });

    return {
      uid: userRecord.uid,
      email,
      name,
      role: ROLES.STAFF,
      vendorId,
      permissions
    };
  } catch (err) {
    await auth.deleteUser(userRecord.uid).catch(() => {});
    throw new HttpsError("internal", err.message || "Failed to finalize staff account.");
  }
});

const updateStaffPermissions = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);

  const targetUid = typeof request.data?.uid === "string" ? request.data.uid.trim() : "";
  if (!targetUid) {
    throw new HttpsError("invalid-argument", "Target staff uid is required.");
  }

  const db = getFirestore();
  const targetRef = db.collection("users").doc(targetUid);
  const targetSnap = await targetRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError("not-found", "Staff user not found.");
  }

  const target = targetSnap.data();
  if (target.role !== ROLES.STAFF) {
    throw new HttpsError("failed-precondition", "Permissions can only be updated for staff accounts.");
  }

  const nextPermissions = normalizePermissions(request.data?.permissions);
  let nextVendorId = target.vendorId;
  if (typeof request.data?.vendorId === "string" && request.data.vendorId.trim()) {
    const candidateVendor = request.data.vendorId.trim();
    const vendorSnap = await db.collection("vendors").doc(candidateVendor).get();
    if (!vendorSnap.exists) {
      throw new HttpsError("not-found", `Vendor '${candidateVendor}' does not exist.`);
    }
    nextVendorId = candidateVendor;
  }

  const auth = getAuth();
  await auth.setCustomUserClaims(targetUid, {
    role: ROLES.STAFF,
    vendorId: nextVendorId,
    permissions: nextPermissions,
    disabled: Boolean(target.disabled)
  });
  await auth.revokeRefreshTokens(targetUid);

  await targetRef.update({
    vendorId: nextVendorId,
    permissions: nextPermissions,
    updatedAt: new Date().toISOString()
  });

  await writeAuditLog({
    actorUid: ctx.uid,
    actorRole: ctx.user.role,
    actorName: ctx.user.name || null,
    vendorId: nextVendorId,
    action: "staff.permissions_updated",
    entity: "users",
    entityId: targetUid,
    before: { vendorId: target.vendorId, permissions: target.permissions || {} },
    after: { vendorId: nextVendorId, permissions: nextPermissions }
  });

  return { uid: targetUid, vendorId: nextVendorId, permissions: nextPermissions };
});

const setUserDisabled = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);

  const targetUid = typeof request.data?.uid === "string" ? request.data.uid.trim() : "";
  const disabled = request.data?.disabled;
  const reason = typeof request.data?.reason === "string" ? request.data.reason.trim().slice(0, 200) : "";

  if (!targetUid || typeof disabled !== "boolean") {
    throw new HttpsError("invalid-argument", "uid and boolean disabled flag are required.");
  }
  if (targetUid === ctx.uid) {
    throw new HttpsError("failed-precondition", "Owner cannot disable their own account.");
  }

  const db = getFirestore();
  const targetRef = db.collection("users").doc(targetUid);
  const targetSnap = await targetRef.get();
  if (!targetSnap.exists) {
    throw new HttpsError("not-found", "Target user not found.");
  }

  const target = targetSnap.data();
  const auth = getAuth();

  await auth.updateUser(targetUid, { disabled });
  await auth.setCustomUserClaims(targetUid, {
    role: target.role,
    vendorId: target.vendorId || null,
    permissions: target.permissions || null,
    disabled
  });
  if (disabled) {
    await auth.revokeRefreshTokens(targetUid);
  }

  await targetRef.update({
    disabled,
    updatedAt: new Date().toISOString()
  });

  await writeAuditLog({
    actorUid: ctx.uid,
    actorRole: ctx.user.role,
    actorName: ctx.user.name || null,
    vendorId: target.vendorId || null,
    action: disabled ? "user.disabled" : "user.enabled",
    entity: "users",
    entityId: targetUid,
    before: { disabled: Boolean(target.disabled) },
    after: { disabled },
    metadata: reason ? { reason } : null
  });

  return { uid: targetUid, disabled };
});

module.exports = {
  createStaffAccount,
  updateStaffPermissions,
  setUserDisabled
};
