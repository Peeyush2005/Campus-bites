// ============================================================
//  Kuksi — functions/src/constants.js
//  Server-side mirror of js/constants.js (verified by tests).
// ============================================================

const APP_NAME = "Kuksi";
const APP_VERSION = "3.0.0";
const RESTAURANT_ID = "kuksi";
const RESTAURANT_NAME = "Kuksi";

const ROLES = Object.freeze({
  STUDENT: "student",
  FACULTY: "faculty",
  STAFF: "staff",
  OWNER: "owner"
});

const ORDER_STATUS = Object.freeze({
  AWAITING_PAYMENT: "awaiting_payment",
  PENDING: "pending",
  ACCEPTED: "accepted",
  PREPARING: "preparing",
  READY: "ready",
  VERIFIED: "verified",
  COMPLETED: "completed",
  PAYMENT_FAILED: "payment_failed",
  CANCELLED: "cancelled",
  REFUNDED: "refunded"
});

const ACTIVE_ORDER_STATUSES = Object.freeze([
  ORDER_STATUS.PENDING,
  ORDER_STATUS.ACCEPTED,
  ORDER_STATUS.PREPARING,
  ORDER_STATUS.READY,
  ORDER_STATUS.VERIFIED
]);

const ALLOWED_ORDER_TRANSITIONS = Object.freeze({
  [ORDER_STATUS.AWAITING_PAYMENT]: Object.freeze([
    ORDER_STATUS.PENDING,
    ORDER_STATUS.PAYMENT_FAILED,
    ORDER_STATUS.CANCELLED
  ]),
  [ORDER_STATUS.PENDING]: Object.freeze([
    ORDER_STATUS.ACCEPTED,
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.REFUNDED
  ]),
  [ORDER_STATUS.ACCEPTED]: Object.freeze([
    ORDER_STATUS.PREPARING,
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.REFUNDED
  ]),
  [ORDER_STATUS.PREPARING]: Object.freeze([
    ORDER_STATUS.READY,
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.REFUNDED
  ]),
  [ORDER_STATUS.READY]: Object.freeze([
    ORDER_STATUS.VERIFIED,
    ORDER_STATUS.CANCELLED,
    ORDER_STATUS.REFUNDED
  ]),
  [ORDER_STATUS.VERIFIED]: Object.freeze([
    ORDER_STATUS.COMPLETED,
    ORDER_STATUS.REFUNDED
  ]),
  [ORDER_STATUS.COMPLETED]: Object.freeze([
    ORDER_STATUS.REFUNDED
  ]),
  [ORDER_STATUS.PAYMENT_FAILED]: Object.freeze([]),
  [ORDER_STATUS.CANCELLED]: Object.freeze([]),
  [ORDER_STATUS.REFUNDED]: Object.freeze([])
});

const TOKEN_STATUS = Object.freeze({
  ACTIVE: "active",
  VERIFIED: "verified",
  USED: "used",
  INVALIDATED: "invalidated"
});

const INVENTORY_STATUS = Object.freeze({
  ACTIVE: "active",
  EXHAUSTED: "exhausted"
});

const INVENTORY_LEDGER_TYPES = Object.freeze({
  RECEIVED: "received",
  CONSUMED: "consumed",
  CORRECTION: "correction",
  EXHAUSTED: "exhausted"
});

const INVENTORY_UNITS = Object.freeze({
  g: Object.freeze({ baseUnit: "g", factor: 1, label: "g" }),
  kg: Object.freeze({ baseUnit: "g", factor: 1000, label: "kg" }),
  ml: Object.freeze({ baseUnit: "ml", factor: 1, label: "ml" }),
  L: Object.freeze({ baseUnit: "ml", factor: 1000, label: "L" }),
  pcs: Object.freeze({ baseUnit: "pcs", factor: 1, label: "pcs" })
});

const MENU_LIMITS = Object.freeze({
  MAX_NAME_LEN: 80,
  MAX_DESC_LEN: 240,
  MAX_CATEGORY_LEN: 60,
  MAX_EMOJI_LEN: 8,
  MAX_PRICE_INR: 50000,
  MAX_PREP_MIN: 180
});

const STAFF_PERMISSIONS = Object.freeze(["orders", "menu", "inventory"]);

const FEATURES = Object.freeze({
  tokenVerification: Object.freeze({
    qr: true,
    manual: true
  }),
  paperToken: Object.freeze({
    systemPrinted: true
  }),
  lowStockAlerts: false,
  autoDeduction: false,
  partialConsumption: true,
  stockApproval: false,
  coinPayments: false,
  reports: Object.freeze({
    exportFormats: Object.freeze(["csv"])
  })
});

const DEFAULT_REFUND_POLICY = Object.freeze({
  unapprovedDefault: true,
  notice: "UNAPPROVED DEFAULT: awaiting client policy",
  rules: Object.freeze({
    [ORDER_STATUS.PENDING]: 100,
    [ORDER_STATUS.ACCEPTED]: 100,
    [ORDER_STATUS.PREPARING]: 50,
    [ORDER_STATUS.READY]: 0,
    [ORDER_STATUS.VERIFIED]: 0,
    [ORDER_STATUS.COMPLETED]: 0
  })
});

const DEFAULT_ALLOWED_DOMAINS = Object.freeze({
  student: Object.freeze(["s.amity.edu", "amity.edu"]),
  faculty: Object.freeze(["blr.amity.edu"])
});

module.exports = {
  APP_NAME,
  APP_VERSION,
  RESTAURANT_ID,
  RESTAURANT_NAME,
  ROLES,
  ORDER_STATUS,
  ACTIVE_ORDER_STATUSES,
  ALLOWED_ORDER_TRANSITIONS,
  TOKEN_STATUS,
  INVENTORY_STATUS,
  INVENTORY_LEDGER_TYPES,
  INVENTORY_UNITS,
  MENU_LIMITS,
  STAFF_PERMISSIONS,
  FEATURES,
  DEFAULT_REFUND_POLICY,
  DEFAULT_ALLOWED_DOMAINS
};
