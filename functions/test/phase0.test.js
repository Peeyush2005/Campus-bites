const test = require("node:test");
const assert = require("node:assert/strict");
const { initializeApp, getApps } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");

const PROJECT_ID = process.env.GCLOUD_PROJECT || "campus-bites-492e5";

if (!getApps().length) {
  initializeApp({ projectId: PROJECT_ID });
}

const { completeRegistration } = require("../src/auth");
const {
  createStaffAccount,
  updateStaffPermissions,
  setUserDisabled
} = require("../src/staff");
const { requireStaffOrOwner } = require("../src/audit");
const { ROLES } = require("../src/constants");

const db = getFirestore();
const auth = getAuth();

async function clearAuthAndFirestore() {
  // Clear Auth emulator users
  let nextPageToken;
  do {
    const list = await auth.listUsers(1000, nextPageToken);
    if (list.users.length > 0) {
      await auth.deleteUsers(list.users.map((u) => u.uid));
    }
    nextPageToken = list.pageToken;
  } while (nextPageToken);

  // Clear Firestore collections used in tests
  const collections = ["users", "vendors", "auditLogs", "notifications", "config"];
  for (const col of collections) {
    const snap = await db.collection(col).get();
    if (!snap.empty) {
      const batch = db.batch();
      snap.docs.forEach((d) => batch.delete(d.ref));
      await batch.commit();
    }
  }
}

test.beforeEach(async () => {
  await clearAuthAndFirestore();
  await db.collection("vendors").doc("vendor_1").set({
    vendorId: "vendor_1",
    name: "Fano's Bakery",
    isOpen: true
  });
  await db.collection("vendors").doc("vendor_2").set({
    vendorId: "vendor_2",
    name: "Kelvin Scale",
    isOpen: true
  });
});

test("completeRegistration enforces domain, ignores client role/coins, sets claims", async () => {
  // Unauthenticated rejected
  await assert.rejects(
    () => completeRegistration.run({ data: {}, auth: null }),
    (err) => err.code === "unauthenticated"
  );

  // Invalid domain rejected and Auth user cleaned up
  const badUser = await auth.createUser({
    email: "outsider@gmail.com",
    password: "Password@123"
  });
  await assert.rejects(
    () =>
      completeRegistration.run({
        data: { requestedPortal: "student", role: "owner", coins: 9999 },
        auth: { uid: badUser.uid, token: { email: "outsider@gmail.com" } }
      }),
    (err) => err.code === "permission-denied"
  );
  await assert.rejects(() => auth.getUser(badUser.uid));

  // Valid student email gets student role regardless of client payload
  const studentUser = await auth.createUser({
    email: "alice@s.amity.edu",
    password: "Password@123"
  });
  const res = await completeRegistration.run({
    data: {
      requestedPortal: "student",
      role: "owner",
      coins: 5000,
      name: "Alice",
      phone: "9876543210",
      dob: "2004-01-15"
    },
    auth: { uid: studentUser.uid, token: { email: "alice@s.amity.edu" } }
  });

  assert.equal(res.profile.role, ROLES.STUDENT);
  assert.equal(res.profile.coins, 0);
  assert.equal(res.profile.vendorId, null);
  assert.equal(res.profile.password, undefined);

  const updatedAuth = await auth.getUser(studentUser.uid);
  assert.equal(updatedAuth.customClaims.role, ROLES.STUDENT);
  assert.equal(updatedAuth.customClaims.disabled, false);

  // Valid faculty email gets faculty role
  const facultyUser = await auth.createUser({
    email: "prof@blr.amity.edu",
    password: "Password@123"
  });
  const facRes = await completeRegistration.run({
    data: { requestedPortal: "faculty", name: "Prof Bob" },
    auth: { uid: facultyUser.uid, token: { email: "prof@blr.amity.edu" } }
  });
  assert.equal(facRes.profile.role, ROLES.FACULTY);
});

test("owner-only staff provisioning, permission updates, disable, and vendor isolation", async () => {
  // Provision owner
  const ownerUser = await auth.createUser({
    email: "owner@kuksi.app",
    password: "Owner@1234"
  });
  await auth.setCustomUserClaims(ownerUser.uid, {
    role: ROLES.OWNER,
    vendorId: null,
    permissions: null,
    disabled: false
  });
  await db.collection("users").doc(ownerUser.uid).set({
    uid: ownerUser.uid,
    email: "owner@kuksi.app",
    name: "Owner",
    role: ROLES.OWNER,
    disabled: false
  });

  // Provision student to test privilege rejection
  const studentUser = await auth.createUser({
    email: "bob@s.amity.edu",
    password: "Password@123"
  });
  await completeRegistration.run({
    data: { requestedPortal: "student", name: "Bob" },
    auth: { uid: studentUser.uid, token: { email: "bob@s.amity.edu" } }
  });

  // Student cannot create staff
  await assert.rejects(
    () =>
      createStaffAccount.run({
        data: {
          email: "staff1@kuksi.app",
          password: "Staff@1234",
          name: "Staff One",
          vendorId: "vendor_1",
          permissions: { orders: true, menu: true, inventory: false }
        },
        auth: {
          uid: studentUser.uid,
          token: { email: "bob@s.amity.edu", role: ROLES.STUDENT, disabled: false }
        }
      }),
    (err) => err.code === "permission-denied"
  );

  // Owner creates staff
  const staffRes = await createStaffAccount.run({
    data: {
      email: "staff1@kuksi.app",
      password: "Staff@1234",
      name: "Staff One",
      vendorId: "vendor_1",
      permissions: { orders: true, menu: false, inventory: true }
    },
    auth: {
      uid: ownerUser.uid,
      token: { email: "owner@kuksi.app", role: ROLES.OWNER, disabled: false }
    }
  });

  assert.equal(staffRes.role, ROLES.STAFF);
  assert.equal(staffRes.vendorId, "vendor_1");
  assert.deepEqual(staffRes.permissions, { orders: true, menu: false, inventory: true });

  const staffAuth = await auth.getUser(staffRes.uid);
  assert.equal(staffAuth.customClaims.role, ROLES.STAFF);
  assert.equal(staffAuth.customClaims.vendorId, "vendor_1");

  // Staff vendor & permission checks
  await assert.rejects(
    () =>
      requireStaffOrOwner(
        {
          auth: {
            uid: staffRes.uid,
            token: {
              role: ROLES.STAFF,
              vendorId: "vendor_1",
              permissions: staffRes.permissions,
              disabled: false
            }
          }
        },
        "orders",
        "vendor_2"
      ),
    (err) => err.code === "permission-denied"
  );

  await assert.rejects(
    () =>
      requireStaffOrOwner(
        {
          auth: {
            uid: staffRes.uid,
            token: {
              role: ROLES.STAFF,
              vendorId: "vendor_1",
              permissions: staffRes.permissions,
              disabled: false
            }
          }
        },
        "menu",
        "vendor_1"
      ),
    (err) => err.code === "permission-denied"
  );

  // Owner updates staff permissions
  const updatedPerms = await updateStaffPermissions.run({
    data: {
      uid: staffRes.uid,
      permissions: { orders: true, menu: true, inventory: true }
    },
    auth: {
      uid: ownerUser.uid,
      token: { email: "owner@kuksi.app", role: ROLES.OWNER, disabled: false }
    }
  });
  assert.equal(updatedPerms.permissions.menu, true);

  // Owner disables student
  const disabledRes = await setUserDisabled.run({
    data: { uid: studentUser.uid, disabled: true, reason: "Policy violation" },
    auth: {
      uid: ownerUser.uid,
      token: { email: "owner@kuksi.app", role: ROLES.OWNER, disabled: false }
    }
  });
  assert.equal(disabledRes.disabled, true);

  const disabledAuth = await auth.getUser(studentUser.uid);
  assert.equal(disabledAuth.disabled, true);
  assert.equal(disabledAuth.customClaims.disabled, true);

  // Disabled user cannot completeRegistration or pass guards
  await assert.rejects(
    () =>
      completeRegistration.run({
        data: {},
        auth: {
          uid: studentUser.uid,
          token: { email: "bob@s.amity.edu", role: ROLES.STUDENT, disabled: true }
        }
      }),
    (err) => err.code === "permission-denied"
  );

  // Audit logs recorded
  const auditSnap = await db.collection("auditLogs").get();
  const actions = auditSnap.docs.map((d) => d.data().action);
  assert.ok(actions.includes("staff.created"));
  assert.ok(actions.includes("staff.permissions_updated"));
  assert.ok(actions.includes("user.disabled"));
});
