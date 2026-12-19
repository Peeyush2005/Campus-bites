const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "campus-bites-492e5";
process.env.NODE_ENV = "test";

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

const { createStaffAccount } = require("../src/staff");
const { completeRegistration } = require("../src/auth");
const {
  toBaseUnits,
  recordStockReceived,
  recordStockConsumed,
  markStockExhausted,
  recordStockCorrection
} = require("../src/inventory");
const { ROLES, INVENTORY_STATUS, INVENTORY_LEDGER_TYPES } = require("../src/constants");

const db = getFirestore();
const auth = getAuth();

function loadFormatBaseQty() {
  const utilsCode = fs.readFileSync(path.join(__dirname, "..", "..", "js", "utils.js"), "utf8");
  const constCode = fs.readFileSync(path.join(__dirname, "..", "..", "js", "constants.js"), "utf8");
  const sandbox = {
    document: { addEventListener: () => {} },
    window: {},
    localStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    sessionStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} }
  };
  vm.runInNewContext(`${constCode}\n${utilsCode}\nthis.formatBaseQty = formatBaseQty;`, sandbox);
  return sandbox.formatBaseQty;
}

async function clearAll() {
  let nextPageToken;
  do {
    const list = await auth.listUsers(1000, nextPageToken);
    if (list.users.length > 0) {
      await auth.deleteUsers(list.users.map((u) => u.uid));
    }
    nextPageToken = list.pageToken;
  } while (nextPageToken);

  const cols = [
    "users",
    "vendors",
    "inventoryItems",
    "inventoryLedger",
    "auditLogs",
    "notifications",
    "config"
  ];
  for (const col of cols) {
    const snap = await db.collection(col).get();
    if (!snap.empty) {
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
}

async function setupActors() {
  const ownerUser = await auth.createUser({
    email: "owner@kuksi.app",
    password: "Owner@1234"
  });
  await auth.setCustomUserClaims(ownerUser.uid, {
    role: ROLES.OWNER,
    vendorId: null,
    permissions: null,
    disabled: false
  });
  await db.collection("users").doc(ownerUser.uid).set({
    uid: ownerUser.uid,
    email: "owner@kuksi.app",
    name: "Owner",
    role: ROLES.OWNER,
    disabled: false
  });
  const ownerAuth = {
    uid: ownerUser.uid,
    token: { email: "owner@kuksi.app", role: ROLES.OWNER, disabled: false }
  };

  const staffInv = await createStaffAccount.run({
    data: {
      email: "inv.v1@kuksi.app",
      password: "Staff@1234",
      name: "Inv Staff V1",
      vendorId: "vendor_1",
      permissions: { orders: false, menu: false, inventory: true }
    },
    auth: ownerAuth
  });
  const staffInvAuth = {
    uid: staffInv.uid,
    token: {
      email: "inv.v1@kuksi.app",
      role: ROLES.STAFF,
      vendorId: "vendor_1",
      permissions: staffInv.permissions,
      disabled: false
    }
  };

  const staffNoInv = await createStaffAccount.run({
    data: {
      email: "noinv.v1@kuksi.app",
      password: "Staff@1234",
      name: "NoInv Staff V1",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: true, inventory: false }
    },
    auth: ownerAuth
  });
  const staffNoInvAuth = {
    uid: staffNoInv.uid,
    token: {
      email: "noinv.v1@kuksi.app",
      role: ROLES.STAFF,
      vendorId: "vendor_1",
      permissions: staffNoInv.permissions,
      disabled: false
    }
  };

  const staffV2 = await createStaffAccount.run({
    data: {
      email: "inv.v2@kuksi.app",
      password: "Staff@1234",
      name: "Inv Staff V2",
      vendorId: "vendor_2",
      permissions: { orders: false, menu: false, inventory: true }
    },
    auth: ownerAuth
  });
  const staffV2Auth = {
    uid: staffV2.uid,
    token: {
      email: "inv.v2@kuksi.app",
      role: ROLES.STAFF,
      vendorId: "vendor_2",
      permissions: staffV2.permissions,
      disabled: false
    }
  };

  const stuUser = await auth.createUser({
    email: "stu@s.amity.edu",
    password: "Password@123"
  });
  await completeRegistration.run({
    data: { requestedPortal: "student", name: "Student" },
    auth: { uid: stuUser.uid, token: { email: "stu@s.amity.edu" } }
  });
  const studentAuth = {
    uid: stuUser.uid,
    token: { email: "stu@s.amity.edu", role: ROLES.STUDENT, disabled: false }
  };

  return { ownerAuth, staffInvAuth, staffNoInvAuth, staffV2Auth, studentAuth };
}

test.beforeEach(async () => {
  await clearAll();
  await db.collection("vendors").doc("vendor_1").set({
    vendorId: "vendor_1",
    name: "Fano's Bakery",
    isOpen: true
  });
  await db.collection("vendors").doc("vendor_2").set({
    vendorId: "vendor_2",
    name: "Kelvin Scale",
    isOpen: true
  });
});

test("unit conversions are exact and reject sub-base-unit fractions", () => {
  assert.deepEqual(toBaseUnits(1, "kg"), { baseUnit: "g", qtyBase: 1000 });
  assert.deepEqual(toBaseUnits(1.5, "kg"), { baseUnit: "g", qtyBase: 1500 });
  assert.deepEqual(toBaseUnits(250, "g"), { baseUnit: "g", qtyBase: 250 });
  assert.deepEqual(toBaseUnits(0.25, "L"), { baseUnit: "ml", qtyBase: 250 });
  assert.deepEqual(toBaseUnits(12, "pcs"), { baseUnit: "pcs", qtyBase: 12 });

  assert.throws(() => toBaseUnits(0.0001, "kg"), (err) => err.code === "invalid-argument");
  assert.throws(() => toBaseUnits(1.5, "pcs"), (err) => err.code === "invalid-argument");
  assert.throws(() => toBaseUnits(0, "g"), (err) => err.code === "invalid-argument");
  assert.throws(() => toBaseUnits(-5, "g"), (err) => err.code === "invalid-argument");
});

test("1000 g in, 250 g out -> 750 g remaining & displays as 750 g; exhaust rules; receipt preservation; traceable correction", async () => {
  const formatBaseQty = loadFormatBaseQty();
  const { staffInvAuth } = await setupActors();

  // 1. Receive 1 kg Potato
  const rec = await recordStockReceived.run({
    data: {
      vendorId: "vendor_1",
      name: "Potato",
      qty: 1,
      unit: "kg",
      note: "Morning delivery"
    },
    auth: staffInvAuth
  });
  assert.equal(rec.currentQty, 1000);
  assert.equal(rec.baseUnit, "g");
  assert.equal(rec.status, INVENTORY_STATUS.ACTIVE);

  // 2. Consume 250 g -> 750 g remaining and displays as "750 g"
  const con1 = await recordStockConsumed.run({
    data: { itemId: rec.itemId, qty: 250, unit: "g", note: "Prep batch 1" },
    auth: staffInvAuth
  });
  assert.equal(con1.currentQty, 750);
  assert.equal(formatBaseQty(con1.currentQty, con1.baseUnit), "750 g");

  // 3. Consumption above remaining rejected
  await assert.rejects(
    () =>
      recordStockConsumed.run({
        data: { itemId: rec.itemId, qty: 800, unit: "g" },
        auth: staffInvAuth
      }),
    (err) => err.code === "failed-precondition"
  );

  // 4. Exhaust at > 0 rejected
  await assert.rejects(
    () => markStockExhausted.run({ data: { itemId: rec.itemId }, auth: staffInvAuth }),
    (err) => err.code === "failed-precondition"
  );

  // 5. Consume remaining 750 g -> 0 g, then exhaust accepted
  const con2 = await recordStockConsumed.run({
    data: { itemId: rec.itemId, qty: 750, unit: "g" },
    auth: staffInvAuth
  });
  assert.equal(con2.currentQty, 0);

  const exh = await markStockExhausted.run({
    data: { itemId: rec.itemId },
    auth: staffInvAuth
  });
  assert.equal(exh.status, INVENTORY_STATUS.EXHAUSTED);

  // 6. Exhausting never removes any receipt or ledger entry
  const ledgerBeforeCorr = await db
    .collection("inventoryLedger")
    .where("itemId", "==", rec.itemId)
    .get();
  assert.equal(ledgerBeforeCorr.size, 4); // received + consumed + consumed + exhausted
  const origReceiptSnap = await db.collection("inventoryLedger").doc(rec.entryId).get();
  assert.equal(origReceiptSnap.exists, true);
  assert.equal(origReceiptSnap.data().qtyBase, 1000);

  // 7. Correction requires reason, keeps original entry untouched, links via correctsEntryId, and reactivates item
  await assert.rejects(
    () =>
      recordStockCorrection.run({
        data: {
          itemId: rec.itemId,
          correctsEntryId: con2.entryId,
          deltaQty: 100,
          unit: "g",
          reason: ""
        },
        auth: staffInvAuth
      }),
    (err) => err.code === "invalid-argument"
  );

  const corr = await recordStockCorrection.run({
    data: {
      itemId: rec.itemId,
      correctsEntryId: con2.entryId,
      deltaQty: 100,
      unit: "g",
      reason: "Over-reported consumption by 100 g"
    },
    auth: staffInvAuth
  });
  assert.equal(corr.currentQty, 100);
  assert.equal(corr.status, INVENTORY_STATUS.ACTIVE);
  assert.equal(corr.correctsEntryId, con2.entryId);

  // Original entry is completely unchanged
  const origCon2After = (await db.collection("inventoryLedger").doc(con2.entryId).get()).data();
  assert.equal(origCon2After.qtyBase, 750);
  assert.equal(origCon2After.type, INVENTORY_LEDGER_TYPES.CONSUMED);

  // Correction entry links to original
  const corrEntry = (await db.collection("inventoryLedger").doc(corr.entryId).get()).data();
  assert.equal(corrEntry.type, INVENTORY_LEDGER_TYPES.CORRECTION);
  assert.equal(corrEntry.correctsEntryId, con2.entryId);
  assert.equal(corrEntry.note, "Over-reported consumption by 100 g");

  // Correction of an exhausted status marker rejected
  await assert.rejects(
    () =>
      recordStockCorrection.run({
        data: {
          itemId: rec.itemId,
          correctsEntryId: exh.entryId,
          deltaQty: 50,
          unit: "g",
          reason: "Cannot correct status marker"
        },
        auth: staffInvAuth
      }),
    (err) => err.code === "invalid-argument"
  );

  // Correction driving stock negative rejected
  await assert.rejects(
    () =>
      recordStockCorrection.run({
        data: {
          itemId: rec.itemId,
          correctsEntryId: rec.entryId,
          deltaQty: -200,
          unit: "g",
          reason: "Invalid negative test"
        },
        auth: staffInvAuth
      }),
    (err) => err.code === "failed-precondition"
  );
});

test("concurrent consumptions cannot drive stock negative; permissions and vendor isolation enforced", async () => {
  const { staffInvAuth, staffNoInvAuth, staffV2Auth, studentAuth } = await setupActors();

  const rec = await recordStockReceived.run({
    data: { vendorId: "vendor_1", name: "Milk", qty: 500, unit: "ml" },
    auth: staffInvAuth
  });

  // Two concurrent 400 ml consumptions against 500 ml stock -> exactly ONE succeeds
  const results = await Promise.allSettled([
    recordStockConsumed.run({
      data: { itemId: rec.itemId, qty: 400, unit: "ml" },
      auth: staffInvAuth
    }),
    recordStockConsumed.run({
      data: { itemId: rec.itemId, qty: 400, unit: "ml" },
      auth: staffInvAuth
    })
  ]);

  const ok = results.filter((r) => r.status === "fulfilled");
  const fail = results.filter((r) => r.status === "rejected");
  assert.equal(ok.length, 1);
  assert.equal(fail.length, 1);
  assert.equal(fail[0].reason.code, "failed-precondition");

  const itemAfter = (await db.collection("inventoryItems").doc(rec.itemId).get()).data();
  assert.equal(itemAfter.currentQty, 100);

  // Staff without inventory permission rejected
  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { vendorId: "vendor_1", name: "Sugar", qty: 1, unit: "kg" },
        auth: staffNoInvAuth
      }),
    (err) => err.code === "permission-denied"
  );

  // Cross-vendor staff rejected
  await assert.rejects(
    () =>
      recordStockConsumed.run({
        data: { itemId: rec.itemId, qty: 50, unit: "ml" },
        auth: staffV2Auth
      }),
    (err) => err.code === "permission-denied"
  );

  // Student rejected
  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { vendorId: "vendor_1", name: "Sugar", qty: 1, unit: "kg" },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );
});
