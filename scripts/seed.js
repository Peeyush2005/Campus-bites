#!/usr/bin/env node
// ============================================================
//  Kuksi / CampusBites — scripts/seed.js
//  Seeds vendors, menuItems, and config docs via Admin SDK.
//  Usage:
//    FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed.js
//    node scripts/seed.js --force   (overwrites existing docs)
// ============================================================

const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { VENDORS, MENU_ITEMS } = require("./seed-data");
const {
  APP_NAME,
  FEATURES,
  DEFAULT_REFUND_POLICY,
  DEFAULT_ALLOWED_DOMAINS
} = require("../functions/src/constants");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT || "campus-bites-492e5";
const FORCE = process.argv.includes("--force");

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

async function seed() {
  const db = getFirestore();
  const now = new Date().toISOString();

  // 1. Config documents
  const configs = {
    app: {
      appName: APP_NAME,
      allowedDomains: DEFAULT_ALLOWED_DOMAINS,
      updatedAt: now
    },
    features: {
      ...FEATURES,
      updatedAt: now
    },
    refundPolicy: {
      ...DEFAULT_REFUND_POLICY,
      updatedAt: now
    }
  };

  for (const [docId, data] of Object.entries(configs)) {
    const ref = db.collection("config").doc(docId);
    const snap = await ref.get();
    if (!snap.exists || FORCE) {
      await ref.set(data);
      console.log(`Seeded config/${docId}`);
    } else {
      console.log(`Skipped existing config/${docId}`);
    }
  }

  // 2. Vendors
  for (const vendor of VENDORS) {
    const ref = db.collection("vendors").doc(vendor.vendorId);
    const snap = await ref.get();
    if (!snap.exists || FORCE) {
      await ref.set({ ...vendor, lastUpdated: now });
      console.log(`Seeded vendor ${vendor.vendorId}`);
    } else {
      console.log(`Skipped existing vendor ${vendor.vendorId}`);
    }
  }

  // 3. Menu items (batched in chunks of 400)
  let createdCount = 0;
  let skippedCount = 0;
  const chunkSize = 400;
  for (let i = 0; i < MENU_ITEMS.length; i += chunkSize) {
    const chunk = MENU_ITEMS.slice(i, i + chunkSize);
    const batch = db.batch();
    let ops = 0;
    for (const item of chunk) {
      const ref = db.collection("menuItems").doc(item.id);
      const snap = await ref.get();
      if (!snap.exists || FORCE) {
        batch.set(ref, { ...item, createdAt: now, updatedAt: now });
        ops++;
        createdCount++;
      } else {
        skippedCount++;
      }
    }
    if (ops > 0) {
      await batch.commit();
    }
  }

  console.log(`Menu items complete: ${createdCount} written, ${skippedCount} skipped.`);
}

seed()
  .then(() => {
    console.log("Seed finished successfully.");
    process.exit(0);
  })
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
