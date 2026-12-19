const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { computeWebhookSignature } = require("../functions/src/razorpayClient");

const PROJECT_ID = "campus-bites-492e5";
const HOSTING_URL = "http://127.0.0.1:5050";
const AUTH_URL = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const FUNCTIONS_URL = `http://127.0.0.1:5001/${PROJECT_ID}/asia-south1`;

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

const db = getFirestore();

async function authSignUp(email, password) {
  const res = await fetch(`${AUTH_URL}/accounts:signUp?key=fake-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || "Auth signup failed");
  return json;
}

async function authSignIn(email, password) {
  const res = await fetch(`${AUTH_URL}/accounts:signInWithPassword?key=fake-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password, returnSecureToken: true })
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.error?.message || "Auth signin failed");
  return json;
}

async function callCallable(name, data, idToken = null) {
  const headers = { "Content-Type": "application/json" };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(`${FUNCTIONS_URL}/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ data })
  });
  const json = await res.json();
  return { status: res.status, ok: res.ok, body: json };
}

test("Phase 1 E2E: student checkout, emulator payment, webhook idempotency, cancel refund, and hosting assets", async () => {
  const rootDir = path.join(__dirname, "..");
  execFileSync("node", ["scripts/seed.js", "--force"], { cwd: rootDir, stdio: "pipe" });

  // 1. Verify Hosting serves Phase 1 student assets without legacy client token/order generators
  for (const asset of ["student.html", "faculty.html", "manifest.webmanifest", "sw.js", "js/payment.js", "js/orders.js", "js/student.js"]) {
    const res = await fetch(`${HOSTING_URL}/${asset}`);
    assert.equal(res.status, 200, `Expected 200 for ${asset}`);
    const text = await res.text();
    assert.equal(text.includes("markPickedUp"), false, `${asset} must not contain markPickedUp`);
    assert.equal(text.includes("generatePickupToken"), false, `${asset} must not contain generatePickupToken`);
    assert.equal(text.includes("generateOrderId"), false, `${asset} must not contain generateOrderId`);
  }

  // 2. Register student and refresh token for custom claims
  const signup = await authSignUp("p1.student@s.amity.edu", "Student@1234");
  const reg = await callCallable(
    "completeRegistration",
    { requestedPortal: "student", name: "Phase1 Student" },
    signup.idToken
  );
  assert.equal(reg.status, 200);
  const login = await authSignIn("p1.student@s.amity.edu", "Student@1234");

  // 3. Create payment order (server computes price from menuItems)
  const createRes = await callCallable(
    "createPaymentOrder",
    {
      vendorId: "vendor_1",
      timeSlot: "1:30 PM",
      items: [{ id: "item_001", qty: 2 }]
    },
    login.idToken
  );
  assert.equal(createRes.status, 200);
  const orderData = createRes.body.result;
  assert.equal(orderData.emulatorMode, true);
  assert.ok(orderData.orderId);

  // 4. Complete emulator test payment -> issues 1 token
  const payRes = await callCallable(
    "emulatorCompleteTestPayment",
    { orderId: orderData.orderId },
    login.idToken
  );
  assert.equal(payRes.status, 200);
  const confirmed = payRes.body.result;
  assert.equal(confirmed.status, "pending");
  assert.match(confirmed.tokenCode, /^\d{6}$/);

  // 5. Tampered webhook rejected (400); valid webhook is idempotent (200, alreadyConfirmed: true)
  const whBody = JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: {
          id: confirmed.transactionRef,
          order_id: orderData.razorpayOrderId,
          amount: orderData.amountPaise,
          currency: "INR",
          status: "captured"
        }
      }
    }
  });
  const badWh = await fetch(`${FUNCTIONS_URL}/razorpayWebhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-razorpay-signature": "bad_sig"
    },
    body: whBody
  });
  assert.equal(badWh.status, 400);

  const emuWhSecret = "emu_test_razorpay_webhook_secret_only";
  const goodWhSig = computeWebhookSignature(whBody, emuWhSecret);
  const goodWh = await fetch(`${FUNCTIONS_URL}/razorpayWebhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-razorpay-signature": goodWhSig
    },
    body: whBody
  });
  assert.equal(goodWh.status, 200);
  const whJson = await goodWh.json();
  assert.equal(whJson.alreadyConfirmed, true);
  assert.equal(whJson.tokenId, confirmed.tokenId);

  // 6. Cancel order per refund policy -> refunds 100% and invalidates token
  const cancelRes = await callCallable(
    "cancelOrder",
    { orderId: orderData.orderId, reason: "E2E cancel" },
    login.idToken
  );
  assert.equal(cancelRes.status, 200);
  assert.equal(cancelRes.body.result.status, "cancelled");
  assert.equal(cancelRes.body.result.refundPct, 100);

  const tokSnap = await db.collection("tokens").doc(confirmed.tokenId).get();
  assert.equal(tokSnap.data().status, "invalidated");
});
