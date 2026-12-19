// ============================================================
//  Kuksi / CampusBites — functions/src/razorpayClient.js
//  Razorpay SDK wrapper, secret accessors, and constant-time HMAC.
// ============================================================

const crypto = require("crypto");
const Razorpay = require("razorpay");
const { defineSecret, defineString } = require("firebase-functions/params");

const RAZORPAY_KEY_SECRET = defineSecret("RAZORPAY_KEY_SECRET");
const RAZORPAY_WEBHOOK_SECRET = defineSecret("RAZORPAY_WEBHOOK_SECRET");
const RAZORPAY_KEY_ID_PARAM = defineString("RAZORPAY_KEY_ID", {
  default: "rzp_test_SbFlBM1N5cbjEn"
});

const EMU_KEY_SECRET = "emu_test_razorpay_key_secret_only";
const EMU_WEBHOOK_SECRET = "emu_test_razorpay_webhook_secret_only";

let _testClientFactory = null;

function isEmulator() {
  return (
    process.env.FUNCTIONS_EMULATOR === "true" ||
    (process.env.NODE_ENV === "test" && Boolean(process.env.FIRESTORE_EMULATOR_HOST))
  );
}

function setRazorpayClientFactory(factory) {
  _testClientFactory = factory;
}

function getRazorpayKeyId() {
  return process.env.RAZORPAY_KEY_ID || RAZORPAY_KEY_ID_PARAM.value() || "rzp_test_SbFlBM1N5cbjEn";
}

function getRazorpayKeySecret() {
  const secret = process.env.RAZORPAY_KEY_SECRET || RAZORPAY_KEY_SECRET.value();
  if (secret) return secret;
  if (isEmulator()) return process.env.EMU_RAZORPAY_KEY_SECRET || EMU_KEY_SECRET;
  return "";
}

function getRazorpayWebhookSecret() {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET || RAZORPAY_WEBHOOK_SECRET.value();
  if (secret) return secret;
  if (isEmulator()) return process.env.EMU_RAZORPAY_WEBHOOK_SECRET || EMU_WEBHOOK_SECRET;
  return "";
}

function hasLiveRazorpayCredentials() {
  const secret = process.env.RAZORPAY_KEY_SECRET || RAZORPAY_KEY_SECRET.value();
  return Boolean(secret);
}

function getRazorpayClient() {
  if (_testClientFactory) {
    return _testClientFactory();
  }
  const keyId = getRazorpayKeyId();
  const keySecret = process.env.RAZORPAY_KEY_SECRET || RAZORPAY_KEY_SECRET.value();
  if (!keyId || !keySecret) {
    return null;
  }
  return new Razorpay({
    key_id: keyId,
    key_secret: keySecret
  });
}

function timingSafeHexEqual(expectedHex, providedHex) {
  if (typeof expectedHex !== "string" || typeof providedHex !== "string") {
    return false;
  }
  const a = Buffer.from(expectedHex.trim().toLowerCase(), "utf8");
  const b = Buffer.from(providedHex.trim().toLowerCase(), "utf8");
  if (a.length === 0 || a.length !== b.length) {
    return false;
  }
  return crypto.timingSafeEqual(a, b);
}

function computePaymentSignature(razorpayOrderId, razorpayPaymentId, secret) {
  return crypto
    .createHmac("sha256", secret)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");
}

function verifyPaymentSignature(razorpayOrderId, razorpayPaymentId, signature, secret) {
  if (!razorpayOrderId || !razorpayPaymentId || !signature || !secret) {
    return false;
  }
  const expected = computePaymentSignature(razorpayOrderId, razorpayPaymentId, secret);
  return timingSafeHexEqual(expected, signature);
}

function computeWebhookSignature(rawBody, secret) {
  const buf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""), "utf8");
  return crypto.createHmac("sha256", secret).update(buf).digest("hex");
}

function verifyWebhookSignature(rawBody, signature, secret) {
  if (!rawBody || !signature || !secret) {
    return false;
  }
  const expected = computeWebhookSignature(rawBody, secret);
  return timingSafeHexEqual(expected, signature);
}

module.exports = {
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  RAZORPAY_KEY_ID_PARAM,
  isEmulator,
  setRazorpayClientFactory,
  getRazorpayKeyId,
  getRazorpayKeySecret,
  getRazorpayWebhookSecret,
  hasLiveRazorpayCredentials,
  getRazorpayClient,
  computePaymentSignature,
  verifyPaymentSignature,
  computeWebhookSignature,
  verifyWebhookSignature
};
