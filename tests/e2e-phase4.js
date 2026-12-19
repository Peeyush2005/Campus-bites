const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");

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

test("Phase 4 E2E: owner dashboard hosting, staff/student management, manual refund, and payment reconciliation", async () => {
  const rootDir = path.join(__dirname, "..");
  execFileSync("node", ["scripts/seed.js", "--force"], { cwd: rootDir, stdio: "pipe" });
  execFileSync(
    "node",
    [
      "scripts/create-owner.js",
      "--email",
      "owner@kuksi.app",
      "--password",
      "Owner@1234",
      "--name",
      "Kuksi Owner"
    ],
    { cwd: rootDir, stdio: "pipe" }
  );

  // 1. Hosting serves owner.html and js/owner.js
  const ownerHtml = await (await fetch(`${HOSTING_URL}/owner.html`)).text();
  assert.ok(ownerHtml.includes("js/owner.js"));
  const ownerJs = await (await fetch(`${HOSTING_URL}/js/owner.js`)).text();
  assert.ok(ownerJs.includes("issueRefund"));
  assert.ok(ownerJs.includes("createStaffAccount"));

  const ownerLogin = await authSignIn("owner@kuksi.app", "Owner@1234");

  // 2. Owner creates staff, updates permissions, and student registers
  const staffRes = await callCallable(
    "createStaffAccount",
    {
      email: "p4.staff@kuksi.app",
      password: "Staff@1234",
      name: "P4 Staff",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: false, inventory: true }
    },
    ownerLogin.idToken
  );
  assert.equal(staffRes.status, 200);
  const staffLogin = await authSignIn("p4.staff@kuksi.app", "Staff@1234");

  const stuSignup = await authSignUp("p4.student@s.amity.edu", "Student@1234");
  await callCallable(
    "completeRegistration",
    { requestedPortal: "student", name: "P4 Student" },
    stuSignup.idToken
  );
  const stuLogin = await authSignIn("p4.student@s.amity.edu", "Student@1234");

  // 3. Student places & pays for 2 orders
  const o1 = await callCallable(
    "createPaymentOrder",
    { vendorId: "vendor_1", timeSlot: "1:00 PM", items: [{ id: "item_001", qty: 2 }] },
    stuLogin.idToken
  );
  await callCallable("emulatorCompleteTestPayment", { orderId: o1.body.result.orderId }, stuLogin.idToken);

  const o2 = await callCallable(
    "createPaymentOrder",
    { vendorId: "vendor_1", timeSlot: "2:00 PM", items: [{ id: "item_001", qty: 3 }] },
    stuLogin.idToken
  );
  await callCallable("emulatorCompleteTestPayment", { orderId: o2.body.result.orderId }, stuLogin.idToken);

  // 4. Staff cannot call issueRefund (403); Owner issues 50% refund on o1
  const staffRefund = await callCallable(
    "issueRefund",
    { orderId: o1.body.result.orderId, overridePct: 50, reason: "Staff forbidden" },
    staffLogin.idToken
  );
  assert.equal(staffRefund.status, 403);

  const ownerRefund = await callCallable(
    "issueRefund",
    { orderId: o1.body.result.orderId, overridePct: 50, reason: "Owner partial refund" },
    ownerLogin.idToken
  );
  assert.equal(ownerRefund.status, 200);
  assert.equal(ownerRefund.body.result.status, "refunded");
  assert.equal(ownerRefund.body.result.refundAmount, 450);

  // 5. Verify payments collection totals reconcile cleanly (item_001 = ₹450: 900 + 1350 = 2250 gross, 450 refunded, 1800 net)
  const paymentsSnap = await db.collection("payments").get();
  const payments = paymentsSnap.docs.map((d) => d.data());
  const gross = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const refunded = payments.reduce((s, p) => s + Number(p.refundedAmount || 0), 0);
  assert.equal(gross, 2250);
  assert.equal(refunded, 450);
  assert.equal(gross - refunded, 1800);

  // 6. Owner disables student -> student cannot place new order
  const disRes = await callCallable(
    "setUserDisabled",
    { uid: stuSignup.localId, disabled: true, reason: "E2E disable" },
    ownerLogin.idToken
  );
  assert.equal(disRes.status, 200);

  const blockedOrder = await callCallable(
    "createPaymentOrder",
    { vendorId: "vendor_1", timeSlot: "3:00 PM", items: [{ id: "item_001", qty: 1 }] },
    stuLogin.idToken
  );
  assert.equal(blockedOrder.status, 403);
});
