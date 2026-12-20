const test = require("node:test");
const assert = require("node:assert/strict");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "campus-bites-492e5";
process.env.RAZORPAY_KEY_SECRET = "test_rzp_secret_123";
process.env.RAZORPAY_WEBHOOK_SECRET = "test_wh_secret_456";
process.env.NODE_ENV = "test";

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

const { completeRegistration } = require("../src/auth");
const { createStaffAccount, updateStaffPermissions } = require("../src/staff");
const { createPaymentOrder, verifyPayment } = require("../src/payments");
const { verifyCollectionToken, staffToggleVendorOpen } = require("../src/orders");
const {
  staffUpsertMenuItem,
  staffToggleMenuAvailability,
  archiveMenuItem,
  restoreMenuItem,
  reorderMenuItems,
  manageMenuCategory
} = require("../src/menu");
const { recordStockReceived } = require("../src/inventory");
const { getIstMinutesOfDay } = require("../src/menuSchedule");
const {
  setRazorpayClientFactory,
  computePaymentSignature
} = require("../src/razorpayClient");
const { ROLES, RESTAURANT_ID, ORDER_STATUS } = require("../src/constants");
const { runMigration } = require("../../scripts/migrate-single-restaurant");

const db = getFirestore();
const auth = getAuth();

let rzpCreateCount = 0;
const stubPayments = new Map();

function installStub() {
  rzpCreateCount = 0;
  stubPayments.clear();
  setRazorpayClientFactory(() => ({
    orders: {
      create: async ({ amount, currency, receipt }) => {
        rzpCreateCount++;
        return {
          id: `order_sr_${rzpCreateCount}`,
          amount,
          currency,
          receipt,
          status: "created"
        };
      }
    },
    payments: {
      fetch: async (id) => stubPayments.get(id),
      refund: async (id, { amount }) => ({ id: `rfnd_sr_${id}`, amount })
    }
  }));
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
    "menuItems",
    "orders",
    "payments",
    "paymentRefs",
    "tokens",
    "activeTokenCodes",
    "dailyCounters",
    "inventoryItems",
    "inventoryLedger",
    "notifications",
    "auditLogs",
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

  const staffMenu = await createStaffAccount.run({
    data: {
      email: "staff.menu@kuksi.app",
      password: "Staff@1234",
      name: "Menu Staff",
      permissions: { orders: true, menu: true, inventory: true }
    },
    auth: ownerAuth
  });
  const staffMenuAuth = {
    uid: staffMenu.uid,
    token: {
      email: "staff.menu@kuksi.app",
      role: ROLES.STAFF,
      vendorId: RESTAURANT_ID,
      permissions: staffMenu.permissions,
      disabled: false
    }
  };

  const staffNoMenu = await createStaffAccount.run({
    data: {
      email: "staff.nomenu@kuksi.app",
      password: "Staff@1234",
      name: "NoMenu Staff",
      permissions: { orders: true, menu: false, inventory: false }
    },
    auth: ownerAuth
  });
  const staffNoMenuAuth = {
    uid: staffNoMenu.uid,
    token: {
      email: "staff.nomenu@kuksi.app",
      role: ROLES.STAFF,
      vendorId: RESTAURANT_ID,
      permissions: staffNoMenu.permissions,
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

  return { ownerAuth, staffMenuAuth, staffNoMenuAuth, studentAuth };
}

function formatHHMM(totalMinutes) {
  const m = ((totalMinutes % 1440) + 1440) % 1440;
  const hh = String(Math.floor(m / 60)).padStart(2, "0");
  const mm = String(m % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

test.beforeEach(async () => {
  await clearAll();
  installStub();

  await db.collection("vendors").doc(RESTAURANT_ID).set({
    vendorId: RESTAURANT_ID,
    name: "Kuksi",
    isOpen: true,
    categories: [{ id: "cat_snacks", name: "Snacks" }]
  });
});

test("any client-supplied vendorId other than kuksi is rejected across all pinned functions", async () => {
  const { ownerAuth, staffMenuAuth, studentAuth } = await setupActors();

  await assert.rejects(
    () =>
      createStaffAccount.run({
        data: {
          email: "bad@kuksi.app",
          password: "Staff@1234",
          name: "Bad",
          vendorId: "vendor_1"
        },
        auth: ownerAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      updateStaffPermissions.run({
        data: {
          uid: staffMenuAuth.uid,
          vendorId: "vendor_2",
          permissions: { orders: true, menu: true, inventory: true }
        },
        auth: ownerAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: { vendorId: "vendor_1", name: "Puff", category: "Snacks", price: 20 },
        auth: ownerAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      staffToggleVendorOpen.run({
        data: { vendorId: "vendor_1", isOpen: false },
        auth: ownerAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      verifyCollectionToken.run({
        data: { vendorId: "vendor_1", code: "123456" },
        auth: staffMenuAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { vendorId: "vendor_1", name: "Potato", qty: 1, unit: "kg" },
        auth: staffMenuAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: { vendorId: "vendor_1", timeSlot: "1:00 PM", items: [{ id: "x", qty: 1 }] },
        auth: studentAuth
      }),
    (e) => e.code === "invalid-argument"
  );
});

test("createPaymentOrder integer paise math, MENU_CHANGED guard, scheduled availability, and in-flight payment verification", async () => {
  const { ownerAuth, studentAuth } = await setupActors();

  // Create item priced at 19.99 with extras
  const itemRes = await staffUpsertMenuItem.run({
    data: {
      name: "Special Roll",
      category: "Snacks",
      price: 19.99,
      description: "Crispy roll",
      isSpecial: true,
      photoUrl: "https://example.com/roll.jpg",
      photoPath: "menuItems/roll/photo.jpg"
    },
    auth: ownerAuth
  });
  assert.equal(itemRes.price, 19.99);
  assert.equal(itemRes.isSpecial, true);
  assert.equal(itemRes.description, "Crispy roll");

  // 1. Exact integer paise: 19.99 * 3 = 5997 paise (₹59.97)
  const okOrder = await createPaymentOrder.run({
    data: {
      timeSlot: "1:00 PM",
      expectedTotalPaise: 5997,
      items: [{ id: itemRes.itemId, qty: 3, expectedPricePaise: 1999 }]
    },
    auth: studentAuth
  });
  assert.equal(okOrder.amountPaise, 5997);
  assert.equal(okOrder.amount, 59.97);
  assert.equal(rzpCreateCount, 1);

  // 2. Owner changes price while student has an in-flight payment AND another cart open
  const updatedItem = await staffUpsertMenuItem.run({
    data: {
      itemId: itemRes.itemId,
      name: "Special Roll",
      category: "Snacks",
      price: 25,
      expectedUpdatedAt: itemRes.updatedAt
    },
    auth: ownerAuth
  });

  // In-flight payment at old price (5997 paise) STILL verifies and issues 1 token
  const payId = "pay_inflight_old_price";
  stubPayments.set(payId, {
    id: payId,
    order_id: okOrder.razorpayOrderId,
    amount: 5997,
    currency: "INR",
    status: "captured"
  });
  const sig = computePaymentSignature(
    okOrder.razorpayOrderId,
    payId,
    process.env.RAZORPAY_KEY_SECRET
  );
  const verified = await verifyPayment.run({
    data: {
      orderId: okOrder.orderId,
      razorpayOrderId: okOrder.razorpayOrderId,
      razorpayPaymentId: payId,
      razorpaySignature: sig
    },
    auth: studentAuth
  });
  assert.equal(verified.status, ORDER_STATUS.PENDING);
  assert.match(verified.tokenCode, /^\d{6}$/);

  // Stale cart with old expectedPricePaise/expectedTotalPaise -> MENU_CHANGED, NO Razorpay order created
  const rzpBefore = rzpCreateCount;
  const ordersBefore = (await db.collection("orders").get()).size;
  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: {
          timeSlot: "2:00 PM",
          expectedTotalPaise: 5997,
          items: [{ id: itemRes.itemId, qty: 3, expectedPricePaise: 1999 }]
        },
        auth: studentAuth
      }),
    (err) =>
      err.code === "failed-precondition" &&
      err.details?.code === "MENU_CHANGED" &&
      err.details?.serverTotalPaise === 7500 &&
      err.details?.changedItems?.[0]?.reason === "price_changed"
  );
  assert.equal(rzpCreateCount, rzpBefore);
  assert.equal((await db.collection("orders").get()).size, ordersBefore);

  // 3. Scheduled availability outside current IST window -> MENU_CHANGED
  const nowIstMin = getIstMinutesOfDay(new Date());
  const outsideStart = formatHHMM(nowIstMin + 120);
  const outsideEnd = formatHHMM(nowIstMin + 180);
  const schedUpdated = await staffUpsertMenuItem.run({
    data: {
      itemId: itemRes.itemId,
      name: "Special Roll",
      category: "Snacks",
      price: 25,
      schedule: { enabled: true, startTime: outsideStart, endTime: outsideEnd },
      expectedUpdatedAt: updatedItem.updatedAt
    },
    auth: ownerAuth
  });

  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: {
          timeSlot: "2:00 PM",
          expectedTotalPaise: 2500,
          items: [{ id: itemRes.itemId, qty: 1, expectedPricePaise: 2500 }]
        },
        auth: studentAuth
      }),
    (err) =>
      err.code === "failed-precondition" &&
      err.details?.code === "MENU_CHANGED" &&
      err.details?.changedItems?.[0]?.reason === "outside_schedule"
  );

  // Inside current IST window -> succeeds
  const insideStart = formatHHMM(nowIstMin - 30);
  const insideEnd = formatHHMM(nowIstMin + 30);
  await staffUpsertMenuItem.run({
    data: {
      itemId: itemRes.itemId,
      name: "Special Roll",
      category: "Snacks",
      price: 25,
      schedule: { enabled: true, startTime: insideStart, endTime: insideEnd },
      expectedUpdatedAt: schedUpdated.updatedAt
    },
    auth: ownerAuth
  });

  const insideOrder = await createPaymentOrder.run({
    data: {
      timeSlot: "2:00 PM",
      expectedTotalPaise: 2500,
      items: [{ id: itemRes.itemId, qty: 1, expectedPricePaise: 2500 }]
    },
    auth: studentAuth
  });
  assert.equal(insideOrder.amountPaise, 2500);
});

test("archive/restore, category CRUD, reorder, concurrency expectedUpdatedAt, validation, and audit logs", async () => {
  const { ownerAuth, staffMenuAuth, staffNoMenuAuth, studentAuth } = await setupActors();

  // 1. Category management: add, duplicate rejected, rename updates items atomically, remove non-empty rejected
  const catAdd = await manageMenuCategory.run({
    data: { action: "add", name: "Beverages" },
    auth: ownerAuth
  });
  assert.equal(catAdd.categories.length, 2);

  await assert.rejects(
    () => manageMenuCategory.run({ data: { action: "add", name: "beverages" }, auth: ownerAuth }),
    (e) => e.code === "already-exists"
  );

  // Staff & student cannot manage categories
  await assert.rejects(
    () => manageMenuCategory.run({ data: { action: "add", name: "Desserts" }, auth: staffMenuAuth }),
    (e) => e.code === "permission-denied"
  );
  await assert.rejects(
    () => manageMenuCategory.run({ data: { action: "add", name: "Desserts" }, auth: studentAuth }),
    (e) => e.code === "permission-denied"
  );

  // Unknown category rejected on item create
  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: { name: "Tea", category: "NonExistent", price: 15 },
        auth: ownerAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  // Unknown field rejected
  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: { name: "Tea", category: "Beverages", price: 15, hackerField: true },
        auth: ownerAuth
      }),
    (e) => e.code === "invalid-argument"
  );

  // Create two items in Beverages
  const tea = await staffUpsertMenuItem.run({
    data: { name: "Masala Tea", category: "Beverages", price: 15 },
    auth: ownerAuth
  });
  const coffee = await staffUpsertMenuItem.run({
    data: { name: "Filter Coffee", category: "Beverages", price: 25 },
    auth: ownerAuth
  });

  // Duplicate name within same category (case-insensitive) rejected
  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: { name: "masala tea", category: "Beverages", price: 20 },
        auth: ownerAuth
      }),
    (e) => e.code === "already-exists"
  );

  // Rename category Beverages -> Hot Drinks updates both items atomically
  const bevCat = catAdd.categories.find((c) => c.name === "Beverages");
  const renamed = await manageMenuCategory.run({
    data: { action: "rename", categoryId: bevCat.id, name: "Hot Drinks" },
    auth: ownerAuth
  });
  assert.equal(renamed.updatedItems, 2);
  const teaAfterRename = (await db.collection("menuItems").doc(tea.itemId).get()).data();
  assert.equal(teaAfterRename.category, "Hot Drinks");

  // Cannot remove non-empty category
  await assert.rejects(
    () => manageMenuCategory.run({ data: { action: "remove", categoryId: bevCat.id }, auth: ownerAuth }),
    (e) => e.code === "failed-precondition"
  );

  // 2. Concurrency guard: stale expectedUpdatedAt rejected
  const freshTea = (await db.collection("menuItems").doc(tea.itemId).get()).data();
  const edit1 = await staffUpsertMenuItem.run({
    data: {
      itemId: tea.itemId,
      name: "Masala Tea",
      category: "Hot Drinks",
      price: 18,
      expectedUpdatedAt: freshTea.updatedAt
    },
    auth: ownerAuth
  });
  assert.equal(edit1.price, 18);

  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: {
          itemId: tea.itemId,
          name: "Masala Tea",
          category: "Hot Drinks",
          price: 22,
          expectedUpdatedAt: freshTea.updatedAt // stale!
        },
        auth: ownerAuth
      }),
    (e) => e.code === "failed-precondition" && e.message.includes("changed by someone else")
  );

  // 3. Reorder items (owner-only)
  await assert.rejects(
    () => reorderMenuItems.run({ data: { orderedIds: [coffee.itemId, tea.itemId] }, auth: staffMenuAuth }),
    (e) => e.code === "permission-denied"
  );
  await reorderMenuItems.run({
    data: { orderedIds: [coffee.itemId, tea.itemId] },
    auth: ownerAuth
  });
  assert.equal((await db.collection("menuItems").doc(coffee.itemId).get()).data().sortOrder, 0);
  assert.equal((await db.collection("menuItems").doc(tea.itemId).get()).data().sortOrder, 1);

  // 4. Archive & restore (never hard-deleted; archived hidden from active query & rejected at checkout)
  await archiveMenuItem.run({ data: { itemId: tea.itemId }, auth: ownerAuth });
  const activeQuery = await db
    .collection("menuItems")
    .where("vendorId", "==", RESTAURANT_ID)
    .where("archived", "==", false)
    .get();
  assert.equal(activeQuery.docs.some((d) => d.id === tea.itemId), false);

  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: { timeSlot: "1:00 PM", items: [{ id: tea.itemId, qty: 1 }] },
        auth: studentAuth
      }),
    (e) => e.code === "failed-precondition" && e.details?.code === "MENU_CHANGED"
  );

  await restoreMenuItem.run({ data: { itemId: tea.itemId }, auth: ownerAuth });
  const restoredDoc = (await db.collection("menuItems").doc(tea.itemId).get()).data();
  assert.equal(restoredDoc.archived, false);

  // Staff without menu permission cannot toggle or edit
  await assert.rejects(
    () => staffToggleMenuAvailability.run({ data: { itemId: tea.itemId, available: false }, auth: staffNoMenuAuth }),
    (e) => e.code === "permission-denied"
  );

  // Audit logs recorded for every menu mutation
  const auditSnap = await db.collection("auditLogs").get();
  const actions = auditSnap.docs.map((d) => d.data().action);
  for (const expected of [
    "menu.category_added",
    "menu.item_created",
    "menu.category_renamed",
    "menu.price_updated",
    "menu.reordered",
    "menu.item_archived",
    "menu.item_restored"
  ]) {
    assert.ok(actions.includes(expected), `Missing audit action ${expected}`);
  }
});

test("migrate-single-restaurant.js dry-run writes nothing, --apply is idempotent, and protected collections untouched", async () => {
  // Remove kuksi doc created by beforeEach to simulate pre-migration multi-vendor DB
  await db.collection("vendors").doc(RESTAURANT_ID).delete();

  // Seed legacy multi-vendor state + protected records
  await db.collection("vendors").doc("vendor_1").set({ vendorId: "vendor_1", name: "Legacy 1", isOpen: true });
  await db.collection("menuItems").doc("leg_item_1").set({ id: "leg_item_1", vendorId: "vendor_1", name: "Old Puff", price: 20, available: true });
  await db.collection("menuItems").doc("kuksi_item_1").set({ id: "kuksi_item_1", vendorId: RESTAURANT_ID, name: "Kuksi Puff", price: 25, available: true });
  await db.collection("users").doc("leg_staff").set({ uid: "leg_staff", email: "leg@kuksi.app", role: ROLES.STAFF, vendorId: "vendor_1" });
  await db.collection("inventoryItems").doc("leg_inv").set({ itemId: "leg_inv", vendorId: "vendor_1", name: "Potato", currentQty: 500, baseUnit: "g" });
  await db.collection("orders").doc("ord_keep").set({ orderId: "ord_keep", vendorId: "vendor_1", status: "completed", totalAmount: 20 });
  await db.collection("payments").doc("pay_keep").set({ paymentId: "pay_keep", vendorId: "vendor_1", amount: 20 });
  await db.collection("tokens").doc("tok_keep").set({ tokenId: "tok_keep", vendorId: "vendor_1", status: "used" });
  await db.collection("inventoryLedger").doc("led_keep").set({ entryId: "led_keep", vendorId: "vendor_1", qtyBase: 500 });
  await db.collection("auditLogs").doc("aud_keep").set({ action: "legacy.event", vendorId: "vendor_1" });

  // 1. Dry-run writes nothing
  const dryReport = await runMigration(db, { apply: false });
  assert.equal(dryReport.apply, false);
  assert.equal(dryReport.restaurantCreated, true);
  assert.equal(dryReport.kuksiItemsBackfilled, 1);
  assert.equal(dryReport.legacyVendorsArchived, 1);
  assert.equal(dryReport.legacyMenuItemsArchived, 1);
  assert.equal(dryReport.legacyStaffFound.length, 1);
  assert.equal(dryReport.legacyInventoryFound.length, 1);
  assert.equal((await db.collection("vendors").doc(RESTAURANT_ID).get()).exists, false);

  // 2. --apply writes changes
  const applyReport1 = await runMigration(db, { apply: true });
  assert.equal(applyReport1.restaurantCreated, true);
  assert.equal((await db.collection("vendors").doc(RESTAURANT_ID).get()).exists, true);
  assert.equal((await db.collection("vendors").doc("vendor_1").get()).data().archived, true);
  assert.equal((await db.collection("vendors").doc("vendor_1").get()).data().isOpen, false);
  assert.equal((await db.collection("menuItems").doc("leg_item_1").get()).data().archived, true);
  assert.equal((await db.collection("menuItems").doc("leg_item_1").get()).data().available, false);
  const kuksiItem = (await db.collection("menuItems").doc("kuksi_item_1").get()).data();
  assert.equal(kuksiItem.archived, false);
  assert.equal(typeof kuksiItem.sortOrder, "number");

  // Legacy staff & inventory reported, NOT silently mutated
  assert.equal((await db.collection("users").doc("leg_staff").get()).data().vendorId, "vendor_1");
  assert.equal((await db.collection("inventoryItems").doc("leg_inv").get()).data().vendorId, "vendor_1");

  // Protected collections untouched
  assert.equal((await db.collection("orders").doc("ord_keep").get()).data().vendorId, "vendor_1");
  assert.equal((await db.collection("payments").doc("pay_keep").get()).data().vendorId, "vendor_1");
  assert.equal((await db.collection("tokens").doc("tok_keep").get()).data().vendorId, "vendor_1");
  assert.equal((await db.collection("inventoryLedger").doc("led_keep").get()).data().vendorId, "vendor_1");
  assert.equal((await db.collection("auditLogs").doc("aud_keep").get()).data().vendorId, "vendor_1");

  // 3. Second --apply is idempotent (0 further mutations)
  const applyReport2 = await runMigration(db, { apply: true });
  assert.equal(applyReport2.restaurantCreated, false);
  assert.equal(applyReport2.restaurantUpdated, false);
  assert.equal(applyReport2.kuksiItemsBackfilled, 0);
  assert.equal(applyReport2.legacyVendorsArchived, 0);
  assert.equal(applyReport2.legacyMenuItemsArchived, 0);
});
