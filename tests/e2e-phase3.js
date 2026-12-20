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

test("Phase 3 E2E: inventory receive, consume, exhaust, traceable correction, and hosting UI", async () => {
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

  const adminHtml = await (await fetch(`${HOSTING_URL}/admin.html`)).text();
  assert.ok(adminHtml.includes('data-route="inventory"'));
  const adminJs = await (await fetch(`${HOSTING_URL}/js/admin.js`)).text();
  assert.ok(adminJs.includes("recordStockReceived"));
  assert.ok(adminJs.includes("recordStockCorrection"));

  const ownerLogin = await authSignIn("owner@kuksi.app", "Owner@1234");
  await callCallable(
    "createStaffAccount",
    {
      email: "p3.inv@kuksi.app",
      password: "Staff@1234",
      name: "P3 Inv Staff",
      permissions: { orders: false, menu: false, inventory: true }
    },
    ownerLogin.idToken
  );
  await callCallable(
    "createStaffAccount",
    {
      email: "p3.noinv@kuksi.app",
      password: "Staff@1234",
      name: "P3 NoInv Staff",
      permissions: { orders: true, menu: true, inventory: false }
    },
    ownerLogin.idToken
  );

  const invLogin = await authSignIn("p3.inv@kuksi.app", "Staff@1234");
  const noInvLogin = await authSignIn("p3.noinv@kuksi.app", "Staff@1234");

  const denied = await callCallable(
    "recordStockReceived",
    { name: "Potato", qty: 1, unit: "kg" },
    noInvLogin.idToken
  );
  assert.equal(denied.status, 403);

  const rec = await callCallable(
    "recordStockReceived",
    { name: "Potato", qty: 1, unit: "kg" },
    invLogin.idToken
  );
  assert.equal(rec.status, 200);
  const itemId = rec.body.result.itemId;
  assert.equal(rec.body.result.currentQty, 1000);

  const con1 = await callCallable(
    "recordStockConsumed",
    { itemId, qty: 250, unit: "g" },
    invLogin.idToken
  );
  assert.equal(con1.status, 200);
  assert.equal(con1.body.result.currentQty, 750);

  const con2 = await callCallable(
    "recordStockConsumed",
    { itemId, qty: 750, unit: "g" },
    invLogin.idToken
  );
  assert.equal(con2.status, 200);
  assert.equal(con2.body.result.currentQty, 0);

  const exh = await callCallable("markStockExhausted", { itemId }, invLogin.idToken);
  assert.equal(exh.status, 200);
  assert.equal(exh.body.result.status, "exhausted");

  const corr = await callCallable(
    "recordStockCorrection",
    {
      itemId,
      correctsEntryId: con2.body.result.entryId,
      deltaQty: 100,
      unit: "g",
      reason: "Recounted remaining stock"
    },
    invLogin.idToken
  );
  assert.equal(corr.status, 200);
  assert.equal(corr.body.result.currentQty, 100);
  assert.equal(corr.body.result.status, "active");

  const ledgerSnap = await db.collection("inventoryLedger").where("itemId", "==", itemId).get();
  assert.equal(ledgerSnap.size, 5);
});
