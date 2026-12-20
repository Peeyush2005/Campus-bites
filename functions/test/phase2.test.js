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
const { createStaffAccount } = require("../src/staff");
const { createPaymentOrder, verifyPayment } = require("../src/payments");
const {
  staffUpdateOrderStatus,
  verifyCollectionToken,
  completeOrder,
  staffToggleVendorOpen
} = require("../src/orders");
const {
  staffToggleMenuAvailability,
  staffUpsertMenuItem,
  archiveMenuItem
} = require("../src/menu");
const {
  setRazorpayClientFactory,
  computePaymentSignature
} = require("../src/razorpayClient");
const { ROLES, RESTAURANT_ID, ORDER_STATUS, TOKEN_STATUS } = require("../src/constants");

const db = getFirestore();
const auth = getAuth();

let rzpSeq = 1;
const stubPayments = new Map();

function installStub() {
  rzpSeq = 1;
  stubPayments.clear();
  setRazorpayClientFactory(() => ({
    orders: {
      create: async ({ amount, currency, receipt }) => ({
        id: `order_p2_${rzpSeq++}`,
        amount,
        currency,
        receipt,
        status: "created"
      })
    },
    payments: {
      fetch: async (id) => stubPayments.get(id),
      refund: async (id, { amount }) => ({ id: `rfnd_p2_${id}`, amount })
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

  const staffA = await createStaffAccount.run({
    data: {
      email: "staff.a@kuksi.app",
      password: "Staff@1234",
      name: "Staff A",
      permissions: { orders: true, menu: true, inventory: false }
    },
    auth: ownerAuth
  });
  const staffAAuth = {
    uid: staffA.uid,
    token: {
      email: "staff.a@kuksi.app",
      role: ROLES.STAFF,
      vendorId: RESTAURANT_ID,
      permissions: staffA.permissions,
      disabled: false
    }
  };

  const staffANoMenu = await createStaffAccount.run({
    data: {
      email: "staff.nomenu@kuksi.app",
      password: "Staff@1234",
      name: "Staff Orders Only",
      permissions: { orders: true, menu: false, inventory: false }
    },
    auth: ownerAuth
  });
  const staffANoMenuAuth = {
    uid: staffANoMenu.uid,
    token: {
      email: "staff.nomenu@kuksi.app",
      role: ROLES.STAFF,
      vendorId: RESTAURANT_ID,
      permissions: staffANoMenu.permissions,
      disabled: false
    }
  };

  const legacyStaffUser = await auth.createUser({
    email: "staff.legacy@kuksi.app",
    password: "Staff@1234"
  });
  await auth.setCustomUserClaims(legacyStaffUser.uid, {
    role: ROLES.STAFF,
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  });
  await db.collection("users").doc(legacyStaffUser.uid).set({
    uid: legacyStaffUser.uid,
    email: "staff.legacy@kuksi.app",
    name: "Legacy Staff",
    role: ROLES.STAFF,
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  });
  const legacyStaffAuth = {
    uid: legacyStaffUser.uid,
    token: {
      email: "staff.legacy@kuksi.app",
      role: ROLES.STAFF,
      vendorId: "legacy_outlet",
      permissions: { orders: true, menu: true, inventory: true },
      disabled: false
    }
  };

  const stuUser = await auth.createUser({
    email: "stu@s.amity.edu",
    password: "Password@123"
  });
  await completeRegistration.run({
    data: { requestedPortal: "student", name: "Student One" },
    auth: { uid: stuUser.uid, token: { email: "stu@s.amity.edu" } }
  });
  const studentAuth = {
    uid: stuUser.uid,
    token: { email: "stu@s.amity.edu", role: ROLES.STUDENT, disabled: false }
  };

  return { ownerAuth, staffAAuth, staffANoMenuAuth, legacyStaffAuth, studentAuth };
}

async function createPaidOrder(studentAuth, itemId = "item_001") {
  const orderRes = await createPaymentOrder.run({
    data: {
      timeSlot: "1:00 PM",
      items: [{ id: itemId, qty: 1 }]
    },
    auth: studentAuth
  });
  const payId = `pay_${orderRes.orderId}`;
  stubPayments.set(payId, {
    id: payId,
    order_id: orderRes.razorpayOrderId,
    amount: orderRes.amountPaise,
    currency: "INR",
    status: "captured"
  });
  const sig = computePaymentSignature(
    orderRes.razorpayOrderId,
    payId,
    process.env.RAZORPAY_KEY_SECRET
  );
  const verified = await verifyPayment.run({
    data: {
      orderId: orderRes.orderId,
      razorpayOrderId: orderRes.razorpayOrderId,
      razorpayPaymentId: payId,
      razorpaySignature: sig
    },
    auth: studentAuth
  });
  return { ...orderRes, ...verified };
}

test.beforeEach(async () => {
  await clearAll();
  installStub();

  await db.collection("vendors").doc(RESTAURANT_ID).set({
    vendorId: RESTAURANT_ID,
    name: "Kuksi",
    isOpen: true,
    prepTimeMin: 10,
    categories: [
      { id: "cat_puffs", name: "Puffs" },
      { id: "cat_buns", name: "Buns" }
    ]
  });
  await db.collection("menuItems").doc("item_001").set({
    id: "item_001",
    vendorId: RESTAURANT_ID,
    name: "Veg Puff",
    category: "Puffs",
    price: 20,
    available: true,
    archived: false,
    sortOrder: 0,
    emoji: "🥐",
    prepTime: 8,
    updatedAt: "2026-12-20T00:00:00.000Z"
  });
});

test("token verifies once under concurrent calls, rejects before ready, and cannot be reused after completion", async () => {
  const { staffAAuth, studentAuth } = await setupActors();
  const order = await createPaidOrder(studentAuth, "item_001");

  await assert.rejects(
    () =>
      verifyCollectionToken.run({
        data: { code: order.tokenCode },
        auth: staffAAuth
      }),
    (err) => err.code === "failed-precondition"
  );

  await staffUpdateOrderStatus.run({
    data: { orderId: order.orderId, newStatus: ORDER_STATUS.ACCEPTED },
    auth: staffAAuth
  });
  await staffUpdateOrderStatus.run({
    data: { orderId: order.orderId, newStatus: ORDER_STATUS.PREPARING },
    auth: staffAAuth
  });
  await staffUpdateOrderStatus.run({
    data: { orderId: order.orderId, newStatus: ORDER_STATUS.READY },
    auth: staffAAuth
  });

  await assert.rejects(
    () => completeOrder.run({ data: { orderId: order.orderId }, auth: staffAAuth }),
    (err) => err.code === "failed-precondition"
  );

  const results = await Promise.allSettled([
    verifyCollectionToken.run({
      data: { code: order.tokenCode },
      auth: staffAAuth
    }),
    verifyCollectionToken.run({
      data: { scannedPayload: order.qrPayload },
      auth: staffAAuth
    })
  ]);

  const fulfilled = results.filter((r) => r.status === "fulfilled");
  const rejected = results.filter((r) => r.status === "rejected");
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(fulfilled[0].value.paperTokenNumber, 1);
  assert.equal(rejected[0].reason.code, "failed-precondition");

  const completed = await completeOrder.run({
    data: { orderId: order.orderId },
    auth: staffAAuth
  });
  assert.equal(completed.status, ORDER_STATUS.COMPLETED);
  assert.equal(completed.tokenStatus, TOKEN_STATUS.USED);

  const tokSnap = await db.collection("tokens").doc(order.tokenId).get();
  assert.equal(tokSnap.data().status, TOKEN_STATUS.USED);
  const activeCodeSnap = await db.collection("activeTokenCodes").doc(order.tokenCode).get();
  assert.equal(activeCodeSnap.exists, false);

  await assert.rejects(
    () =>
      verifyCollectionToken.run({
        data: { code: order.tokenCode },
        auth: staffAAuth
      }),
    (err) => err.code === "failed-precondition"
  );
  await assert.rejects(
    () => completeOrder.run({ data: { orderId: order.orderId }, auth: staffAAuth }),
    (err) => err.code === "failed-precondition"
  );
});

test("legacy vendor rejection, permission enforcement, owner-only price/archive, and student rejection", async () => {
  const { ownerAuth, staffAAuth, staffANoMenuAuth, legacyStaffAuth, studentAuth } = await setupActors();
  const order = await createPaidOrder(studentAuth, "item_001");

  // Student cannot call any staff functions
  await assert.rejects(
    () =>
      staffUpdateOrderStatus.run({
        data: { orderId: order.orderId, newStatus: ORDER_STATUS.ACCEPTED },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      verifyCollectionToken.run({
        data: { code: order.tokenCode },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () => completeOrder.run({ data: { orderId: order.orderId }, auth: studentAuth }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      staffToggleMenuAvailability.run({
        data: { itemId: "item_001", available: false },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );

  // Legacy-bound staff cannot touch Kuksi orders, tokens, shop status, or menu
  await assert.rejects(
    () =>
      staffUpdateOrderStatus.run({
        data: { orderId: order.orderId, newStatus: ORDER_STATUS.ACCEPTED },
        auth: legacyStaffAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      verifyCollectionToken.run({
        data: { code: order.tokenCode },
        auth: legacyStaffAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      staffToggleVendorOpen.run({
        data: { isOpen: false },
        auth: legacyStaffAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      staffToggleMenuAvailability.run({
        data: { itemId: "item_001", available: false },
        auth: legacyStaffAuth
      }),
    (err) => err.code === "permission-denied"
  );

  // Staff without `menu` permission cannot edit menu
  await assert.rejects(
    () =>
      staffToggleMenuAvailability.run({
        data: { itemId: "item_001", available: false },
        auth: staffANoMenuAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: {
          name: "Unauthorized Item",
          category: "Puffs",
          price: 30
        },
        auth: staffANoMenuAuth
      }),
    (err) => err.code === "permission-denied"
  );

  // Staff WITH `menu` permission can toggle availability and edit non-price fields, but CANNOT edit price or archive
  const toggled = await staffToggleMenuAvailability.run({
    data: { itemId: "item_001", available: false },
    auth: staffAAuth
  });
  assert.equal(toggled.available, false);

  await assert.rejects(
    () =>
      staffUpsertMenuItem.run({
        data: {
          itemId: "item_001",
          name: "Veg Puff",
          category: "Puffs",
          price: 999,
          available: true,
          expectedUpdatedAt: toggled.updatedAt
        },
        auth: staffAAuth
      }),
    (err) => err.code === "permission-denied"
  );

  await assert.rejects(
    () => archiveMenuItem.run({ data: { itemId: "item_001" }, auth: staffAAuth }),
    (err) => err.code === "permission-denied"
  );

  // Owner CAN edit price and it is audit-logged
  const ownerUpdated = await staffUpsertMenuItem.run({
    data: {
      itemId: "item_001",
      name: "Veg Puff",
      category: "Puffs",
      price: 25,
      available: true,
      expectedUpdatedAt: toggled.updatedAt
    },
    auth: ownerAuth
  });
  assert.equal(ownerUpdated.price, 25);

  const auditSnap = await db
    .collection("auditLogs")
    .where("action", "==", "menu.price_updated")
    .get();
  assert.equal(auditSnap.size, 1);
  assert.equal(auditSnap.docs[0].data().before.price, 20);
  assert.equal(auditSnap.docs[0].data().after.price, 25);

  // Staff with `menu` permission can add an item; owner archives it (never hard-deleted)
  const created = await staffUpsertMenuItem.run({
    data: {
      name: "Masala Bun",
      category: "Buns",
      price: 18,
      emoji: "🍞"
    },
    auth: staffAAuth
  });
  assert.ok(created.itemId);
  const archived = await archiveMenuItem.run({
    data: { itemId: created.itemId },
    auth: ownerAuth
  });
  assert.equal(archived.archived, true);
  const stillExists = await db.collection("menuItems").doc(created.itemId).get();
  assert.equal(stillExists.exists, true);
  assert.equal(stillExists.data().archived, true);
});

test("staff rejection of pending order triggers full refund and invalidates token", async () => {
  const { staffAAuth, studentAuth } = await setupActors();
  const order = await createPaidOrder(studentAuth, "item_001");

  const rejected = await staffUpdateOrderStatus.run({
    data: {
      orderId: order.orderId,
      newStatus: ORDER_STATUS.CANCELLED,
      reason: "Kitchen closed early"
    },
    auth: staffAAuth
  });
  assert.equal(rejected.status, ORDER_STATUS.CANCELLED);
  assert.equal(rejected.refundPct, 100);
  assert.equal(rejected.refundAmount, 20);

  const tokSnap = await db.collection("tokens").doc(order.tokenId).get();
  assert.equal(tokSnap.data().status, TOKEN_STATUS.INVALIDATED);
});
