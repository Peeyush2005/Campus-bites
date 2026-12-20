const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds
} = require("@firebase/rules-unit-testing");

const PROJECT_ID = "campus-bites-492e5";
let testEnv;

function parseHostPort(envVal, defaultHost, defaultPort) {
  if (!envVal) return { host: defaultHost, port: defaultPort };
  const [host, portStr] = envVal.split(":");
  return { host, port: Number(portStr) || defaultPort };
}

test.before(async () => {
  const { host, port } = parseHostPort(process.env.FIRESTORE_EMULATOR_HOST, "127.0.0.1", 8080);
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host,
      port,
      rules: fs.readFileSync(path.join(__dirname, "..", "firestore.rules"), "utf8")
    }
  });
});

test.after(async () => {
  if (testEnv) await testEnv.cleanup();
});

test.beforeEach(async () => {
  await testEnv.clearFirestore();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await db.collection("users").doc("student_1").set({
      uid: "student_1",
      name: "Student One",
      email: "s1@s.amity.edu",
      role: "student",
      coins: 10,
      disabled: false
    });
    await db.collection("users").doc("student_2").set({
      uid: "student_2",
      name: "Student Two",
      email: "s2@s.amity.edu",
      role: "student",
      coins: 20,
      disabled: false
    });
    await db.collection("users").doc("staff_kuksi").set({
      uid: "staff_kuksi",
      name: "Kuksi Staff",
      email: "staff1@kuksi.app",
      role: "staff",
      vendorId: "kuksi",
      permissions: { orders: true, menu: true, inventory: true },
      disabled: false
    });
    await db.collection("vendors").doc("kuksi").set({
      vendorId: "kuksi",
      name: "Kuksi",
      isOpen: true,
      categories: [{ id: "cat_1", name: "Snacks" }]
    });
    await db.collection("menuItems").doc("item_001").set({
      id: "item_001",
      vendorId: "kuksi",
      name: "Veg Puff",
      category: "Snacks",
      price: 20,
      available: true,
      archived: false,
      sortOrder: 0
    });
    await db.collection("menuItems").doc("item_archived").set({
      id: "item_archived",
      vendorId: "kuksi",
      name: "Old Item",
      category: "Snacks",
      price: 30,
      available: false,
      archived: true,
      sortOrder: 1
    });
    await db.collection("orders").doc("ord_1").set({
      orderId: "ord_1",
      userId: "student_1",
      vendorId: "kuksi",
      status: "completed",
      totalAmount: 20
    });
    await db.collection("orders").doc("ord_2").set({
      orderId: "ord_2",
      userId: "student_2",
      vendorId: "kuksi",
      status: "pending",
      totalAmount: 50
    });
    await db.collection("payments").doc("pay_1").set({
      paymentId: "pay_1",
      orderId: "ord_1",
      userId: "student_1",
      vendorId: "kuksi",
      amount: 20
    });
    await db.collection("tokens").doc("tok_1").set({
      tokenId: "tok_1",
      orderId: "ord_1",
      userId: "student_1",
      vendorId: "kuksi",
      code: "123456",
      status: "active"
    });
    await db.collection("inventoryItems").doc("inv_1").set({
      itemId: "inv_1",
      vendorId: "kuksi",
      name: "Potato",
      baseUnit: "g",
      currentQty: 1000,
      status: "active"
    });
    await db.collection("inventoryLedger").doc("led_1").set({
      entryId: "led_1",
      itemId: "inv_1",
      vendorId: "kuksi",
      type: "received",
      qtyBase: 1000
    });
    await db.collection("auditLogs").doc("aud_1").set({
      actorUid: "owner_1",
      actorRole: "owner",
      vendorId: "kuksi",
      action: "staff.created",
      entity: "users",
      entityId: "staff_kuksi"
    });
    await db.collection("notifications").doc("notif_1").set({
      userId: "student_1",
      message: "Order ready",
      read: false
    });
    await db.collection("config").doc("features").set({
      coinPayments: false
    });
  });
});

test("unauthenticated reads and writes are denied across all collections", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const targets = [
    ["users", "student_1"],
    ["vendors", "kuksi"],
    ["menuItems", "item_001"],
    ["orders", "ord_1"],
    ["payments", "pay_1"],
    ["tokens", "tok_1"],
    ["inventoryItems", "inv_1"],
    ["inventoryLedger", "led_1"],
    ["auditLogs", "aud_1"],
    ["notifications", "notif_1"],
    ["config", "features"]
  ];

  for (const [col, id] of targets) {
    await assertFails(unauthDb.collection(col).doc(id).get());
    await assertFails(unauthDb.collection(col).doc("new_doc").set({ test: true }));
  }
});

test("student isolation: cannot read others' users/orders/payments/tokens or escalate role/coins", async () => {
  const s1Db = testEnv.authenticatedContext("student_1", {
    role: "student",
    disabled: false
  }).firestore();

  // Allowed own reads
  await assertSucceeds(s1Db.collection("users").doc("student_1").get());
  await assertSucceeds(s1Db.collection("orders").doc("ord_1").get());
  await assertSucceeds(s1Db.collection("payments").doc("pay_1").get());
  await assertSucceeds(s1Db.collection("tokens").doc("tok_1").get());
  await assertSucceeds(s1Db.collection("vendors").doc("kuksi").get());
  await assertSucceeds(s1Db.collection("menuItems").doc("item_001").get());

  // Denied cross-user reads
  await assertFails(s1Db.collection("users").doc("student_2").get());
  await assertFails(s1Db.collection("orders").doc("ord_2").get());
  await assertFails(s1Db.collection("auditLogs").doc("aud_1").get());
  await assertFails(s1Db.collection("inventoryItems").doc("inv_1").get());
  await assertFails(s1Db.collection("inventoryLedger").doc("led_1").get());

  // Allowed safe profile update
  await assertSucceeds(s1Db.collection("users").doc("student_1").update({ name: "Updated Name" }));

  // Denied privilege/coin/disabled escalation
  await assertFails(s1Db.collection("users").doc("student_1").update({ role: "owner" }));
  await assertFails(s1Db.collection("users").doc("student_1").update({ coins: 9999 }));
  await assertFails(s1Db.collection("users").doc("student_1").update({ vendorId: "kuksi" }));
  await assertFails(s1Db.collection("users").doc("student_1").update({ disabled: false, permissions: { orders: true } }));
  await assertFails(s1Db.collection("users").doc("new_user").set({ role: "owner" }));
});

test("client writes to orders, payments, tokens, inventory*, auditLogs, menuItems (incl. archived), vendors are denied for all roles", async () => {
  const contexts = [
    testEnv.authenticatedContext("student_1", { role: "student", disabled: false }),
    testEnv.authenticatedContext("staff_kuksi", {
      role: "staff",
      vendorId: "kuksi",
      permissions: { orders: true, menu: true, inventory: true },
      disabled: false
    }),
    testEnv.authenticatedContext("owner_1", { role: "owner", disabled: false })
  ];

  for (const ctx of contexts) {
    const db = ctx.firestore();
    await assertFails(db.collection("orders").doc("ord_new").set({ userId: "student_1", vendorId: "kuksi" }));
    await assertFails(db.collection("orders").doc("ord_1").update({ status: "refunded" }));
    await assertFails(db.collection("payments").doc("pay_new").set({ amount: 100 }));
    await assertFails(db.collection("tokens").doc("tok_new").set({ code: "999999" }));
    await assertFails(db.collection("tokens").doc("tok_1").update({ status: "used" }));
    await assertFails(db.collection("inventoryItems").doc("inv_new").set({ name: "Sugar" }));
    await assertFails(db.collection("inventoryItems").doc("inv_1").update({ currentQty: 0 }));
    await assertFails(db.collection("inventoryLedger").doc("led_new").set({ qtyBase: 500 }));
    await assertFails(db.collection("inventoryLedger").doc("led_1").update({ qtyBase: 0 }));
    await assertFails(db.collection("inventoryLedger").doc("led_1").delete());
    await assertFails(db.collection("auditLogs").doc("aud_new").set({ action: "fake" }));
    await assertFails(db.collection("auditLogs").doc("aud_1").delete());
    await assertFails(db.collection("menuItems").doc("item_new").set({ vendorId: "kuksi", name: "Fake", archived: false }));
    await assertFails(db.collection("menuItems").doc("item_001").update({ price: 1 }));
    await assertFails(db.collection("menuItems").doc("item_archived").update({ archived: false }));
    await assertFails(db.collection("vendors").doc("kuksi").update({ isOpen: false }));
  }
});

test("staff kuksi pinning and inventory permission enforcement", async () => {
  const staffWithInv = testEnv.authenticatedContext("staff_kuksi", {
    role: "staff",
    vendorId: "kuksi",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  }).firestore();

  const staffNoInv = testEnv.authenticatedContext("staff_kuksi_noinv", {
    role: "staff",
    vendorId: "kuksi",
    permissions: { orders: true, menu: false, inventory: false },
    disabled: false
  }).firestore();

  const legacyStaff = testEnv.authenticatedContext("staff_legacy", {
    role: "staff",
    vendorId: "legacy_outlet",
    permissions: { orders: true, menu: true, inventory: true },
    disabled: false
  }).firestore();

  // Kuksi staff allowed
  await assertSucceeds(staffWithInv.collection("orders").doc("ord_1").get());
  await assertSucceeds(staffWithInv.collection("inventoryItems").doc("inv_1").get());
  await assertSucceeds(staffWithInv.collection("inventoryLedger").doc("led_1").get());

  // Legacy-bound staff denied access to Kuksi records
  await assertFails(legacyStaff.collection("orders").doc("ord_1").get());
  await assertFails(legacyStaff.collection("inventoryItems").doc("inv_1").get());
  await assertFails(legacyStaff.collection("inventoryLedger").doc("led_1").get());

  // Missing inventory permission denied
  await assertFails(staffNoInv.collection("inventoryItems").doc("inv_1").get());
  await assertFails(staffNoInv.collection("inventoryLedger").doc("led_1").get());
});

test("owner can read auditLogs, users, orders, and inventory; disabled users denied", async () => {
  const ownerDb = testEnv.authenticatedContext("owner_1", {
    role: "owner",
    disabled: false
  }).firestore();

  await assertSucceeds(ownerDb.collection("auditLogs").doc("aud_1").get());
  await assertSucceeds(ownerDb.collection("users").doc("student_1").get());
  await assertSucceeds(ownerDb.collection("orders").doc("ord_2").get());
  await assertSucceeds(ownerDb.collection("inventoryItems").doc("inv_1").get());

  const disabledDb = testEnv.authenticatedContext("student_1", {
    role: "student",
    disabled: true
  }).firestore();

  await assertFails(disabledDb.collection("users").doc("student_1").get());
  await assertFails(disabledDb.collection("vendors").doc("kuksi").get());
  await assertFails(disabledDb.collection("orders").doc("ord_1").get());
});

test("reviews allowed only for own completed order", async () => {
  const s1Db = testEnv.authenticatedContext("student_1", {
    role: "student",
    disabled: false
  }).firestore();

  await assertSucceeds(s1Db.collection("reviews").doc("rev_1").set({
    userId: "student_1",
    vendorId: "kuksi",
    orderId: "ord_1",
    rating: 5
  }));

  // Cannot review another student's pending order
  await assertFails(s1Db.collection("reviews").doc("rev_2").set({
    userId: "student_1",
    vendorId: "kuksi",
    orderId: "ord_2",
    rating: 1
  }));
});
