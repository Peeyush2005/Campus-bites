const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { listFiles } = require("firebase-tools/lib/listFiles");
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

test("Phase 0 E2E: seed, create-owner, migrate, hosting isolation, and live callable auth/staff flows", async () => {
  const rootDir = path.join(__dirname, "..");

  // 1. Run seed.js and create-owner.js against live emulators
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

  const vendorsSnap = await db.collection("vendors").get();
  assert.equal(vendorsSnap.size, 4);
  const menuSnap = await db.collection("menuItems").get();
  assert.ok(menuSnap.size > 100);
  const appCfg = await db.collection("config").doc("app").get();
  assert.equal(appCfg.exists, true);

  // 2. Seed legacy dirty records and verify migrate-phase0.js cleans them
  const legacyAuth = await auth.createUser({
    uid: "legacy_admin_1",
    email: "legacy@campusbites.in",
    password: "OldPassword@1"
  });
  await db.collection("users").doc(legacyAuth.uid).set({
    uid: legacyAuth.uid,
    email: "legacy@campusbites.in",
    name: "Legacy Admin",
    role: "admin",
    vendorId: "vendor_1",
    password: "plaintext_password_leak"
  });
  await db.collection("orders").doc("legacy_ord_1").set({
    orderId: "legacy_ord_1",
    userId: "someone",
    vendorId: "vendor_1",
    status: "pickedUp",
    statusHistory: [{ status: "pickedUp", time: new Date().toISOString(), by: "student" }]
  });

  execFileSync("node", ["scripts/migrate-phase0.js"], { cwd: rootDir, stdio: "pipe" });

  const migratedUser = (await db.collection("users").doc(legacyAuth.uid).get()).data();
  assert.equal(migratedUser.password, undefined);
  assert.equal(migratedUser.role, "staff");
  assert.equal(migratedUser.disabled, true);
  const migratedAuth = await auth.getUser(legacyAuth.uid);
  assert.equal(migratedAuth.disabled, true);

  const migratedOrder = (await db.collection("orders").doc("legacy_ord_1").get()).data();
  assert.equal(migratedOrder.status, "completed");
  assert.equal(migratedOrder.statusHistory[0].status, "completed");

  // 3. Verify Hosting deploy ignore list excludes internal files & Hosting serves updated HTML pages
  const firebaseConfigJson = JSON.parse(
    fs.readFileSync(path.join(rootDir, "firebase.json"), "utf8")
  );
  const deployFiles = listFiles(rootDir, firebaseConfigJson.hosting.ignore);
  assert.ok(deployFiles.includes("index.html"), "index.html must be in hosting deploy bundle");
  assert.ok(deployFiles.includes("js/constants.js"), "js/constants.js must be in hosting deploy bundle");
  for (const forbidden of [
    "docs/DECISIONS.md",
    "functions/src/index.js",
    "scripts/seed.js",
    "tests/rules.test.js",
    "README.md",
    "Kuksi_Requirements_Handover.docx",
    "firestore.rules",
    "firestore.indexes.json",
    "package.json",
    "temp_docx.txt"
  ]) {
    assert.equal(
      deployFiles.includes(forbidden),
      false,
      `${forbidden} must be excluded by hosting.ignore`
    );
  }

  const pages = [
    "index.html",
    "student-login.html",
    "faculty-login.html",
    "admin-login.html",
    "student.html",
    "faculty.html",
    "admin.html"
  ];
  for (const page of pages) {
    const res = await fetch(`${HOSTING_URL}/${page}`);
    assert.equal(res.status, 200, `Expected 200 for ${page}`);
    const html = await res.text();
    assert.ok(html.includes("js/constants.js"), `${page} missing js/constants.js`);
    assert.ok(html.includes("firebase-functions.js"), `${page} missing firebase-functions.js`);
  }

  // Deleted temp_docx.txt must not exist and must rewrite to index.html
  const tempDocxRes = await fetch(`${HOSTING_URL}/temp_docx.txt`);
  const tempDocxText = await tempDocxRes.text();
  assert.ok(tempDocxText.includes("<title>CampusBites"), "temp_docx.txt should rewrite to index.html");

  // 4. Live Functions Emulator: student registration happy path & failure path
  const studentSignup = await authSignUp("e2e.student@s.amity.edu", "Student@1234");
  const regOk = await callCallable(
    "completeRegistration",
    { requestedPortal: "student", role: "owner", name: "E2E Student" },
    studentSignup.idToken
  );
  assert.equal(regOk.status, 200);
  assert.equal(regOk.body.result.profile.role, "student");

  const outsiderSignup = await authSignUp("outsider@gmail.com", "Outsider@1234");
  const regFail = await callCallable(
    "completeRegistration",
    { requestedPortal: "student", name: "Outsider" },
    outsiderSignup.idToken
  );
  assert.equal(regFail.status, 403);

  // 5. Live Functions Emulator: owner creates staff; student rejected
  const studentFresh = await authSignIn("e2e.student@s.amity.edu", "Student@1234");
  const studentCreateStaff = await callCallable(
    "createStaffAccount",
    {
      email: "hackstaff@kuksi.app",
      password: "Staff@1234",
      name: "Hack",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: true, inventory: true }
    },
    studentFresh.idToken
  );
  assert.equal(studentCreateStaff.status, 403);

  const ownerLogin = await authSignIn("owner@kuksi.app", "Owner@1234");
  const ownerCreateStaff = await callCallable(
    "createStaffAccount",
    {
      email: "staff.e2e@kuksi.app",
      password: "Staff@1234",
      name: "E2E Staff",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: true, inventory: false }
    },
    ownerLogin.idToken
  );
  assert.equal(ownerCreateStaff.status, 200);
  assert.equal(ownerCreateStaff.body.result.role, "staff");
  assert.equal(ownerCreateStaff.body.result.vendorId, "vendor_1");

  // Staff can sign in via Auth emulator
  const staffLogin = await authSignIn("staff.e2e@kuksi.app", "Staff@1234");
  assert.ok(staffLogin.idToken);

  // Owner disables student
  const disableRes = await callCallable(
    "setUserDisabled",
    { uid: studentSignup.localId, disabled: true, reason: "E2E test" },
    ownerLogin.idToken
  );
  assert.equal(disableRes.status, 200);
  assert.equal(disableRes.body.result.disabled, true);
});
