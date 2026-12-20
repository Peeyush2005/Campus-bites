#!/usr/bin/env node
// ============================================================
//  Kuksi — scripts/seed.js
//  Seeds config/* and vendors/kuksi ONLY (no menu items in prod).
//  Pass --sample (emulator-only) to load clearly labelled SAMPLE items.
//  Usage:
//    FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 node scripts/seed.js --sample
//    node scripts/seed.js [--force]
// ============================================================

const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const {
  RESTAURANT_DOC,
  SAMPLE_CATEGORIES,
  SAMPLE_MENU_ITEMS
} = require("./seed-data");
const {
  APP_NAME,
  RESTAURANT_ID,
  FEATURES,
  DEFAULT_REFUND_POLICY,
  DEFAULT_ALLOWED_DOMAINS
} = require("../functions/src/constants");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT || "campus-bites-492e5";
const FORCE = process.argv.includes("--force");
const WITH_SAMPLE = process.argv.includes("--sample");

if (WITH_SAMPLE && !process.env.FIRESTORE_EMULATOR_HOST) {
  console.error("Refusing to seed --sample data outside the Firestore Emulator (FIRESTORE_EMULATOR_HOST is not set).");
  process.exit(1);
}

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
      restaurantId: RESTAURANT_ID,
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

  // 2. Single restaurant document: vendors/kuksi
  const restaurantRef = db.collection("vendors").doc(RESTAURANT_ID);
  const restaurantSnap = await restaurantRef.get();
  const categories = WITH_SAMPLE ? SAMPLE_CATEGORIES : [];
  if (!restaurantSnap.exists || FORCE) {
    await restaurantRef.set({
      ...RESTAURANT_DOC,
      categories,
      lastUpdated: now
    });
    console.log(`Seeded vendors/${RESTAURANT_ID}`);
  } else {
    console.log(`Skipped existing vendors/${RESTAURANT_ID}`);
  }

  // 3. Emulator-only sample menu items
  if (WITH_SAMPLE) {
    const batch = db.batch();
    let written = 0;
    for (const item of SAMPLE_MENU_ITEMS) {
      const ref = db.collection("menuItems").doc(item.id);
      const snap = await ref.get();
      if (!snap.exists || FORCE) {
        batch.set(ref, { ...item, createdAt: now, updatedAt: now });
        written++;
      }
    }
    if (written > 0) {
      await batch.commit();
    }
    console.log(`Sample menu items complete: ${written} written (emulator only).`);
  } else {
    console.log("Production seed: 0 menu items created (owner builds menu in UI).");
  }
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
