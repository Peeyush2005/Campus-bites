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
const { ROLES, RESTAURANT_ID, INVENTORY_STATUS, INVENTORY_LEDGER_TYPES } = require("../src/constants");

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
      email: "inv@kuksi.app",
      password: "Staff@1234",
      name: "Inv Staff",
      permissions: { orders: false, menu: false, inventory: true }
    },
    auth: ownerAuth
  });
  const staffInvAuth = {
    uid: staffInv.uid,
    token: {
      email: "inv@kuksi.app",
      role: ROLES.STAFF,
      vendorId: RESTAURANT_ID,
      permissions: staffInv.permissions,
      disabled: false
    }
  };

  const staffNoInv = await createStaffAccount.run({
    data: {
      email: "noinv@kuksi.app",
      password: "Staff@1234",
      name: "NoInv Staff",
      permissions: { orders: true, menu: true, inventory: false }
    },
    auth: ownerAuth
  });
  const staffNoInvAuth = {
    uid: staffNoInv.uid,
    token: {
      email: "noinv@kuksi.app",
      role: ROLES.STAFF,
      vendorId: RESTAURANT_ID,
      permissions: staffNoInv.permissions,
      disabled: false
    }
  };

  const legacyStaffUser = await auth.createUser({
    email: "inv.legacy@kuksi.app",
    password: "Staff@1234"
  });
  await auth.setCustomUserClaims(legacyStaffUser.uid, {
    role: ROLES.STAFF,
    vendorId: "legacy_outlet",
    permissions: { orders: false, menu: false, inventory: true },
    disabled: false
  });
  await db.collection("users").doc(legacyStaffUser.uid).set({
    uid: legacyStaffUser.uid,
    email: "inv.legacy@kuksi.app",
    name: "Legacy Inv Staff",
    role: ROLES.STAFF,
    vendorId: "legacy_outlet",
    permissions: { orders: false, menu: false, inventory: true },
    disabled: false
  });
  const legacyStaffAuth = {
    uid: legacyStaffUser.uid,
    token: {
      email: "inv.legacy@kuksi.app",
      role: ROLES.STAFF,
      vendorId: "legacy_outlet",
      permissions: { orders: false, menu: false, inventory: true },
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

  return { ownerAuth, staffInvAuth, staffNoInvAuth, legacyStaffAuth, studentAuth };
}

test.beforeEach(async () => {
  await clearAll();
  await db.collection("vendors").doc(RESTAURANT_ID).set({
    vendorId: RESTAURANT_ID,
    name: "Kuksi",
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

  const rec = await recordStockReceived.run({
    data: {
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

  const con1 = await recordStockConsumed.run({
    data: { itemId: rec.itemId, qty: 250, unit: "g", note: "Prep batch 1" },
    auth: staffInvAuth
  });
  assert.equal(con1.currentQty, 750);
  assert.equal(formatBaseQty(con1.currentQty, con1.baseUnit), "750 g");

  await assert.rejects(
    () =>
      recordStockConsumed.run({
        data: { itemId: rec.itemId, qty: 800, unit: "g" },
        auth: staffInvAuth
      }),
    (err) => err.code === "failed-precondition"
  );

  await assert.rejects(
    () => markStockExhausted.run({ data: { itemId: rec.itemId }, auth: staffInvAuth }),
    (err) => err.code === "failed-precondition"
  );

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

  const ledgerBeforeCorr = await db
    .collection("inventoryLedger")
    .where("itemId", "==", rec.itemId)
    .get();
  assert.equal(ledgerBeforeCorr.size, 4);
  const origReceiptSnap = await db.collection("inventoryLedger").doc(rec.entryId).get();
  assert.equal(origReceiptSnap.exists, true);
  assert.equal(origReceiptSnap.data().qtyBase, 1000);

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

  const origCon2After = (await db.collection("inventoryLedger").doc(con2.entryId).get()).data();
  assert.equal(origCon2After.qtyBase, 750);
  assert.equal(origCon2After.type, INVENTORY_LEDGER_TYPES.CONSUMED);

  const corrEntry = (await db.collection("inventoryLedger").doc(corr.entryId).get()).data();
  assert.equal(corrEntry.type, INVENTORY_LEDGER_TYPES.CORRECTION);
  assert.equal(corrEntry.correctsEntryId, con2.entryId);
  assert.equal(corrEntry.note, "Over-reported consumption by 100 g");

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

test("concurrent consumptions cannot drive stock negative; permissions and legacy vendor rejection enforced", async () => {
  const { staffInvAuth, staffNoInvAuth, legacyStaffAuth, studentAuth } = await setupActors();

  const rec = await recordStockReceived.run({
    data: { name: "Milk", qty: 500, unit: "ml" },
    auth: staffInvAuth
  });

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

  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { name: "Sugar", qty: 1, unit: "kg" },
        auth: staffNoInvAuth
      }),
    (err) => err.code === "permission-denied"
  );

  await assert.rejects(
    () =>
      recordStockConsumed.run({
        data: { itemId: rec.itemId, qty: 50, unit: "ml" },
        auth: legacyStaffAuth
      }),
    (err) => err.code === "permission-denied"
  );

  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { vendorId: "legacy_outlet", name: "Sugar", qty: 1, unit: "kg" },
        auth: staffInvAuth
      }),
    (err) => err.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { name: "Sugar", qty: 1, unit: "kg" },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );
});
