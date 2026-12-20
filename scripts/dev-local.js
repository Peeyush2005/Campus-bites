#!/usr/bin/env node
// ============================================================
//  Kuksi — scripts/dev-local.js
//  Starts the Firebase Emulator Suite, waits for readiness,
//  seeds Kuksi + emulator-only SAMPLE menu items, and provisions
//  emulator-only Owner, Staff, and Student accounts.
// ============================================================

const { spawn, execFileSync } = require("node:child_process");
const path = require("node:path");
const { RESTAURANT_ID } = require("../functions/src/constants");

const PROJECT_ID = "campus-bites-492e5";
const ROOT_DIR = path.join(__dirname, "..");
const HOSTING_URL = "http://127.0.0.1:5050";
const AUTH_HOST = "127.0.0.1:9099";
const FIRESTORE_HOST = "127.0.0.1:8080";
const FUNCTIONS_URL = `http://127.0.0.1:5001/${PROJECT_ID}/asia-south1`;

const DEV_OWNER = {
  email: process.env.DEV_OWNER_EMAIL || "owner@kuksi.app",
  password: process.env.DEV_OWNER_PASSWORD || "Owner@1234",
  name: "Kuksi Owner"
};
const DEV_STAFF = {
  email: process.env.DEV_STAFF_EMAIL || "staff@kuksi.app",
  password: process.env.DEV_STAFF_PASSWORD || "Staff@1234",
  name: "Kuksi Counter Staff",
  vendorId: RESTAURANT_ID
};
const DEV_STUDENT = {
  email: process.env.DEV_STUDENT_EMAIL || "student@s.amity.edu",
  password: process.env.DEV_STUDENT_PASSWORD || "Student@1234",
  name: "Demo Student"
};

async function waitForUrl(url, { method = "GET", body = undefined, reject404 = false, timeoutMs = 60000 } = {}) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body
      });
      if (res.status < 500 && (!reject404 || res.status !== 404)) return;
    } catch (_) {}
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function authRequest(endpoint, body) {
  const res = await fetch(`http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1/${endpoint}?key=fake-key`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...body, returnSecureToken: true })
  });
  const json = await res.json();
  return { ok: res.ok, status: res.status, json };
}

async function callCallable(name, data, idToken) {
  const res = await fetch(`${FUNCTIONS_URL}/${name}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`
    },
    body: JSON.stringify({ data })
  });
  const json = await res.json();
  return { ok: res.ok, status: res.status, json };
}

async function bootstrapEmulatorData() {
  const emuEnv = {
    ...process.env,
    GCLOUD_PROJECT: PROJECT_ID,
    FIREBASE_PROJECT: PROJECT_ID,
    FIRESTORE_EMULATOR_HOST: FIRESTORE_HOST,
    FIREBASE_AUTH_EMULATOR_HOST: AUTH_HOST
  };

  console.log("\n[dev-local] Waiting for Firebase Emulators...");
  await Promise.all([
    waitForUrl(`${HOSTING_URL}/index.html`, { reject404: true }),
    waitForUrl(`http://${FIRESTORE_HOST}/`),
    waitForUrl(`http://${AUTH_HOST}/`),
    waitForUrl(`${FUNCTIONS_URL}/completeRegistration`, {
      method: "POST",
      body: JSON.stringify({ data: {} }),
      reject404: true
    })
  ]);

  console.log("[dev-local] Seeding Kuksi restaurant, config, and emulator SAMPLE menu...");
  execFileSync("node", ["scripts/seed.js", "--sample"], { cwd: ROOT_DIR, env: emuEnv, stdio: "inherit" });

  console.log("[dev-local] Provisioning emulator owner account...");
  execFileSync(
    "node",
    [
      "scripts/create-owner.js",
      "--email",
      DEV_OWNER.email,
      "--password",
      DEV_OWNER.password,
      "--name",
      DEV_OWNER.name
    ],
    { cwd: ROOT_DIR, env: emuEnv, stdio: "inherit" }
  );

  const ownerSignIn = await authRequest("accounts:signInWithPassword", {
    email: DEV_OWNER.email,
    password: DEV_OWNER.password
  });
  if (ownerSignIn.ok) {
    const staffRes = await callCallable(
      "createStaffAccount",
      {
        email: DEV_STAFF.email,
        password: DEV_STAFF.password,
        name: DEV_STAFF.name,
        vendorId: DEV_STAFF.vendorId,
        permissions: { orders: true, menu: true, inventory: true }
      },
      ownerSignIn.json.idToken
    );
    if (staffRes.ok) {
      console.log(`[dev-local] Created staff account: ${DEV_STAFF.email}`);
    } else if (staffRes.json?.error?.status === "ALREADY_EXISTS") {
      console.log(`[dev-local] Staff account already exists: ${DEV_STAFF.email}`);
    }
  }

  let stuSignUp = await authRequest("accounts:signUp", {
    email: DEV_STUDENT.email,
    password: DEV_STUDENT.password
  });
  if (!stuSignUp.ok && stuSignUp.json?.error?.message === "EMAIL_EXISTS") {
    stuSignUp = await authRequest("accounts:signInWithPassword", {
      email: DEV_STUDENT.email,
      password: DEV_STUDENT.password
    });
  }
  if (stuSignUp.ok) {
    await callCallable(
      "completeRegistration",
      { requestedPortal: "student", name: DEV_STUDENT.name, phone: "9876543210" },
      stuSignUp.json.idToken
    );
    console.log(`[dev-local] Student account ready: ${DEV_STUDENT.email}`);
  }

  console.log("\n============================================================");
  console.log("  Kuksi Local Emulator Suite Ready");
  console.log("============================================================");
  console.log(`  App Home:       ${HOSTING_URL}/index.html`);
  console.log(`  Student Login:  ${HOSTING_URL}/student-login.html`);
  console.log(`  Faculty Login:  ${HOSTING_URL}/faculty-login.html`);
  console.log(`  Staff/Owner:    ${HOSTING_URL}/admin-login.html`);
  console.log(`  Emulator UI:    http://127.0.0.1:4000`);
  console.log("------------------------------------------------------------");
  console.log(`  Owner Login:    ${DEV_OWNER.email} / ${DEV_OWNER.password}`);
  console.log(`  Staff Login:    ${DEV_STAFF.email} / ${DEV_STAFF.password} (${DEV_STAFF.vendorId})`);
  console.log(`  Student Login:  ${DEV_STUDENT.email} / ${DEV_STUDENT.password}`);
  console.log("============================================================\n");
}

const emuProc = spawn(
  "npx",
  ["firebase", "emulators:start", "--only", "auth,firestore,functions,hosting,storage", "--project", PROJECT_ID],
  { cwd: ROOT_DIR, stdio: "inherit" }
);

function shutdown() {
  if (!emuProc.killed) {
    emuProc.kill("SIGINT");
  }
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

emuProc.on("exit", (code) => {
  process.exit(code ?? 0);
});

bootstrapEmulatorData().catch((err) => {
  console.error("[dev-local] Bootstrap failed:", err.message);
  shutdown();
  process.exit(1);
});
