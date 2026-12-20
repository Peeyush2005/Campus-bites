#!/usr/bin/env node
// ============================================================
//  Kuksi — scripts/migrate-single-restaurant.js
//  Idempotent migration from multi-vendor (vendor_1..4) to
//  single-restaurant Kuksi (vendors/kuksi).
//
//  Safety guarantees:
//   - Dry-run by default; pass --apply to write changes.
//   - Never deletes any document.
//   - Never touches orders, payments, tokens, inventoryLedger, or auditLogs.
//   - Reports (does not silently mutate) legacy staff & inventory records.
//
//  Usage:
//    node scripts/migrate-single-restaurant.js
//    node scripts/migrate-single-restaurant.js --apply
// ============================================================

const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { RESTAURANT_ID, RESTAURANT_NAME, ROLES } = require("../functions/src/constants");

const PROJECT_ID = process.env.GCLOUD_PROJECT || process.env.FIREBASE_PROJECT || "campus-bites-492e5";
const APPLY = process.argv.includes("--apply");
const LEGACY_VENDOR_IDS = ["vendor_1", "vendor_2", "vendor_3", "vendor_4"];

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

async function runMigration(db = getFirestore(), { apply = APPLY } = {}) {
  const now = new Date().toISOString();
  const report = {
    apply,
    restaurantCreated: false,
    restaurantUpdated: false,
    kuksiItemsBackfilled: 0,
    legacyVendorsArchived: 0,
    legacyMenuItemsArchived: 0,
    legacyStaffFound: [],
    legacyInventoryFound: []
  };

  // 1. Ensure vendors/kuksi exists
  const kuksiRef = db.collection("vendors").doc(RESTAURANT_ID);
  const kuksiSnap = await kuksiRef.get();
  if (!kuksiSnap.exists) {
    report.restaurantCreated = true;
    if (apply) {
      await kuksiRef.set({
        vendorId: RESTAURANT_ID,
        name: RESTAURANT_NAME,
        type: "Restaurant",
        emoji: "🍽️",
        isOpen: true,
        reopenTime: null,
        closedReason: null,
        rating: 0,
        reviewCount: 0,
        cancellationRate: 0,
        orderCount: 0,
        missedOrdersCount: 0,
        prepTimeMin: 10,
        categories: [],
        lastUpdated: now
      });
    }
  } else {
    const data = kuksiSnap.data();
    const updates = {};
    if (data.vendorId !== RESTAURANT_ID) updates.vendorId = RESTAURANT_ID;
    if (!data.name) updates.name = RESTAURANT_NAME;
    if (!Array.isArray(data.categories)) updates.categories = [];
    if (Object.keys(updates).length > 0) {
      report.restaurantUpdated = true;
      updates.lastUpdated = now;
      if (apply) {
        await kuksiRef.update(updates);
      }
    }
  }

  // 2. Backfill archived:false, sortOrder, and optional extras on existing kuksi menuItems
  const kuksiItemsSnap = await db
    .collection("menuItems")
    .where("vendorId", "==", RESTAURANT_ID)
    .get();

  let nextSort = kuksiItemsSnap.docs.reduce((max, d) => {
    const s = d.data().sortOrder;
    return typeof s === "number" ? Math.max(max, s) : max;
  }, -1) + 1;

  const backfillOps = [];
  for (const doc of kuksiItemsSnap.docs) {
    const d = doc.data();
    const updates = {};
    if (typeof d.archived !== "boolean") updates.archived = false;
    if (typeof d.sortOrder !== "number") updates.sortOrder = nextSort++;
    if (typeof d.description !== "string") updates.description = "";
    if (typeof d.isSpecial !== "boolean") updates.isSpecial = false;
    if (d.photoUrl === undefined) updates.photoUrl = null;
    if (d.photoPath === undefined) updates.photoPath = null;
    if (!d.schedule || typeof d.schedule !== "object") {
      updates.schedule = { enabled: false, startTime: "", endTime: "" };
    }
    if (Object.keys(updates).length > 0) {
      updates.updatedAt = now;
      backfillOps.push({ ref: doc.ref, updates });
    }
  }
  report.kuksiItemsBackfilled = backfillOps.length;
  if (apply && backfillOps.length > 0) {
    for (let i = 0; i < backfillOps.length; i += 400) {
      const batch = db.batch();
      backfillOps.slice(i, i + 400).forEach((op) => batch.update(op.ref, op.updates));
      await batch.commit();
    }
  }

  // 3. Archive legacy vendor_1..4 docs and their menuItems (never delete)
  const vendorsSnap = await db.collection("vendors").get();
  for (const doc of vendorsSnap.docs) {
    if (doc.id === RESTAURANT_ID) continue;
    const d = doc.data();
    if (LEGACY_VENDOR_IDS.includes(doc.id) || d.vendorId !== RESTAURANT_ID) {
      if (d.archived !== true || d.isOpen !== false) {
        report.legacyVendorsArchived++;
        if (apply) {
          await doc.ref.update({
            archived: true,
            isOpen: false,
            archivedAt: d.archivedAt || now,
            lastUpdated: now
          });
        }
      }
    }
  }

  const allMenuSnap = await db.collection("menuItems").get();
  const legacyMenuOps = [];
  for (const doc of allMenuSnap.docs) {
    const d = doc.data();
    if (d.vendorId !== RESTAURANT_ID) {
      if (d.archived !== true || d.available !== false) {
        legacyMenuOps.push({
          ref: doc.ref,
          updates: {
            archived: true,
            available: false,
            archivedAt: d.archivedAt || now,
            updatedAt: now
          }
        });
      }
    }
  }
  report.legacyMenuItemsArchived = legacyMenuOps.length;
  if (apply && legacyMenuOps.length > 0) {
    for (let i = 0; i < legacyMenuOps.length; i += 400) {
      const batch = db.batch();
      legacyMenuOps.slice(i, i + 400).forEach((op) => batch.update(op.ref, op.updates));
      await batch.commit();
    }
  }

  // 4. Report (do not silently mutate) staff & inventory bound to legacy vendors
  const usersSnap = await db.collection("users").where("role", "==", ROLES.STAFF).get();
  for (const doc of usersSnap.docs) {
    const u = doc.data();
    if (u.vendorId !== RESTAURANT_ID) {
      report.legacyStaffFound.push({
        uid: doc.id,
        email: u.email || "",
        vendorId: u.vendorId || null
      });
    }
  }

  const invSnap = await db.collection("inventoryItems").get();
  for (const doc of invSnap.docs) {
    const item = doc.data();
    if (item.vendorId !== RESTAURANT_ID) {
      report.legacyInventoryFound.push({
        itemId: doc.id,
        name: item.name || "",
        vendorId: item.vendorId || null,
        currentQty: item.currentQty || 0,
        baseUnit: item.baseUnit || ""
      });
    }
  }

  return report;
}

if (require.main === module) {
  runMigration()
    .then((report) => {
      console.log("Single-restaurant migration report:", JSON.stringify(report, null, 2));
      if (!report.apply) {
        console.log("Dry-run complete (no writes performed). Re-run with --apply to commit changes.");
      }
      process.exit(0);
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}

module.exports = { runMigration };
