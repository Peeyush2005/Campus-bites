#!/usr/bin/env node
// ============================================================
//  Kuksi / CampusBites — scripts/migrate-phase0.js
//  One-time migration script:
//   1. Strips plaintext `password` fields from all users/* docs.
//   2. Migrates legacy role `admin` -> `staff` with default permissions.
//   3. Disables legacy `*@campusbites.in` demo accounts (credentials in git history).
//   4. Syncs Firebase Auth custom claims for all users.
//   5. Migrates legacy order status `pickedUp` -> `completed`.
//   6. Ensures config/{app,features,refundPolicy} exist.
//
//  Usage:
//    node scripts/migrate-phase0.js --dry-run
//    node scripts/migrate-phase0.js
// ============================================================

const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const {
  APP_NAME,
  ROLES,
  ORDER_STATUS,
  FEATURES,
  DEFAULT_REFUND_POLICY,
  DEFAULT_ALLOWED_DOMAINS
} = require("../functions/src/constants");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT || "campus-bites-492e5";
const DRY_RUN = process.argv.includes("--dry-run");

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

async function migrate() {
  const db = getFirestore();
  const auth = getAuth();
  const now = new Date().toISOString();

  console.log(`Running Phase 0 migration (project=${PROJECT_ID}, dryRun=${DRY_RUN})...`);

  // 1-4. Users migration
  const usersSnap = await db.collection("users").get();
  const disabledLegacyAccounts = [];
  let strippedPasswords = 0;
  let migratedAdmins = 0;
  let syncedClaims = 0;

  for (const doc of usersSnap.docs) {
    const data = doc.data();
    const uid = doc.id;
    const email = (data.email || "").toLowerCase().trim();
    const updates = {};

    if (Object.prototype.hasOwnProperty.call(data, "password")) {
      updates.password = FieldValue.delete();
      strippedPasswords++;
    }

    let nextRole = data.role || ROLES.STUDENT;
    let nextVendorId = data.vendorId || null;
    let nextPermissions = data.permissions || null;
    let nextDisabled = Boolean(data.disabled);

    if (nextRole === "admin") {
      nextRole = ROLES.STAFF;
      nextPermissions = nextPermissions || { orders: true, menu: true, inventory: true };
      updates.role = nextRole;
      updates.permissions = nextPermissions;
      migratedAdmins++;
    }

    if (email.endsWith("@campusbites.in")) {
      nextDisabled = true;
      updates.disabled = true;
      disabledLegacyAccounts.push({ uid, email });
    }

    if (Object.keys(updates).length > 0) {
      updates.updatedAt = now;
      if (!DRY_RUN) {
        await doc.ref.update(updates);
      }
    }

    // Sync Auth user & custom claims if Auth record exists
    try {
      await auth.getUser(uid);
      if (!DRY_RUN) {
        if (nextDisabled) {
          await auth.updateUser(uid, { disabled: true });
          await auth.revokeRefreshTokens(uid);
        }
        await auth.setCustomUserClaims(uid, {
          role: nextRole,
          vendorId: nextVendorId,
          permissions: nextPermissions,
          disabled: nextDisabled
        });
      }
      syncedClaims++;
    } catch (err) {
      if (err.code !== "auth/user-not-found") {
        console.warn(`Warning syncing Auth for ${uid}:`, err.message);
      }
    }
  }

  // 5. Orders migration: pickedUp -> completed
  const ordersSnap = await db.collection("orders").where("status", "==", "pickedUp").get();
  let migratedOrders = 0;
  for (const doc of ordersSnap.docs) {
    const data = doc.data();
    const nextHistory = Array.isArray(data.statusHistory)
      ? data.statusHistory.map((h) => (h.status === "pickedUp" ? { ...h, status: ORDER_STATUS.COMPLETED } : h))
      : [];
    if (!DRY_RUN) {
      await doc.ref.update({
        status: ORDER_STATUS.COMPLETED,
        statusHistory: nextHistory,
        updatedAt: now
      });
    }
    migratedOrders++;
  }

  // 6. Ensure config docs exist
  const configDefaults = {
    app: { appName: APP_NAME, allowedDomains: DEFAULT_ALLOWED_DOMAINS, updatedAt: now },
    features: { ...FEATURES, updatedAt: now },
    refundPolicy: { ...DEFAULT_REFUND_POLICY, updatedAt: now }
  };
  for (const [docId, payload] of Object.entries(configDefaults)) {
    const ref = db.collection("config").doc(docId);
    const snap = await ref.get();
    if (!snap.exists && !DRY_RUN) {
      await ref.set(payload);
      console.log(`Created missing config/${docId}`);
    }
  }

  console.log("Migration summary:");
  console.log(`  Users scanned: ${usersSnap.size}`);
  console.log(`  Plaintext passwords stripped: ${strippedPasswords}`);
  console.log(`  Legacy admin -> staff migrated: ${migratedAdmins}`);
  console.log(`  Auth custom claims synced: ${syncedClaims}`);
  console.log(`  Legacy pickedUp -> completed orders: ${migratedOrders}`);
  if (disabledLegacyAccounts.length > 0) {
    console.warn("  ACTION REQUIRED: Disabled legacy *@campusbites.in accounts (credentials exposed in git history):");
    disabledLegacyAccounts.forEach((a) => console.warn(`    - ${a.email} (${a.uid})`));
    console.warn("  Provision replacement staff accounts via owner dashboard / createStaffAccount.");
  }
}

migrate()
  .then(() => {
    console.log("Migration complete.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Migration failed:", err);
    process.exit(1);
  });
