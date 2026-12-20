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
  execFileSync("node", ["scripts/seed.js", "--force", "--sample"], { cwd: rootDir, stdio: "pipe" });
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

  const ownerHtml = await (await fetch(`${HOSTING_URL}/owner.html`)).text();
  assert.ok(ownerHtml.includes("js/owner.js"));
  const ownerJs = await (await fetch(`${HOSTING_URL}/js/owner.js`)).text();
  assert.ok(ownerJs.includes("issueRefund"));
  assert.ok(ownerJs.includes("createStaffAccount"));

  const ownerLogin = await authSignIn("owner@kuksi.app", "Owner@1234");

  const staffRes = await callCallable(
    "createStaffAccount",
    {
      email: "p4.staff@kuksi.app",
      password: "Staff@1234",
      name: "P4 Staff",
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

  // sample_item_001 = ₹20 -> 2*20 = ₹40, 3*20 = ₹60
  const o1 = await callCallable(
    "createPaymentOrder",
    { timeSlot: "1:00 PM", items: [{ id: "sample_item_001", qty: 2 }] },
    stuLogin.idToken
  );
  await callCallable("emulatorCompleteTestPayment", { orderId: o1.body.result.orderId }, stuLogin.idToken);

  const o2 = await callCallable(
    "createPaymentOrder",
    { timeSlot: "2:00 PM", items: [{ id: "sample_item_001", qty: 3 }] },
    stuLogin.idToken
  );
  await callCallable("emulatorCompleteTestPayment", { orderId: o2.body.result.orderId }, stuLogin.idToken);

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
  assert.equal(ownerRefund.body.result.refundAmount, 20);

  const paymentsSnap = await db.collection("payments").get();
  const payments = paymentsSnap.docs.map((d) => d.data());
  const gross = payments.reduce((s, p) => s + Number(p.amount || 0), 0);
  const refunded = payments.reduce((s, p) => s + Number(p.refundedAmount || 0), 0);
  assert.equal(gross, 100);
  assert.equal(refunded, 20);
  assert.equal(gross - refunded, 80);

  const disRes = await callCallable(
    "setUserDisabled",
    { uid: stuSignup.localId, disabled: true, reason: "E2E disable" },
    ownerLogin.idToken
  );
  assert.equal(disRes.status, 200);

  const blockedOrder = await callCallable(
    "createPaymentOrder",
    { timeSlot: "3:00 PM", items: [{ id: "sample_item_001", qty: 1 }] },
    stuLogin.idToken
  );
  assert.equal(blockedOrder.status, 403);
});
