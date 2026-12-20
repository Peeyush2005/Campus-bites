const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { initializeTestEnvironment, assertFails } = require("@firebase/rules-unit-testing");

const fnRequire = createRequire(path.join(__dirname, "..", "functions", "package.json"));
const { initializeApp, getApps } = fnRequire("firebase-admin/app");
const { getAuth } = fnRequire("firebase-admin/auth");
const { getFirestore } = fnRequire("firebase-admin/firestore");

const PROJECT_ID = "campus-bites-492e5";
process.env.RAZORPAY_KEY_SECRET = "test_rzp_secret_123";
process.env.RAZORPAY_WEBHOOK_SECRET = "test_wh_secret_456";
process.env.NODE_ENV = "test";

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

const { completeRegistration } = require("../functions/src/auth");
const { createStaffAccount, updateStaffPermissions, setUserDisabled } = require("../functions/src/staff");
const { createPaymentOrder, verifyPayment, razorpayWebhook } = require("../functions/src/payments");
const { staffUpdateOrderStatus, verifyCollectionToken } = require("../functions/src/orders");
const { issueRefund, cancelOrder } = require("../functions/src/refunds");
const {
  setRazorpayClientFactory,
  computePaymentSignature,
  computeWebhookSignature
} = require("../functions/src/razorpayClient");
const { ROLES, RESTAURANT_ID, ORDER_STATUS } = require("../functions/src/constants");

const adminDb = getFirestore();
const adminAuth = getAuth();

let testEnv;
const stubPayments = new Map();

function parseHostPort(envVal, defaultHost, defaultPort) {
  if (!envVal) return { host: defaultHost, port: defaultPort };
  const [host, portStr] = envVal.split(":");
  return { host, port: Number(portStr) || defaultPort };
}

test.before(async () => {
  const { host, port } = parseHostPort(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1", 8080);
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port,
      rules: fs.readFileSync(path.join(__dirname, "..", "firestore.rules"), "utf8")
    }
  });

  setRazorpayClientFactory(() => ({
    orders: {
      create: async ({ amount, currency, receipt }) => ({
        id: `order_sec_${receipt}`,
        amount,
        currency,
        receipt,
        status: "created"
      })
    },
    payments: {
      fetch: async (id) => stubPayments.get(id),
      refund: async (id, { amount }) => ({ id: `rfnd_sec_${id}`, amount })
    }
  }));
});

test.after(async () => {
  if (testEnv) await testEnv.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  let nextPageToken;
  do {
    const list = await adminAuth.listUsers(1000, nextPageToken);
    if (list.users.length > 0) {
      await adminAuth.deleteUsers(list.users.map((u) => u.uid));
    }
    nextPageToken = list.pageToken;
  } while (nextPageToken);

  await adminDb.collection("vendors").doc(RESTAURANT_ID).set({
    vendorId: RESTAURANT_ID,
    name: "Kuksi",
    isOpen: true,
    categories: [{ id: "cat_1", name: "Snacks" }]
  });
  await adminDb.collection("menuItems").doc("item_1").set({
    id: "item_1",
    vendorId: RESTAURANT_ID,
    name: "Puff",
    category: "Snacks",
    price: 20,
    available: true,
    archived: false,
    sortOrder: 0
  });
});

test("OWASP Security Abuse Pass: role escalation, IDOR, legacy vendor rejection, replay, tamper, and immutability", async () => {
  const ownerRec = await adminAuth.createUser({ email: "owner@kuksi.app", password: "Owner@1234" });
  await adminAuth.setCustomUserClaims(ownerRec.uid, { role: ROLES.OWNER, disabled: false });
  await adminDb.collection("users").doc(ownerRec.uid).set({ uid: ownerRec.uid, email: "owner@kuksi.app", role: ROLES.OWNER, disabled: false });
  const ownerAuth = { uid: ownerRec.uid, token: { email: "owner@kuksi.app", role: ROLES.OWNER, disabled: false } };

  const staff1 = await createStaffAccount.run({
    data: { email: "s1@kuksi.app", password: "Staff@1234", name: "S1", permissions: { orders: true, menu: true, inventory: true } },
    auth: ownerAuth
  });
  const staff1Auth = { uid: staff1.uid, token: { role: ROLES.STAFF, vendorId: RESTAURANT_ID, permissions: staff1.permissions, disabled: false } };

  // Legacy staff bound to another outlet cannot access Kuksi
  const legacyStaffRec = await adminAuth.createUser({ email: "legacy@kuksi.app", password: "Staff@1234" });
  await adminAuth.setCustomUserClaims(legacyStaffRec.uid, {
    role: ROLES.STAFF,
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  });
  await adminDb.collection("users").doc(legacyStaffRec.uid).set({
    uid: legacyStaffRec.uid,
    email: "legacy@kuksi.app",
    role: ROLES.STAFF,
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  });
  const legacyStaffAuth = {
    uid: legacyStaffRec.uid,
    token: { role: ROLES.STAFF, vendorId: "legacy_outlet", permissions: { orders: true, menu: true, inventory: true }, disabled: false }
  };

  const stuARec = await adminAuth.createUser({ email: "a@s.amity.edu", password: "Password@123" });
  await completeRegistration.run({
    data: { requestedPortal: "student", role: "owner", coins: 99999, name: "Stu A" },
    auth: { uid: stuARec.uid, token: { email: "a@s.amity.edu" } }
  });
  const stuAAuth = { uid: stuARec.uid, token: { email: "a@s.amity.edu", role: ROLES.STUDENT, disabled: false } };

  const stuBRec = await adminAuth.createUser({ email: "b@s.amity.edu", password: "Password@123" });
  await completeRegistration.run({
    data: { requestedPortal: "student", name: "Stu B" },
    auth: { uid: stuBRec.uid, token: { email: "b@s.amity.edu" } }
  });
  const stuBAuth = { uid: stuBRec.uid, token: { email: "b@s.amity.edu", role: ROLES.STUDENT, disabled: false } };

  const ordA = await createPaymentOrder.run({
    data: { timeSlot: "1:00 PM", totalAmount: 1, items: [{ id: "item_1", qty: 2, price: 1 }] },
    auth: stuAAuth
  });
  assert.equal(ordA.amount, 40);

  const payA = "pay_sec_a";
  stubPayments.set(payA, { id: payA, order_id: ordA.razorpayOrderId, amount: 4000, currency: "INR", status: "captured" });
  const sigA = computePaymentSignature(ordA.razorpayOrderId, payA, process.env.RAZORPAY_KEY_SECRET);
  const confA = await verifyPayment.run({
    data: { orderId: ordA.orderId, razorpayOrderId: ordA.razorpayOrderId, razorpayPaymentId: payA, razorpaySignature: sigA },
    auth: stuAAuth
  });

  // 1. Role Escalation Abuse
  const stuADb = testEnv.authenticatedContext(stuARec.uid, { role: "student", disabled: false }).firestore();
  await assertFails(stuADb.collection("users").doc(stuARec.uid).update({ role: "owner" }));
  await assertFails(stuADb.collection("users").doc(stuARec.uid).update({ coins: 99999 }));
  await assertFails(stuADb.collection("users").doc(stuARec.uid).update({ permissions: { orders: true } }));
  await assert.rejects(() => createStaffAccount.run({ data: { email: "x@kuksi.app", password: "Staff@1234", name: "X" }, auth: stuAAuth }), (e) => e.code === "permission-denied");
  await assert.rejects(() => updateStaffPermissions.run({ data: { uid: staff1.uid, permissions: { orders: false } }, auth: staff1Auth }), (e) => e.code === "permission-denied");
  await assert.rejects(() => setUserDisabled.run({ data: { uid: stuARec.uid, disabled: true }, auth: staff1Auth }), (e) => e.code === "permission-denied");
  await assert.rejects(() => issueRefund.run({ data: { orderId: ordA.orderId }, auth: staff1Auth }), (e) => e.code === "permission-denied");

  // 2. IDOR & Legacy Vendor Abuse
  const stuBDb = testEnv.authenticatedContext(stuBRec.uid, { role: "student", disabled: false }).firestore();
  await assertFails(stuBDb.collection("users").doc(stuARec.uid).get());
  await assertFails(stuBDb.collection("orders").doc(ordA.orderId).get());
  await assertFails(stuBDb.collection("payments").doc(ordA.paymentId).get());
  await assertFails(stuBDb.collection("tokens").doc(confA.tokenId).get());
  await assert.rejects(() => cancelOrder.run({ data: { orderId: ordA.orderId }, auth: stuBAuth }), (e) => e.code === "permission-denied");
  await assert.rejects(() => verifyPayment.run({ data: { orderId: ordA.orderId, razorpayOrderId: ordA.razorpayOrderId, razorpayPaymentId: payA, razorpaySignature: sigA }, auth: stuBAuth }), (e) => e.code === "permission-denied");

  const legacyDb = testEnv.authenticatedContext(legacyStaffRec.uid, { role: "staff", vendorId: "legacy_outlet", permissions: { orders: true, menu: true, inventory: true }, disabled: false }).firestore();
  await assertFails(legacyDb.collection("orders").doc(ordA.orderId).get());
  await assertFails(legacyDb.collection("tokens").doc(confA.tokenId).get());
  await assert.rejects(() => staffUpdateOrderStatus.run({ data: { orderId: ordA.orderId, newStatus: ORDER_STATUS.ACCEPTED }, auth: legacyStaffAuth }), (e) => e.code === "permission-denied");
  await assert.rejects(() => verifyCollectionToken.run({ data: { code: confA.tokenCode }, auth: legacyStaffAuth }), (e) => e.code === "permission-denied");
  await assert.rejects(() => createPaymentOrder.run({ data: { vendorId: "legacy_outlet", timeSlot: "1:00 PM", items: [{ id: "item_1", qty: 1 }] }, auth: stuAAuth }), (e) => e.code === "invalid-argument");

  // 3. Replay & Tamper Abuse
  const ordB = await createPaymentOrder.run({
    data: { timeSlot: "2:00 PM", items: [{ id: "item_1", qty: 2 }] },
    auth: stuBAuth
  });
  stubPayments.set(payA, { id: payA, order_id: ordB.razorpayOrderId, amount: 4000, currency: "INR", status: "captured" });
  const replaySig = computePaymentSignature(ordB.razorpayOrderId, payA, process.env.RAZORPAY_KEY_SECRET);
  await assert.rejects(
    () => verifyPayment.run({ data: { orderId: ordB.orderId, razorpayOrderId: ordB.razorpayOrderId, razorpayPaymentId: payA, razorpaySignature: replaySig }, auth: stuBAuth }),
    (e) => e.code === "already-exists"
  );

  const whRes = { statusCode: 200, body: null, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
  const whBody = JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_fake", order_id: ordB.razorpayOrderId, amount: 4000, currency: "INR" } } } });
  await razorpayWebhook({ method: "POST", headers: { "x-razorpay-signature": computeWebhookSignature(whBody, "wrong_secret") }, get: () => computeWebhookSignature(whBody, "wrong_secret"), rawBody: Buffer.from(whBody), body: JSON.parse(whBody) }, whRes);
  assert.equal(whRes.statusCode, 400);

  // 4. Immutability Abuse
  const ownerDb = testEnv.authenticatedContext(ownerRec.uid, { role: "owner", disabled: false }).firestore();
  const auditSnap = await adminDb.collection("auditLogs").limit(1).get();
  const auditId = auditSnap.docs[0].id;
  await assertFails(ownerDb.collection("auditLogs").doc(auditId).update({ action: "tampered" }));
  await assertFails(ownerDb.collection("auditLogs").doc(auditId).delete());
  await assertFails(ownerDb.collection("auditLogs").doc("fake_log").set({ action: "fake" }));
});
