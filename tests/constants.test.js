const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const serverConstants = require("../functions/src/constants");
const { buildAuditEntry } = require("../functions/src/audit");

function loadClientConstants() {
  const filePath = path.join(__dirname, "..", "js", "constants.js");
  const code = fs.readFileSync(filePath, "utf8");
  const wrapped = `${code}\n;({ APP_NAME, APP_VERSION, RESTAURANT_ID, RESTAURANT_NAME, ROLES, ORDER_STATUS, ACTIVE_ORDER_STATUSES, ALLOWED_ORDER_TRANSITIONS, TOKEN_STATUS, INVENTORY_STATUS, INVENTORY_LEDGER_TYPES, INVENTORY_UNITS, MENU_LIMITS, STAFF_PERMISSIONS, FEATURES, DEFAULT_REFUND_POLICY, DEFAULT_ALLOWED_DOMAINS });`;
  return vm.runInNewContext(wrapped, {});
}

test("client js/constants.js matches server functions/src/constants.js", () => {
  const clientConstants = loadClientConstants();
  const keys = [
    "APP_NAME",
    "APP_VERSION",
    "RESTAURANT_ID",
    "RESTAURANT_NAME",
    "ROLES",
    "ORDER_STATUS",
    "ACTIVE_ORDER_STATUSES",
    "ALLOWED_ORDER_TRANSITIONS",
    "TOKEN_STATUS",
    "INVENTORY_STATUS",
    "INVENTORY_LEDGER_TYPES",
    "INVENTORY_UNITS",
    "MENU_LIMITS",
    "STAFF_PERMISSIONS",
    "FEATURES",
    "DEFAULT_REFUND_POLICY",
    "DEFAULT_ALLOWED_DOMAINS"
  ];

  for (const key of keys) {
    assert.deepEqual(
      JSON.parse(JSON.stringify(clientConstants[key])),
      JSON.parse(JSON.stringify(serverConstants[key])),
      `Mismatch in constant ${key}`
    );
  }
});

test("buildAuditEntry validates required fields and builds payload", () => {
  assert.throws(() => buildAuditEntry({ actorUid: "u1" }), /Missing required audit log fields/);

  const entry = buildAuditEntry({
    actorUid: "owner_1",
    actorRole: "owner",
    actorName: "Owner",
    vendorId: "kuksi",
    action: "staff.created",
    entity: "users",
    entityId: "staff_1",
    before: null,
    after: { role: "staff" }
  });

  assert.equal(entry.actorUid, "owner_1");
  assert.equal(entry.actorRole, "owner");
  assert.equal(entry.action, "staff.created");
  assert.equal(entry.entity, "users");
  assert.equal(entry.entityId, "staff_1");
  assert.ok(entry.timestamp);
});
