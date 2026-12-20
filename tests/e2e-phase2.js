const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = "campus-bites-492e5";
const HOSTING_URL = "http://127.0.0.1:5050";
const AUTH_URL = "http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1";
const FUNCTIONS_URL = `http://127.0.0.1:5001/${PROJECT_ID}/asia-south1`;

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

const db = getFirestore();
const auth = getAuth();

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

test("Phase 2 E2E: staff order pipeline, concurrent token verification, paper token, completion, and menu permissions", async () => {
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

  for (const asset of ["admin.html", "js/admin.js"]) {
    const res = await fetch(`${HOSTING_URL}/${asset}`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text.includes("markPickedUp"), false, `${asset} must not contain markPickedUp`);
  }

  const ownerLogin = await authSignIn("owner@kuksi.app", "Owner@1234");
  const createStaff1 = await callCallable(
    "createStaffAccount",
    {
      email: "p2.staff1@kuksi.app",
      password: "Staff@1234",
      name: "Kuksi Staff",
      permissions: { orders: true, menu: true, inventory: false }
    },
    ownerLogin.idToken
  );
  assert.equal(createStaff1.status, 200);

  // Legacy-bound staff cannot touch Kuksi orders
  const legacyRec = await auth.createUser({ email: "p2.legacy@kuksi.app", password: "Staff@1234" });
  await auth.setCustomUserClaims(legacyRec.uid, {
    role: "staff",
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  });
  await db.collection("users").doc(legacyRec.uid).set({
    uid: legacyRec.uid,
    email: "p2.legacy@kuksi.app",
    name: "Legacy Staff",
    role: "staff",
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  });

  const staff1Login = await authSignIn("p2.staff1@kuksi.app", "Staff@1234");
  const legacyLogin = await authSignIn("p2.legacy@kuksi.app", "Staff@1234");

  const stuSignup = await authSignUp("p2.student@s.amity.edu", "Student@1234");
  await callCallable(
    "completeRegistration",
    { requestedPortal: "student", name: "P2 Student" },
    stuSignup.idToken
  );
  const stuLogin = await authSignIn("p2.student@s.amity.edu", "Student@1234");

  const orderRes = await callCallable(
    "createPaymentOrder",
    { timeSlot: "2:00 PM", items: [{ id: "sample_item_001", qty: 1 }] },
    stuLogin.idToken
  );
  assert.equal(orderRes.status, 200);
  const orderId = orderRes.body.result.orderId;

  const payRes = await callCallable(
    "emulatorCompleteTestPayment",
    { orderId },
    stuLogin.idToken
  );
  assert.equal(payRes.status, 200);
  const { tokenCode, tokenId, qrPayload } = payRes.body.result;

  const legacyBlocked = await callCallable(
    "staffUpdateOrderStatus",
    { orderId, newStatus: "accepted" },
    legacyLogin.idToken
  );
  assert.equal(legacyBlocked.status, 403);

  for (const st of ["accepted", "preparing", "ready"]) {
    const step = await callCallable(
      "staffUpdateOrderStatus",
      { orderId, newStatus: st },
      staff1Login.idToken
    );
    assert.equal(step.status, 200);
    assert.equal(step.body.result.status, st);
  }

  const [v1, v2] = await Promise.all([
    callCallable("verifyCollectionToken", { code: tokenCode }, staff1Login.idToken),
    callCallable("verifyCollectionToken", { scannedPayload: qrPayload }, staff1Login.idToken)
  ]);
  const statuses = [v1.status, v2.status].sort();
  assert.deepEqual(statuses, [200, 400]);
  const okVerify = v1.status === 200 ? v1 : v2;
  assert.equal(okVerify.body.result.paperTokenNumber, 1);

  const compRes = await callCallable("completeOrder", { orderId }, staff1Login.idToken);
  assert.equal(compRes.status, 200);
  assert.equal(compRes.body.result.status, "completed");

  const tokSnap = await db.collection("tokens").doc(tokenId).get();
  assert.equal(tokSnap.data().status, "used");

  const reuseRes = await callCallable(
    "verifyCollectionToken",
    { code: tokenCode },
    staff1Login.idToken
  );
  assert.equal(reuseRes.status, 400);

  const itemSnap = await db.collection("menuItems").doc("sample_item_001").get();
  const expectedUpdatedAt = itemSnap.data().updatedAt;

  const staffPriceEdit = await callCallable(
    "staffUpsertMenuItem",
    {
      itemId: "sample_item_001",
      name: "SAMPLE – Veg Puff",
      category: "SAMPLE – Snacks",
      price: 99,
      available: true,
      expectedUpdatedAt
    },
    staff1Login.idToken
  );
  assert.equal(staffPriceEdit.status, 403);

  const ownerPriceEdit = await callCallable(
    "staffUpsertMenuItem",
    {
      itemId: "sample_item_001",
      name: "SAMPLE – Veg Puff",
      category: "SAMPLE – Snacks",
      price: 25,
      available: true,
      expectedUpdatedAt
    },
    ownerLogin.idToken
  );
  assert.equal(ownerPriceEdit.status, 200);
  assert.equal(ownerPriceEdit.body.result.price, 25);
});
