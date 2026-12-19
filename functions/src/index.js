// ============================================================
//  Kuksi / CampusBites — functions/src/index.js
//  Cloud Functions entry point.
// ============================================================

const { initializeApp } = require("firebase-admin/app");
const { setGlobalOptions } = require("firebase-functions/v2");

initializeApp();
setGlobalOptions({ region: "asia-south1" });

const { completeRegistration } = require("./auth");
const {
  createStaffAccount,
  updateStaffPermissions,
  setUserDisabled
} = require("./staff");
const {
  createPaymentOrder,
  verifyPayment,
  markPaymentFailed,
  emulatorCompleteTestPayment,
  razorpayWebhook
} = require("./payments");
const {
  cancelOrder,
  issueRefund,
  autoCancelStaleOrders
} = require("./refunds");
const {
  staffUpdateOrderStatus,
  verifyCollectionToken,
  completeOrder,
  staffToggleVendorOpen
} = require("./orders");
const {
  staffToggleMenuAvailability,
  staffUpsertMenuItem,
  staffDeleteMenuItem
} = require("./menu");
const {
  recordStockReceived,
  recordStockConsumed,
  markStockExhausted,
  recordStockCorrection
} = require("./inventory");

exports.completeRegistration = completeRegistration;
exports.createStaffAccount = createStaffAccount;
exports.updateStaffPermissions = updateStaffPermissions;
exports.setUserDisabled = setUserDisabled;
exports.createPaymentOrder = createPaymentOrder;
exports.verifyPayment = verifyPayment;
exports.markPaymentFailed = markPaymentFailed;
exports.emulatorCompleteTestPayment = emulatorCompleteTestPayment;
exports.razorpayWebhook = razorpayWebhook;
exports.cancelOrder = cancelOrder;
exports.issueRefund = issueRefund;
exports.autoCancelStaleOrders = autoCancelStaleOrders;
exports.staffUpdateOrderStatus = staffUpdateOrderStatus;
exports.verifyCollectionToken = verifyCollectionToken;
exports.completeOrder = completeOrder;
exports.staffToggleVendorOpen = staffToggleVendorOpen;
exports.staffToggleMenuAvailability = staffToggleMenuAvailability;
exports.staffUpsertMenuItem = staffUpsertMenuItem;
exports.staffDeleteMenuItem = staffDeleteMenuItem;
exports.recordStockReceived = recordStockReceived;
exports.recordStockConsumed = recordStockConsumed;
exports.markStockExhausted = markStockExhausted;
exports.recordStockCorrection = recordStockCorrection;
