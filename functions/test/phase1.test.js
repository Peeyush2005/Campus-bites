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
const {
  createPaymentOrder,
  verifyPayment,
  markPaymentFailed,
  emulatorCompleteTestPayment,
  razorpayWebhook
} = require("../src/payments");
const { cancelOrder } = require("../src/refunds");
const {
  setRazorpayClientFactory,
  computePaymentSignature,
  computeWebhookSignature
} = require("../src/razorpayClient");
const { ROLES, ORDER_STATUS, TOKEN_STATUS } = require("../src/constants");

const db = getFirestore();
const auth = getAuth();

let stubbedPayments = new Map();
let stubbedRefunds = [];
let rzpOrderSeq = 1;

function installRazorpayStub() {
  stubbedPayments = new Map();
  stubbedRefunds = [];
  rzpOrderSeq = 1;

  setRazorpayClientFactory(() => ({
    orders: {
      create: async ({ amount, currency, receipt }) => ({
        id: `order_rzp_${rzpOrderSeq++}`,
        amount,
        currency,
        receipt,
        status: "created"
      })
    },
    payments: {
      fetch: async (paymentId) => {
        const p = stubbedPayments.get(paymentId);
        if (!p) throw new Error("Payment not found in stub");
        return p;
      },
      refund: async (paymentId, { amount, notes }) => {
        const rfnd = {
          id: `rfnd_stub_${stubbedRefunds.length + 1}`,
          payment_id: paymentId,
          amount,
          notes
        };
        stubbedRefunds.push(rfnd);
        return rfnd;
      }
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

async function createStudent(email, name = "Student") {
  const u = await auth.createUser({ email, password: "Password@123" });
  await completeRegistration.run({
    data: { requestedPortal: "student", name },
    auth: { uid: u.uid, token: { email } }
  });
  return {
    uid: u.uid,
    token: { email, role: ROLES.STUDENT, disabled: false }
  };
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    }
  };
  return res;
}

test.beforeEach(async () => {
  await clearAll();
  installRazorpayStub();

  await db.collection("vendors").doc("vendor_1").set({
    vendorId: "vendor_1",
    name: "Fano's Bakery",
    emoji: "🍰",
    isOpen: true,
    prepTimeMin: 10
  });
  await db.collection("vendors").doc("vendor_2").set({
    vendorId: "vendor_2",
    name: "Closed Outlet",
    emoji: "🍦",
    isOpen: false,
    prepTimeMin: 10
  });
  await db.collection("menuItems").doc("item_001").set({
    id: "item_001",
    vendorId: "vendor_1",
    name: "Veg Puff",
    price: 20,
    available: true,
    emoji: "🥐"
  });
  await db.collection("menuItems").doc("item_002").set({
    id: "item_002",
    vendorId: "vendor_1",
    name: "Cold Coffee",
    price: 70,
    available: true,
    emoji: "☕"
  });
  await db.collection("menuItems").doc("item_oos").set({
    id: "item_oos",
    vendorId: "vendor_1",
    name: "Sold Out Cake",
    price: 400,
    available: false,
    emoji: "🎂"
  });
});

test("valid payment creates exactly one token, ignores client price, and credits coins server-side", async () => {
  const student = await createStudent("s1@s.amity.edu", "Alice");

  // Client tries to pass tampered totalAmount=1 and coin payment
  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: {
          vendorId: "vendor_1",
          timeSlot: "1:00 PM",
          paymentMethod: "coins",
          items: [{ id: "item_001", qty: 2 }]
        },
        auth: student
      }),
    (err) => err.code === "failed-precondition"
  );

  const orderRes = await createPaymentOrder.run({
    data: {
      vendorId: "vendor_1",
      timeSlot: "1:00 PM",
      totalAmount: 1, // ignored by server
      items: [
        { id: "item_001", qty: 2, price: 1 }, // 2 * 20 = 40
        { id: "item_002", qty: 1, price: 1 }  // 1 * 70 = 70 -> total 110
      ]
    },
    auth: student
  });

  assert.equal(orderRes.amount, 110);
  assert.equal(orderRes.amountPaise, 11000);
  assert.ok(orderRes.razorpayOrderId.startsWith("order_rzp_"));

  // Before payment confirmation: order is awaiting_payment and NO token exists
  const preOrder = (await db.collection("orders").doc(orderRes.orderId).get()).data();
  assert.equal(preOrder.status, ORDER_STATUS.AWAITING_PAYMENT);
  assert.equal(preOrder.pickupToken, null);
  assert.equal((await db.collection("tokens").get()).size, 0);

  const rzpPayId = "pay_valid_001";
  stubbedPayments.set(rzpPayId, {
    id: rzpPayId,
    order_id: orderRes.razorpayOrderId,
    amount: 11000,
    currency: "INR",
    status: "captured"
  });
  const sig = computePaymentSignature(
    orderRes.razorpayOrderId,
    rzpPayId,
    process.env.RAZORPAY_KEY_SECRET
  );

  const verified = await verifyPayment.run({
    data: {
      orderId: orderRes.orderId,
      razorpayOrderId: orderRes.razorpayOrderId,
      razorpayPaymentId: rzpPayId,
      razorpaySignature: sig
    },
    auth: student
  });

  assert.equal(verified.status, ORDER_STATUS.PENDING);
  assert.match(verified.tokenCode, /^\d{6}$/);
  assert.equal(verified.transactionRef, rzpPayId);

  const tokensSnap = await db.collection("tokens").get();
  assert.equal(tokensSnap.size, 1);
  const tokenDoc = tokensSnap.docs[0].data();
  assert.equal(tokenDoc.status, TOKEN_STATUS.ACTIVE);
  assert.equal(tokenDoc.orderId, orderRes.orderId);
  assert.equal(tokenDoc.transactionRef, rzpPayId);

  const userDoc = (await db.collection("users").doc(student.uid).get()).data();
  assert.equal(userDoc.coins, 11); // floor(110 / 10)
});

test("tampered signature, wrong amount, replayed payment id, and dismissed/failed payment never issue tokens", async () => {
  const student = await createStudent("s2@s.amity.edu", "Bob");

  const order1 = await createPaymentOrder.run({
    data: {
      vendorId: "vendor_1",
      timeSlot: "2:00 PM",
      items: [{ id: "item_001", qty: 1 }]
    },
    auth: student
  });

  // 1. Tampered signature
  stubbedPayments.set("pay_tamper", {
    id: "pay_tamper",
    order_id: order1.razorpayOrderId,
    amount: 2000,
    currency: "INR",
    status: "captured"
  });
  await assert.rejects(
    () =>
      verifyPayment.run({
        data: {
          orderId: order1.orderId,
          razorpayOrderId: order1.razorpayOrderId,
          razorpayPaymentId: "pay_tamper",
          razorpaySignature: "0".repeat(64)
        },
        auth: student
      }),
    (err) => err.code === "permission-denied"
  );
  assert.equal((await db.collection("tokens").get()).size, 0);

  // 2. Wrong amount returned by gateway
  const wrongAmtPayId = "pay_wrong_amt";
  stubbedPayments.set(wrongAmtPayId, {
    id: wrongAmtPayId,
    order_id: order1.razorpayOrderId,
    amount: 100, // ₹1 instead of ₹20
    currency: "INR",
    status: "captured"
  });
  const wrongAmtSig = computePaymentSignature(
    order1.razorpayOrderId,
    wrongAmtPayId,
    process.env.RAZORPAY_KEY_SECRET
  );
  await assert.rejects(
    () =>
      verifyPayment.run({
        data: {
          orderId: order1.orderId,
          razorpayOrderId: order1.razorpayOrderId,
          razorpayPaymentId: wrongAmtPayId,
          razorpaySignature: wrongAmtSig
        },
        auth: student
      }),
    (err) => err.code === "invalid-argument"
  );
  assert.equal((await db.collection("tokens").get()).size, 0);

  // 3. Confirm order1 legitimately, then try replaying its paymentId on order2
  const goodPayId = "pay_good_1";
  stubbedPayments.set(goodPayId, {
    id: goodPayId,
    order_id: order1.razorpayOrderId,
    amount: 2000,
    currency: "INR",
    status: "captured"
  });
  const goodSig = computePaymentSignature(
    order1.razorpayOrderId,
    goodPayId,
    process.env.RAZORPAY_KEY_SECRET
  );
  await verifyPayment.run({
    data: {
      orderId: order1.orderId,
      razorpayOrderId: order1.razorpayOrderId,
      razorpayPaymentId: goodPayId,
      razorpaySignature: goodSig
    },
    auth: student
  });
  assert.equal((await db.collection("tokens").get()).size, 1);

  const order2 = await createPaymentOrder.run({
    data: {
      vendorId: "vendor_1",
      timeSlot: "2:30 PM",
      items: [{ id: "item_001", qty: 1 }]
    },
    auth: student
  });
  stubbedPayments.set(goodPayId, {
    id: goodPayId,
    order_id: order2.razorpayOrderId,
    amount: 2000,
    currency: "INR",
    status: "captured"
  });
  const replaySig = computePaymentSignature(
    order2.razorpayOrderId,
    goodPayId,
    process.env.RAZORPAY_KEY_SECRET
  );
  await assert.rejects(
    () =>
      verifyPayment.run({
        data: {
          orderId: order2.orderId,
          razorpayOrderId: order2.razorpayOrderId,
          razorpayPaymentId: goodPayId,
          razorpaySignature: replaySig
        },
        auth: student
      }),
    (err) => err.code === "already-exists"
  );
  assert.equal((await db.collection("tokens").get()).size, 1);

  // 4. Payment dismissed / failed -> payment_failed, no token
  const failRes = await markPaymentFailed.run({
    data: { orderId: order2.orderId, reason: "User dismissed checkout" },
    auth: student
  });
  assert.equal(failRes.status, ORDER_STATUS.PAYMENT_FAILED);
  assert.equal((await db.collection("tokens").get()).size, 1);
});

test("webhook-before-verify and verify-before-webhook are idempotent and never create two tokens", async () => {
  const student = await createStudent("s3@s.amity.edu", "Charlie");

  // Case A: webhook arrives BEFORE verifyPayment
  const orderA = await createPaymentOrder.run({
    data: {
      vendorId: "vendor_1",
      timeSlot: "3:00 PM",
      items: [{ id: "item_001", qty: 1 }]
    },
    auth: student
  });
  const payA = "pay_wh_first";
  stubbedPayments.set(payA, {
    id: payA,
    order_id: orderA.razorpayOrderId,
    amount: 2000,
    currency: "INR",
    status: "captured"
  });

  const whPayloadA = {
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: payA,
          order_id: orderA.razorpayOrderId,
          amount: 2000,
          currency: "INR",
          status: "captured"
        }
      }
    }
  };
  const rawA = Buffer.from(JSON.stringify(whPayloadA), "utf8");
  const whSigA = computeWebhookSignature(rawA, process.env.RAZORPAY_WEBHOOK_SECRET);

  const resA = makeMockRes();
  await razorpayWebhook(
    {
      method: "POST",
      headers: { "x-razorpay-signature": whSigA },
      get: (h) => (h.toLowerCase() === "x-razorpay-signature" ? whSigA : ""),
      rawBody: rawA,
      body: whPayloadA
    },
    resA
  );
  assert.equal(resA.statusCode, 200);
  assert.equal(resA.body.alreadyConfirmed, false);

  // Now client verifyPayment arrives
  const sigA = computePaymentSignature(
    orderA.razorpayOrderId,
    payA,
    process.env.RAZORPAY_KEY_SECRET
  );
  const verifyAfterWh = await verifyPayment.run({
    data: {
      orderId: orderA.orderId,
      razorpayOrderId: orderA.razorpayOrderId,
      razorpayPaymentId: payA,
      razorpaySignature: sigA
    },
    auth: student
  });
  assert.equal(verifyAfterWh.alreadyConfirmed, true);
  assert.equal(verifyAfterWh.tokenId, resA.body.tokenId);
  assert.equal(verifyAfterWh.tokenCode, resA.body.tokenCode);

  // Case B: verifyPayment arrives BEFORE webhook
  const orderB = await createPaymentOrder.run({
    data: {
      vendorId: "vendor_1",
      timeSlot: "3:30 PM",
      items: [{ id: "item_002", qty: 1 }]
    },
    auth: student
  });
  const payB = "pay_verify_first";
  stubbedPayments.set(payB, {
    id: payB,
    order_id: orderB.razorpayOrderId,
    amount: 7000,
    currency: "INR",
    status: "captured"
  });
  const sigB = computePaymentSignature(
    orderB.razorpayOrderId,
    payB,
    process.env.RAZORPAY_KEY_SECRET
  );
  const verifyFirst = await verifyPayment.run({
    data: {
      orderId: orderB.orderId,
      razorpayOrderId: orderB.razorpayOrderId,
      razorpayPaymentId: payB,
      razorpaySignature: sigB
    },
    auth: student
  });
  assert.equal(verifyFirst.alreadyConfirmed, false);

  const whPayloadB = {
    event: "order.paid",
    payload: {
      payment: {
        entity: {
          id: payB,
          order_id: orderB.razorpayOrderId,
          amount: 7000,
          currency: "INR",
          status: "captured"
        }
      }
    }
  };
  const rawB = Buffer.from(JSON.stringify(whPayloadB), "utf8");
  const whSigB = computeWebhookSignature(rawB, process.env.RAZORPAY_WEBHOOK_SECRET);
  const resB = makeMockRes();
  await razorpayWebhook(
    {
      method: "POST",
      headers: { "x-razorpay-signature": whSigB },
      get: (h) => (h.toLowerCase() === "x-razorpay-signature" ? whSigB : ""),
      rawBody: rawB,
      body: whPayloadB
    },
    resB
  );
  assert.equal(resB.statusCode, 200);
  assert.equal(resB.body.alreadyConfirmed, true);
  assert.equal(resB.body.tokenId, verifyFirst.tokenId);

  // Exactly 2 tokens total (1 per order)
  assert.equal((await db.collection("tokens").get()).size, 2);
});

test("sold-out item and closed vendor rejected; student cancel refunds per policy and invalidates token", async () => {
  const student = await createStudent("s4@s.amity.edu", "Dana");

  // Sold-out item rejected
  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: {
          vendorId: "vendor_1",
          timeSlot: "4:00 PM",
          items: [{ id: "item_oos", qty: 1 }]
        },
        auth: student
      }),
    (err) => err.code === "failed-precondition"
  );

  // Closed vendor rejected
  await db.collection("menuItems").doc("item_v2").set({
    id: "item_v2",
    vendorId: "vendor_2",
    name: "Sundae",
    price: 90,
    available: true
  });
  await assert.rejects(
    () =>
      createPaymentOrder.run({
        data: {
          vendorId: "vendor_2",
          timeSlot: "4:00 PM",
          items: [{ id: "item_v2", qty: 1 }]
        },
        auth: student
      }),
    (err) => err.code === "failed-precondition"
  );

  // Place & confirm order, then cancel per refund policy (pending -> 100%)
  const orderRes = await createPaymentOrder.run({
    data: {
      vendorId: "vendor_1",
      timeSlot: "4:30 PM",
      items: [{ id: "item_002", qty: 1 }]
    },
    auth: student
  });
  const payId = "pay_cancel_1";
  stubbedPayments.set(payId, {
    id: payId,
    order_id: orderRes.razorpayOrderId,
    amount: 7000,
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
    auth: student
  });

  const cancelRes = await cancelOrder.run({
    data: { orderId: orderRes.orderId, reason: "Changed mind" },
    auth: student
  });
  assert.equal(cancelRes.status, ORDER_STATUS.CANCELLED);
  assert.equal(cancelRes.refundAmount, 70);
  assert.equal(cancelRes.refundPct, 100);
  assert.equal(stubbedRefunds.length, 1);
  assert.equal(stubbedRefunds[0].amount, 7000);

  const tokenAfter = (await db.collection("tokens").doc(verified.tokenId).get()).data();
  assert.equal(tokenAfter.status, TOKEN_STATUS.INVALIDATED);
  const activeCodeSnap = await db.collection("activeTokenCodes").doc(verified.tokenCode).get();
  assert.equal(activeCodeSnap.exists, false);
});

test("emulatorCompleteTestPayment is unreachable outside emulator", async () => {
  const prevEmu = process.env.FUNCTIONS_EMULATOR;
  const prevNodeEnv = process.env.NODE_ENV;
  delete process.env.FUNCTIONS_EMULATOR;
  process.env.NODE_ENV = "production";

  try {
    await assert.rejects(
      () =>
        emulatorCompleteTestPayment.run({
          data: { orderId: "ORD-FAKE" },
          auth: { uid: "u1", token: { role: ROLES.STUDENT, disabled: false } }
        }),
      (err) => err.code === "failed-precondition"
    );
  } finally {
    if (prevEmu !== undefined) process.env.FUNCTIONS_EMULATOR = prevEmu;
    process.env.NODE_ENV = prevNodeEnv;
  }
});
