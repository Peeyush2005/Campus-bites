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

test("Phase 2 E2E: staff order pipeline, concurrent token verification, paper token, completion, and menu permissions", async () => {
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

  // 1. Verify Hosting serves updated admin.html & js/admin.js without markPickedUp
  for (const asset of ["admin.html", "js/admin.js"]) {
    const res = await fetch(`${HOSTING_URL}/${asset}`);
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.equal(text.includes("markPickedUp"), false, `${asset} must not contain markPickedUp`);
  }

  // 2. Owner creates staff for vendor_1 and vendor_2
  const ownerLogin = await authSignIn("owner@kuksi.app", "Owner@1234");
  const createStaff1 = await callCallable(
    "createStaffAccount",
    {
      email: "p2.staff1@kuksi.app",
      password: "Staff@1234",
      name: "Staff V1",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: true, inventory: false }
    },
    ownerLogin.idToken
  );
  assert.equal(createStaff1.status, 200);

  const createStaff2 = await callCallable(
    "createStaffAccount",
    {
      email: "p2.staff2@kuksi.app",
      password: "Staff@1234",
      name: "Staff V2",
      vendorId: "vendor_2",
      permissions: { orders: true, menu: false, inventory: false }
    },
    ownerLogin.idToken
  );
  assert.equal(createStaff2.status, 200);

  const staff1Login = await authSignIn("p2.staff1@kuksi.app", "Staff@1234");
  const staff2Login = await authSignIn("p2.staff2@kuksi.app", "Staff@1234");

  // 3. Student places & pays for order at vendor_1
  const stuSignup = await authSignUp("p2.student@s.amity.edu", "Student@1234");
  await callCallable(
    "completeRegistration",
    { requestedPortal: "student", name: "P2 Student" },
    stuSignup.idToken
  );
  const stuLogin = await authSignIn("p2.student@s.amity.edu", "Student@1234");

  const orderRes = await callCallable(
    "createPaymentOrder",
    { vendorId: "vendor_1", timeSlot: "2:00 PM", items: [{ id: "item_001", qty: 1 }] },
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

  // 4. Staff V2 cannot touch vendor_1 order
  const crossVendor = await callCallable(
    "staffUpdateOrderStatus",
    { orderId, newStatus: "accepted" },
    staff2Login.idToken
  );
  assert.equal(crossVendor.status, 403);

  // 5. Staff V1 advances order pending -> accepted -> preparing -> ready
  for (const st of ["accepted", "preparing", "ready"]) {
    const step = await callCallable(
      "staffUpdateOrderStatus",
      { orderId, newStatus: st },
      staff1Login.idToken
    );
    assert.equal(step.status, 200);
    assert.equal(step.body.result.status, st);
  }

  // 6. Concurrent token verification -> exactly 1 succeeds and issues Paper Token #1
  const [v1, v2] = await Promise.all([
    callCallable("verifyCollectionToken", { code: tokenCode, vendorId: "vendor_1" }, staff1Login.idToken),
    callCallable("verifyCollectionToken", { scannedPayload: qrPayload, vendorId: "vendor_1" }, staff1Login.idToken)
  ]);
  const statuses = [v1.status, v2.status].sort();
  assert.deepEqual(statuses, [200, 400]);
  const okVerify = v1.status === 200 ? v1 : v2;
  assert.equal(okVerify.body.result.paperTokenNumber, 1);

  // 7. Staff V1 completes order -> token becomes used and cannot be verified again
  const compRes = await callCallable("completeOrder", { orderId }, staff1Login.idToken);
  assert.equal(compRes.status, 200);
  assert.equal(compRes.body.result.status, "completed");

  const tokSnap = await db.collection("tokens").doc(tokenId).get();
  assert.equal(tokSnap.data().status, "used");

  const reuseRes = await callCallable(
    "verifyCollectionToken",
    { code: tokenCode, vendorId: "vendor_1" },
    staff1Login.idToken
  );
  assert.equal(reuseRes.status, 400);

  // 8. Staff V1 cannot edit price; Owner can
  const staffPriceEdit = await callCallable(
    "staffUpsertMenuItem",
    { itemId: "item_001", name: "Veg Puff", category: "Puffs", price: 99, available: true },
    staff1Login.idToken
  );
  assert.equal(staffPriceEdit.status, 403);

  const ownerPriceEdit = await callCallable(
    "staffUpsertMenuItem",
    { itemId: "item_001", name: "Veg Puff", category: "Puffs", price: 25, available: true },
    ownerLogin.idToken
  );
  assert.equal(ownerPriceEdit.status, 200);
  assert.equal(ownerPriceEdit.body.result.price, 25);
});
