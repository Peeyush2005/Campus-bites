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
const { createStaffAccount, setUserDisabled } = require("../src/staff");
const { createPaymentOrder, verifyPayment } = require("../src/payments");
const { staffUpdateOrderStatus } = require("../src/orders");
const {
  recordStockReceived,
  recordStockConsumed,
  markStockExhausted,
  recordStockCorrection
} = require("../src/inventory");
const { issueRefund, runAutoCancelStaleOrders, cancelOrder } = require("../src/refunds");
const {
  setRazorpayClientFactory,
  computePaymentSignature
} = require("../src/razorpayClient");
const { ROLES, ORDER_STATUS, TOKEN_STATUS, FEATURES } = require("../src/constants");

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
        id: `order_p4_${rzpSeq++}`,
        amount,
        currency,
        receipt,
        status: "created"
      })
    },
    payments: {
      fetch: async (id) => stubPayments.get(id),
      refund: async (id, { amount }) => ({ id: `rfnd_p4_${id}_${amount}`, amount })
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

  const staff = await createStaffAccount.run({
    data: {
      email: "staff@kuksi.app",
      password: "Staff@1234",
      name: "Staff V1",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: true, inventory: true }
    },
    auth: ownerAuth
  });
  const staffAuth = {
    uid: staff.uid,
    token: {
      email: "staff@kuksi.app",
      role: ROLES.STAFF,
      vendorId: "vendor_1",
      permissions: staff.permissions,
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

  return { ownerAuth, staffAuth, studentAuth };
}

async function createPaidOrder(studentAuth, vendorId = "vendor_1", itemId = "item_001", qty = 1) {
  const orderRes = await createPaymentOrder.run({
    data: { vendorId, timeSlot: "1:00 PM", items: [{ id: itemId, qty }] },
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

  await db.collection("vendors").doc("vendor_1").set({
    vendorId: "vendor_1",
    name: "Fano's Bakery",
    isOpen: true,
    missedOrdersCount: 0
  });
  await db.collection("menuItems").doc("item_001").set({
    id: "item_001",
    vendorId: "vendor_1",
    name: "Veg Puff",
    category: "Puffs",
    price: 20,
    available: true
  });
  await db.collection("menuItems").doc("item_002").set({
    id: "item_002",
    vendorId: "vendor_1",
    name: "Cold Coffee",
    category: "Cold Coffee",
    price: 70,
    available: true
  });
});

test("owner-only issueRefund rejects staff/students, refunds payment, invalidates token, and reconciles report totals", async () => {
  const { ownerAuth, staffAuth, studentAuth } = await setupActors();

  const ord1 = await createPaidOrder(studentAuth, "vendor_1", "item_001", 2); // ₹40
  const ord2 = await createPaidOrder(studentAuth, "vendor_1", "item_002", 1); // ₹70

  // Staff and student cannot call issueRefund
  await assert.rejects(
    () =>
      issueRefund.run({
        data: { orderId: ord1.orderId, reason: "Staff attempt" },
        auth: staffAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      issueRefund.run({
        data: { orderId: ord1.orderId, reason: "Student attempt" },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );

  // Owner issues 50% manual refund on ord1 (₹20)
  const refRes = await issueRefund.run({
    data: { orderId: ord1.orderId, overridePct: 50, reason: "Partial quality refund" },
    auth: ownerAuth
  });
  assert.equal(refRes.status, ORDER_STATUS.REFUNDED);
  assert.equal(refRes.refundAmount, 20);
  assert.equal(refRes.refundPct, 50);

  const tok1 = (await db.collection("tokens").doc(ord1.tokenId).get()).data();
  assert.equal(tok1.status, TOKEN_STATUS.INVALIDATED);
  assert.equal((await db.collection("activeTokenCodes").doc(ord1.tokenCode).get()).exists, false);

  // Reconcile report totals directly from payments collection
  const paymentsSnap = await db.collection("payments").get();
  const payments = paymentsSnap.docs.map((d) => d.data());
  const gross = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const refunded = payments.reduce((s, p) => s + Number(p.refundedAmount || 0), 0);
  assert.equal(gross, 110); // 40 + 70
  assert.equal(refunded, 20);
  assert.equal(gross - refunded, 90);
  assert.ok(ord2.orderId);
});

test("autoCancelStaleOrders cancels stale pending orders, refunds 100%, and expires stale checkouts", async () => {
  const { staffAuth, studentAuth } = await setupActors();

  const staleOrd = await createPaidOrder(studentAuth, "vendor_1", "item_001", 1);
  const freshOrd = await createPaidOrder(studentAuth, "vendor_1", "item_002", 1);
  const acceptedOrd = await createPaidOrder(studentAuth, "vendor_1", "item_001", 1);

  await staffUpdateOrderStatus.run({
    data: { orderId: acceptedOrd.orderId, newStatus: ORDER_STATUS.ACCEPTED },
    auth: staffAuth
  });

  // Backdate staleOrd.autoCancelAt and acceptedOrd.autoCancelAt into the past
  const pastIso = new Date(Date.now() - 60 * 1000).toISOString();
  await db.collection("orders").doc(staleOrd.orderId).update({ autoCancelAt: pastIso });
  await db.collection("orders").doc(acceptedOrd.orderId).update({ autoCancelAt: pastIso });

  // Create an abandoned awaiting_payment order older than 30 min
  const abandoned = await createPaymentOrder.run({
    data: { vendorId: "vendor_1", timeSlot: "5:00 PM", items: [{ id: "item_001", qty: 1 }] },
    auth: studentAuth
  });
  await db
    .collection("orders")
    .doc(abandoned.orderId)
    .update({ createdAt: new Date(Date.now() - 45 * 60 * 1000).toISOString() });

  const summary = await runAutoCancelStaleOrders(new Date());
  assert.equal(summary.cancelledCount, 1);
  assert.equal(summary.expiredCheckouts, 1);

  const staleAfter = (await db.collection("orders").doc(staleOrd.orderId).get()).data();
  assert.equal(staleAfter.status, ORDER_STATUS.CANCELLED);
  assert.equal(staleAfter.refundAmount, 20);

  const freshAfter = (await db.collection("orders").doc(freshOrd.orderId).get()).data();
  assert.equal(freshAfter.status, ORDER_STATUS.PENDING);

  const acceptedAfter = (await db.collection("orders").doc(acceptedOrd.orderId).get()).data();
  assert.equal(acceptedAfter.status, ORDER_STATUS.ACCEPTED);

  const abandonedAfter = (await db.collection("orders").doc(abandoned.orderId).get()).data();
  assert.equal(abandonedAfter.status, ORDER_STATUS.PAYMENT_FAILED);

  const vendorAfter = (await db.collection("vendors").doc("vendor_1").get()).data();
  assert.equal(vendorAfter.missedOrdersCount, 1);
});

test("disabled users cannot call any callable; FEATURES flags toggle behavior cleanly", async () => {
  const { ownerAuth, staffAuth, studentAuth } = await setupActors();

  // Disable student and staff
  await setUserDisabled.run({
    data: { uid: studentAuth.uid, disabled: true, reason: "Test disable" },
    auth: ownerAuth
  });
  await setUserDisabled.run({
    data: { uid: staffAuth.uid, disabled: true, reason: "Test disable" },
    auth: ownerAuth
  });

  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: { vendorId: "vendor_1", timeSlot: "1:00 PM", items: [{ id: "item_001", qty: 1 }] },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      cancelOrder.run({
        data: { orderId: "ORD-NONE" },
        auth: studentAuth
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(
    () =>
      recordStockReceived.run({
        data: { vendorId: "vendor_1", name: "Sugar", qty: 1, unit: "kg" },
        auth: staffAuth
      }),
    (err) => err.code === "permission-denied"
  );

  // Re-enable both and test FEATURES flags on/off paths
  await setUserDisabled.run({ data: { uid: studentAuth.uid, disabled: false }, auth: ownerAuth });
  await setUserDisabled.run({ data: { uid: staffAuth.uid, disabled: false }, auth: ownerAuth });

  // 1. lowStockAlerts = true blocks ordering menu item linked to exhausted inventory
  const inv = await recordStockReceived.run({
    data: { vendorId: "vendor_1", name: "Flour", qty: 100, unit: "g", lowStockThreshold: 50 },
    auth: staffAuth
  });
  const con = await recordStockConsumed.run({
    data: { itemId: inv.itemId, qty: 100, unit: "g" },
    auth: staffAuth
  });
  await markStockExhausted.run({ data: { itemId: inv.itemId }, auth: staffAuth });
  await db.collection("menuItems").doc("item_001").update({ inventoryItemId: inv.itemId });

  await db.collection("config").doc("features").set({ ...FEATURES, lowStockAlerts: true });
  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: { vendorId: "vendor_1", timeSlot: "1:00 PM", items: [{ id: "item_001", qty: 1 }] },
        auth: studentAuth
      }),
    (err) => err.code === "failed-precondition"
  );

  // 2. partialConsumption = false rejects partial consumption; stockApproval = true blocks staff correction
  await recordStockReceived.run({
    data: { itemId: inv.itemId, qty: 200, unit: "g" },
    auth: staffAuth
  });
  await db.collection("config").doc("features").set({
    ...FEATURES,
    partialConsumption: false,
    stockApproval: true
  });

  await assert.rejects(
    () =>
      recordStockConsumed.run({
        data: { itemId: inv.itemId, qty: 50, unit: "g" },
        auth: staffAuth
      }),
    (err) => err.code === "failed-precondition"
  );
  await assert.rejects(
    () =>
      recordStockCorrection.run({
        data: {
          itemId: inv.itemId,
          correctsEntryId: con.entryId,
          deltaQty: 10,
          unit: "g",
          reason: "Staff correction blocked"
        },
        auth: staffAuth
      }),
    (err) => err.code === "failed-precondition"
  );

  // Owner can still record correction when stockApproval = true
  const ownerCorr = await recordStockCorrection.run({
    data: {
      itemId: inv.itemId,
      correctsEntryId: con.entryId,
      deltaQty: 10,
      unit: "g",
      reason: "Owner approved correction"
    },
    auth: ownerAuth
  });
  assert.equal(ownerCorr.currentQty, 210);
});
