#!/usr/bin/env node
// ============================================================
//  Kuksi / CampusBites — scripts/create-owner.js
//  One-off Admin SDK script to provision the initial owner account.
//  Usage:
//    OWNER_EMAIL=owner@example.com OWNER_PASSWORD='...' OWNER_NAME='Owner' \
//      node scripts/create-owner.js
//  Or with CLI flags:
//    node scripts/create-owner.js --email owner@example.com --password '...' --name 'Owner'
// ============================================================

const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { ROLES } = require("../functions/src/constants");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT || "campus-bites-492e5";

function getArg(flag) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : null;
}

const email = (getArg("--email") || process.env.OWNER_EMAIL || "").trim().toLowerCase();
const password = getArg("--password") || process.env.OWNER_PASSWORD || "";
const name = (getArg("--name") || process.env.OWNER_NAME || "Canteen Owner").trim();

if (!email || !email.includes("@")) {
  console.error("Error: Provide a valid owner email via --email or OWNER_EMAIL.");
  process.exit(1);
}
if (!password || password.length < 8) {
  console.error("Error: Provide an owner password (>= 8 chars) via --password or OWNER_PASSWORD.");
  process.exit(1);
}

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

async function createOwner() {
  const auth = getAuth();
  const db = getFirestore();

  let userRecord;
  try {
    userRecord = await auth.getUserByEmail(email);
    await auth.updateUser(userRecord.uid, {
      password,
      displayName: name,
      disabled: false
    });
    console.log(`Updated existing Auth user ${userRecord.uid} (${email})`);
  } catch (err) {
    if (err.code === "auth/user-not-found") {
      userRecord = await auth.createUser({
        email,
        password,
        displayName: name,
        disabled: false
      });
      console.log(`Created Auth user ${userRecord.uid} (${email})`);
    } else {
      throw err;
    }
  }

  await auth.setCustomUserClaims(userRecord.uid, {
    role: ROLES.OWNER,
    vendorId: null,
    permissions: null,
    disabled: false
  });

  const now = new Date().toISOString();
  await db.collection("users").doc(userRecord.uid).set(
    {
      uid: userRecord.uid,
      name,
      email,
      phone: "",
      role: ROLES.OWNER,
      vendorId: null,
      permissions: null,
      coins: 0,
      coinHistory: [],
      disabled: false,
      createdAt: now,
      updatedAt: now
    },
    { merge: true }
  );

  await db.collection("auditLogs").add({
    actorUid: "system-cli",
    actorRole: "system",
    actorName: "create-owner.js",
    vendorId: null,
    action: "owner.provisioned",
    entity: "users",
    entityId: userRecord.uid,
    before: null,
    after: { email, name, role: ROLES.OWNER },
    metadata: null,
    timestamp: FieldValue.serverTimestamp()
  });

  console.log(`Owner provisioned successfully: uid=${userRecord.uid}, email=${email}`);
}

createOwner()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Failed to create owner:", err);
    process.exit(1);
  });
