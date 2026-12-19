// ============================================================
//  Kuksi / CampusBites — functions/src/auth.js
//  Server-enforced student/faculty registration & claims setup.
// ============================================================

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { ROLES, DEFAULT_ALLOWED_DOMAINS } = require("./constants");
const { writeAuditLog } = require("./audit");

function sanitizeString(val, maxLen = 120) {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

async function getAllowedDomains(db) {
  const snap = await db.collection("config").doc("app").get();
  if (snap.exists && snap.data().allowedDomains) {
    return snap.data().allowedDomains;
  }
  return DEFAULT_ALLOWED_DOMAINS;
}

function emailMatchesDomains(email, domains) {
  if (!email || !Array.isArray(domains)) return false;
  const parts = email.toLowerCase().split("@");
  if (parts.length !== 2) return false;
  const domain = parts[1];
  return domains.some((d) => domain === String(d).toLowerCase().trim());
}

const completeRegistration = onCall(async (request) => {
  if (!request.auth || !request.auth.uid) {
    throw new HttpsError("unauthenticated", "Authentication required.");
  }

  const uid = request.auth.uid;
  const authEmail = (request.auth.token.email || "").toLowerCase().trim();
  if (!authEmail) {
    throw new HttpsError("invalid-argument", "Authenticated account must have an email address.");
  }

  const db = getFirestore();
  const auth = getAuth();
  const userRef = db.collection("users").doc(uid);

  // Never allow self-registration to overwrite an existing privileged claim
  const existingClaimRole = request.auth.token.role;
  if (existingClaimRole === ROLES.STAFF || existingClaimRole === ROLES.OWNER) {
    const existingSnap = await userRef.get();
    if (!existingSnap.exists) {
      throw new HttpsError("failed-precondition", "Privileged account profile missing; contact owner.");
    }
  }

  const requestedPortal = request.data?.requestedPortal === ROLES.FACULTY ? ROLES.FACULTY : ROLES.STUDENT;
  const allowedDomains = await getAllowedDomains(db);

  const name = sanitizeString(request.data?.name, 100) || authEmail.split("@")[0];
  const phone = sanitizeString(request.data?.phone, 20);
  const dob = sanitizeString(request.data?.dob, 20);

  const txResult = await db.runTransaction(async (tx) => {
    const existingSnap = await tx.get(userRef);
    if (existingSnap.exists) {
      const existing = existingSnap.data();
      if (existing.disabled === true) {
        throw new HttpsError("permission-denied", "Account is disabled.");
      }
      return { isNew: false, profile: existing };
    }

    let assignedRole = null;
    if (requestedPortal === ROLES.FACULTY) {
      if (!emailMatchesDomains(authEmail, allowedDomains.faculty)) {
        throw new HttpsError(
          "permission-denied",
          `Use your faculty email ID (${(allowedDomains.faculty || []).map((d) => "@" + d).join(", ")}).`
        );
      }
      assignedRole = ROLES.FACULTY;
    } else {
      if (!emailMatchesDomains(authEmail, allowedDomains.student)) {
        throw new HttpsError(
          "permission-denied",
          `Use your student email ID (${(allowedDomains.student || []).map((d) => "@" + d).join(", ")}).`
        );
      }
      assignedRole = ROLES.STUDENT;
    }

    const now = new Date().toISOString();
    const profile = {
      uid,
      name,
      email: authEmail,
      phone,
      dob,
      role: assignedRole,
      vendorId: null,
      permissions: null,
      coins: 0,
      coinHistory: [],
      disabled: false,
      createdAt: now,
      updatedAt: now
    };

    tx.set(userRef, profile);

    const notifRef = db.collection("notifications").doc();
    tx.set(notifRef, {
      userId: uid,
      type: "success",
      icon: "🎉",
      message: "Welcome! Browse the daily menu and place your order.",
      read: false,
      createdAt: now
    });

    return { isNew: true, profile };
  }).catch(async (err) => {
    if (err instanceof HttpsError && err.code === "permission-denied" && err.message.startsWith("Use your ")) {
      await auth.deleteUser(uid).catch(() => {});
    }
    throw err;
  });

  const profile = txResult.profile;
  await auth.setCustomUserClaims(uid, {
    role: profile.role,
    vendorId: profile.vendorId || null,
    permissions: profile.permissions || null,
    disabled: false
  });

  if (txResult.isNew) {
    await writeAuditLog({
      actorUid: uid,
      actorRole: profile.role,
      actorName: profile.name,
      vendorId: null,
      action: "user.registered",
      entity: "users",
      entityId: uid,
      before: null,
      after: { email: authEmail, role: profile.role }
    });
  }

  return { profile, claimsUpdated: true };
});

module.exports = {
  completeRegistration
};
