// ============================================================
//  Kuksi / CampusBites — functions/src/payments.js
//  Server-side order creation, Razorpay verification, webhook,
//  idempotent payment confirmation, and CSPRNG token issuance.
// ============================================================

const crypto = require("crypto");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const {
  ROLES,
  RESTAURANT_ID,
  ORDER_STATUS,
  TOKEN_STATUS,
  FEATURES,
  INVENTORY_STATUS
} = require("./constants");
const { requireRole, resolvePinnedVendorId, writeAuditLog } = require("./audit");
const { isItemWithinSchedule } = require("./menuSchedule");
const {
  RAZORPAY_KEY_SECRET,
  RAZORPAY_WEBHOOK_SECRET,
  isEmulator,
  getRazorpayKeyId,
  getRazorpayKeySecret,
  getRazorpayWebhookSecret,
  hasLiveRazorpayCredentials,
  getRazorpayClient,
  computePaymentSignature,
  verifyPaymentSignature,
  verifyWebhookSignature
} = require("./razorpayClient");

function formatDateCompact(date = new Date()) {
  return date.toISOString().slice(0, 10).replace(/-/g, "");
}

function generateServerOrderId() {
  return `ORD-${formatDateCompact()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

function generateServerPaymentId() {
  return `PAY-${formatDateCompact()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
}

async function getFeaturesConfig(db) {
  const snap = await db.collection("config").doc("features").get();
  if (snap.exists) {
    return { ...FEATURES, ...snap.data() };
  }
  return FEATURES;
}

/**
 * Idempotent payment confirmation transaction.
 * Converges verifyPayment and razorpayWebhook onto a single atomic path.
 */
async function confirmPayment({
  orderId,
  razorpayOrderId,
  razorpayPaymentId,
  amountPaise = null,
  currency = "INR",
  source = "verifyPayment"
}) {
  if (!orderId || !razorpayOrderId || !razorpayPaymentId) {
    throw new HttpsError("invalid-argument", "Missing payment confirmation identifiers.");
  }

  const db = getFirestore();
  const orderRef = db.collection("orders").doc(orderId);
  const paymentRefLock = db.collection("paymentRefs").doc(razorpayPaymentId);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();

    if (order.razorpayOrderId !== razorpayOrderId) {
      throw new HttpsError("invalid-argument", "Razorpay order ID does not match order.");
    }

    if (amountPaise !== null && Number(amountPaise) !== Number(order.amountPaise)) {
      throw new HttpsError("invalid-argument", "Payment amount mismatch.");
    }
    if (currency && String(currency).toUpperCase() !== String(order.currency || "INR").toUpperCase()) {
      throw new HttpsError("invalid-argument", "Payment currency mismatch.");
    }

    const lockSnap = await tx.get(paymentRefLock);
    if (lockSnap.exists) {
      const lockData = lockSnap.data();
      if (lockData.orderId !== orderId) {
        throw new HttpsError("already-exists", "Payment reference has already been used for another order.");
      }
      // Idempotent replay for the same order + paymentId
      if (order.tokenId) {
        const existingTokenSnap = await tx.get(db.collection("tokens").doc(order.tokenId));
        return {
          alreadyConfirmed: true,
          orderId,
          paymentId: order.paymentId,
          status: order.status,
          tokenId: order.tokenId,
          tokenCode: order.pickupToken,
          qrPayload: order.qrPayload,
          transactionRef: razorpayPaymentId,
          token: existingTokenSnap.exists ? existingTokenSnap.data() : null
        };
      }
    }

    if (order.status !== ORDER_STATUS.AWAITING_PAYMENT) {
      if (order.razorpayPaymentId === razorpayPaymentId && order.tokenId) {
        const existingTokenSnap = await tx.get(db.collection("tokens").doc(order.tokenId));
        return {
          alreadyConfirmed: true,
          orderId,
          paymentId: order.paymentId,
          status: order.status,
          tokenId: order.tokenId,
          tokenCode: order.pickupToken,
          qrPayload: order.qrPayload,
          transactionRef: razorpayPaymentId,
          token: existingTokenSnap.exists ? existingTokenSnap.data() : null
        };
      }
      throw new HttpsError(
        "failed-precondition",
        `Order cannot be confirmed from status '${order.status}'.`
      );
    }

    const paymentDocRef = db.collection("payments").doc(order.paymentId);
    const paymentSnap = await tx.get(paymentDocRef);
    if (!paymentSnap.exists) {
      throw new HttpsError("failed-precondition", "Payment record missing.");
    }

    const userRef = db.collection("users").doc(order.userId);
    const userSnap = await tx.get(userRef);

    const activeQueueSnap = await tx.get(
      db
        .collection("orders")
        .where("vendorId", "==", order.vendorId)
        .where("status", "in", [
          ORDER_STATUS.PENDING,
          ORDER_STATUS.ACCEPTED,
          ORDER_STATUS.PREPARING
        ])
    );

    // Allocate a CSPRNG 6-digit token guaranteed unique among active tokens
    let code = null;
    let activeCodeRef = null;
    for (let attempt = 0; attempt < 20; attempt++) {
      const candidate = String(crypto.randomInt(100000, 1000000));
      const candidateRef = db.collection("activeTokenCodes").doc(candidate);
      const candidateSnap = await tx.get(candidateRef);
      if (!candidateSnap.exists) {
        code = candidate;
        activeCodeRef = candidateRef;
        break;
      }
    }
    if (!code || !activeCodeRef) {
      throw new HttpsError("resource-exhausted", "Could not allocate unique collection token.");
    }

    const tokenId = `TOK-${crypto.randomBytes(6).toString("hex").toUpperCase()}`;
    const qrPayload = JSON.stringify({
      v: 1,
      orderId,
      tokenId,
      code,
      vendorId: order.vendorId
    });
    const coinsEarned = Math.floor(order.totalAmount / 10);
    const queueNumber = activeQueueSnap.size + 1;
    const autoCancelAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const tokenDoc = {
      tokenId,
      orderId,
      paymentId: order.paymentId,
      transactionRef: razorpayPaymentId,
      userId: order.userId,
      vendorId: order.vendorId,
      code,
      qrPayload,
      status: TOKEN_STATUS.ACTIVE,
      paperTokenNumber: null,
      createdAt: now,
      verifiedAt: null,
      verifiedBy: null,
      usedAt: null,
      invalidatedAt: null
    };

    tx.set(db.collection("tokens").doc(tokenId), tokenDoc);
    tx.set(activeCodeRef, {
      tokenId,
      orderId,
      vendorId: order.vendorId,
      createdAt: now
    });
    tx.set(paymentRefLock, {
      orderId,
      paymentId: order.paymentId,
      userId: order.userId,
      vendorId: order.vendorId,
      amountPaise: order.amountPaise,
      createdAt: now
    });

    tx.update(paymentDocRef, {
      status: "captured",
      razorpayPaymentId,
      transactionRef: razorpayPaymentId,
      confirmedVia: source,
      confirmedAt: now,
      updatedAt: now
    });

    const nextHistory = [
      ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
      { status: ORDER_STATUS.PENDING, time: now, by: source }
    ];

    tx.update(orderRef, {
      status: ORDER_STATUS.PENDING,
      paymentStatus: "paid",
      razorpayPaymentId,
      transactionRef: razorpayPaymentId,
      tokenId,
      pickupToken: code,
      qrPayload,
      coinsEarned,
      queueNumber,
      autoCancelAt,
      updatedAt: now,
      statusHistory: nextHistory
    });

    if (coinsEarned > 0 && userSnap.exists) {
      tx.update(userRef, {
        coins: FieldValue.increment(coinsEarned),
        coinHistory: FieldValue.arrayUnion({
          amount: coinsEarned,
          desc: `Order ${orderId}`,
          date: now
        }),
        updatedAt: now
      });
    }

    tx.set(db.collection("notifications").doc(), {
      userId: order.userId,
      type: "success",
      icon: "🎫",
      message: `Payment confirmed for ${orderId}! Digital token #${code} issued.`,
      read: false,
      relatedOrderId: orderId,
      createdAt: now
    });

    await writeAuditLog(
      {
        actorUid: order.userId,
        actorRole: "system",
        vendorId: order.vendorId,
        action: "payment.confirmed",
        entity: "orders",
        entityId: orderId,
        before: { status: ORDER_STATUS.AWAITING_PAYMENT },
        after: {
          status: ORDER_STATUS.PENDING,
          paymentId: order.paymentId,
          transactionRef: razorpayPaymentId,
          tokenId,
          source
        }
      },
      tx
    );

    return {
      alreadyConfirmed: false,
      orderId,
      paymentId: order.paymentId,
      status: ORDER_STATUS.PENDING,
      tokenId,
      tokenCode: code,
      qrPayload,
      transactionRef: razorpayPaymentId,
      token: tokenDoc
    };
  });
}

const createPaymentOrder = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    const ctx = await requireRole(request, [ROLES.STUDENT, ROLES.FACULTY]);

    const vendorId = resolvePinnedVendorId(request.data?.vendorId);
    const timeSlot = typeof request.data?.timeSlot === "string" ? request.data.timeSlot.trim().slice(0, 40) : "";
    const rawItems = Array.isArray(request.data?.items) ? request.data.items : [];
    const paymentMethod = typeof request.data?.paymentMethod === "string" ? request.data.paymentMethod.trim() : "razorpay";
    const hasExpectedTotal =
      request.data?.expectedTotalPaise !== undefined && request.data?.expectedTotalPaise !== null;
    const expectedTotalPaise = hasExpectedTotal ? Number(request.data.expectedTotalPaise) : null;

    if (!timeSlot) {
      throw new HttpsError("invalid-argument", "Please select a pickup time slot.");
    }
    if (rawItems.length === 0 || rawItems.length > 50) {
      throw new HttpsError("invalid-argument", "Cart must contain between 1 and 50 items.");
    }
    if (hasExpectedTotal && (!Number.isInteger(expectedTotalPaise) || expectedTotalPaise < 0)) {
      throw new HttpsError("invalid-argument", "expectedTotalPaise must be a non-negative integer.");
    }

    const db = getFirestore();
    const features = await getFeaturesConfig(db);

    if (paymentMethod === "coins" && features.coinPayments !== true) {
      throw new HttpsError("failed-precondition", "Coin payments are currently disabled.");
    }
    if (paymentMethod !== "razorpay") {
      throw new HttpsError("invalid-argument", "Unsupported payment method.");
    }

    // Merge duplicate item IDs and validate quantities + optional expectedPricePaise
    const lineByItemId = new Map();
    for (const entry of rawItems) {
      const itemId = typeof entry?.id === "string" ? entry.id.trim() : "";
      const qty = Number(entry?.qty);
      const hasExpPrice = entry?.expectedPricePaise !== undefined && entry?.expectedPricePaise !== null;
      const expPricePaise = hasExpPrice ? Number(entry.expectedPricePaise) : null;

      if (!itemId || !Number.isInteger(qty) || qty < 1 || qty > 50) {
        throw new HttpsError("invalid-argument", "Each cart item must have a valid id and integer quantity (1-50).");
      }
      if (hasExpPrice && (!Number.isInteger(expPricePaise) || expPricePaise <= 0)) {
        throw new HttpsError("invalid-argument", "expectedPricePaise must be a positive integer.");
      }

      const prev = lineByItemId.get(itemId);
      if (prev) {
        const nextQty = prev.qty + qty;
        if (nextQty > 50) {
          throw new HttpsError("invalid-argument", "Maximum quantity per item is 50.");
        }
        if (hasExpPrice && prev.expectedPricePaise !== null && prev.expectedPricePaise !== expPricePaise) {
          throw new HttpsError("invalid-argument", "Conflicting expectedPricePaise for duplicate item.");
        }
        prev.qty = nextQty;
        if (hasExpPrice) prev.expectedPricePaise = expPricePaise;
      } else {
        lineByItemId.set(itemId, { qty, expectedPricePaise: expPricePaise });
      }
    }

    const vendorSnap = await db.collection("vendors").doc(vendorId).get();
    if (!vendorSnap.exists) {
      throw new HttpsError("not-found", "Restaurant not found.");
    }
    const vendor = vendorSnap.data();
    if (vendor.isOpen !== true) {
      throw new HttpsError("failed-precondition", `${vendor.name || "Kuksi"} is currently closed. Please try again later.`);
    }

    const itemIds = Array.from(lineByItemId.keys());
    const itemRefs = itemIds.map((id) => db.collection("menuItems").doc(id));
    const itemSnaps = await db.getAll(...itemRefs);

    const verifiedItems = [];
    const changedItems = [];
    let totalPaise = 0;
    const nowDate = new Date();

    for (let i = 0; i < itemSnaps.length; i++) {
      const snap = itemSnaps[i];
      const itemId = itemIds[i];
      const line = lineByItemId.get(itemId);

      if (!snap.exists) {
        changedItems.push({
          id: itemId,
          name: itemId,
          reason: "archived",
          available: false,
          archived: true,
          currentPricePaise: null
        });
        continue;
      }

      const item = snap.data();
      if (item.vendorId !== RESTAURANT_ID || item.archived === true) {
        changedItems.push({
          id: snap.id,
          name: item.name || snap.id,
          reason: "archived",
          available: false,
          archived: true,
          currentPricePaise: null
        });
        continue;
      }

      const price = Number(item.price);
      if (!Number.isFinite(price) || price <= 0) {
        throw new HttpsError("failed-precondition", `Invalid server price for ${item.name}.`);
      }
      const pricePaise = Math.round(price * 100);

      if (item.available !== true) {
        changedItems.push({
          id: snap.id,
          name: item.name,
          reason: "unavailable",
          available: false,
          archived: false,
          currentPrice: price,
          currentPricePaise: pricePaise
        });
        continue;
      }

      if (!isItemWithinSchedule(item, nowDate)) {
        changedItems.push({
          id: snap.id,
          name: item.name,
          reason: "outside_schedule",
          available: false,
          archived: false,
          withinSchedule: false,
          schedule: item.schedule || null,
          currentPrice: price,
          currentPricePaise: pricePaise
        });
        continue;
      }

      if (features.lowStockAlerts === true && item.inventoryItemId) {
        const invSnap = await db.collection("inventoryItems").doc(item.inventoryItemId).get();
        if (invSnap.exists) {
          const inv = invSnap.data();
          if (inv.status === INVENTORY_STATUS.EXHAUSTED || Number(inv.currentQty) <= 0) {
            changedItems.push({
              id: snap.id,
              name: item.name,
              reason: "out_of_stock",
              available: false,
              archived: false,
              currentPrice: price,
              currentPricePaise: pricePaise
            });
            continue;
          }
        }
      }

      if (line.expectedPricePaise !== null && line.expectedPricePaise !== pricePaise) {
        changedItems.push({
          id: snap.id,
          name: item.name,
          reason: "price_changed",
          available: true,
          archived: false,
          expectedPricePaise: line.expectedPricePaise,
          currentPrice: price,
          currentPricePaise: pricePaise
        });
      }

      totalPaise += pricePaise * line.qty;
      verifiedItems.push({
        id: snap.id,
        name: item.name,
        price,
        pricePaise,
        qty: line.qty,
        emoji: item.emoji || "🍽️"
      });
    }

    if (changedItems.length > 0 || (hasExpectedTotal && expectedTotalPaise !== totalPaise)) {
      throw new HttpsError(
        "failed-precondition",
        "Menu items or prices have changed. Please review your cart.",
        {
          code: "MENU_CHANGED",
          changedItems,
          serverTotalPaise: totalPaise,
          serverTotal: totalPaise / 100
        }
      );
    }

    const amountPaise = totalPaise;
    const totalAmount = totalPaise / 100;
    if (amountPaise <= 0) {
      throw new HttpsError("invalid-argument", "Order total must be greater than zero.");
    }

    const orderId = generateServerOrderId();
    const paymentId = generateServerPaymentId();
    const now = new Date().toISOString();

    let razorpayOrderId = null;
    let emulatorMode = false;
    const rzp = getRazorpayClient();

    if (rzp) {
      try {
        const rzpOrder = await rzp.orders.create({
          amount: amountPaise,
          currency: "INR",
          receipt: orderId,
          notes: {
            orderId,
            vendorId,
            userId: ctx.uid
          }
        });
        razorpayOrderId = rzpOrder.id;
      } catch (err) {
        throw new HttpsError(
          "internal",
          `Failed to create payment order: ${err?.error?.description || err.message}`
        );
      }
    } else if (isEmulator()) {
      razorpayOrderId = `order_emu_${crypto.randomBytes(6).toString("hex")}`;
      emulatorMode = true;
    } else {
      throw new HttpsError("failed-precondition", "Payment gateway is not configured.");
    }

    const orderDoc = {
      orderId,
      userId: ctx.uid,
      userName: ctx.user.name || "",
      userEmail: ctx.user.email || "",
      vendorId,
      vendorName: vendor.name,
      vendorEmoji: vendor.emoji || "🏪",
      items: verifiedItems,
      status: ORDER_STATUS.AWAITING_PAYMENT,
      timeSlot,
      totalAmount,
      amountPaise,
      currency: "INR",
      paymentId,
      paymentStatus: "created",
      paymentMethod: "razorpay",
      razorpayOrderId,
      razorpayPaymentId: null,
      transactionRef: null,
      tokenId: null,
      pickupToken: null,
      qrPayload: null,
      paperTokenNumber: null,
      coinsEarned: 0,
      invoiceUrl: null,
      invoiceGeneratedAt: null,
      queueNumber: null,
      autoCancelAt: null,
      createdAt: now,
      updatedAt: now,
      statusHistory: [
        { status: ORDER_STATUS.AWAITING_PAYMENT, time: now, by: ctx.uid }
      ]
    };

    const paymentDoc = {
      paymentId,
      orderId,
      userId: ctx.uid,
      vendorId,
      amount: totalAmount,
      amountPaise,
      currency: "INR",
      gateway: "razorpay",
      razorpayOrderId,
      razorpayPaymentId: null,
      transactionRef: null,
      status: "created",
      refundedAmount: 0,
      refunds: [],
      createdAt: now,
      updatedAt: now
    };

    const batch = db.batch();
    batch.set(db.collection("orders").doc(orderId), orderDoc);
    batch.set(db.collection("payments").doc(paymentId), paymentDoc);
    await batch.commit();

    return {
      orderId,
      paymentId,
      razorpayOrderId,
      amount: totalAmount,
      amountPaise,
      currency: "INR",
      keyId: getRazorpayKeyId(),
      emulatorMode
    };
  }
);

const verifyPayment = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    const ctx = await requireRole(request, [ROLES.STUDENT, ROLES.FACULTY]);

    const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
    const razorpayOrderId = typeof request.data?.razorpayOrderId === "string" ? request.data.razorpayOrderId.trim() : "";
    const razorpayPaymentId = typeof request.data?.razorpayPaymentId === "string" ? request.data.razorpayPaymentId.trim() : "";
    const razorpaySignature = typeof request.data?.razorpaySignature === "string" ? request.data.razorpaySignature.trim() : "";

    if (!orderId || !razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      throw new HttpsError("invalid-argument", "Missing payment verification fields.");
    }

    const db = getFirestore();
    const orderSnap = await db.collection("orders").doc(orderId).get();
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();
    if (order.userId !== ctx.uid) {
      throw new HttpsError("permission-denied", "You cannot verify another user's order.");
    }

    const secret = getRazorpayKeySecret();
    if (!secret) {
      throw new HttpsError("failed-precondition", "Payment gateway secret is not configured.");
    }

    const sigValid = verifyPaymentSignature(
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      secret
    );
    if (!sigValid) {
      throw new HttpsError("permission-denied", "Invalid payment signature.");
    }

    let verifiedAmountPaise = order.amountPaise;
    let verifiedCurrency = order.currency || "INR";

    const rzp = getRazorpayClient();
    if (rzp && hasLiveRazorpayCredentials() && !razorpayPaymentId.startsWith("pay_emu_")) {
      let rzpPayment;
      try {
        rzpPayment = await rzp.payments.fetch(razorpayPaymentId);
      } catch (err) {
        throw new HttpsError(
          "failed-precondition",
          `Could not verify payment with gateway: ${err?.error?.description || err.message}`
        );
      }
      if (rzpPayment.order_id !== razorpayOrderId) {
        throw new HttpsError("invalid-argument", "Gateway payment order_id mismatch.");
      }
      if (rzpPayment.status !== "captured" && rzpPayment.status !== "authorized") {
        throw new HttpsError("failed-precondition", `Payment status is '${rzpPayment.status}', not confirmed.`);
      }
      verifiedAmountPaise = Number(rzpPayment.amount);
      verifiedCurrency = rzpPayment.currency;
    }

    return confirmPayment({
      orderId,
      razorpayOrderId,
      razorpayPaymentId,
      amountPaise: verifiedAmountPaise,
      currency: verifiedCurrency,
      source: "verifyPayment"
    });
  }
);

const markPaymentFailed = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.STUDENT, ROLES.FACULTY]);
  const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
  const reason =
    typeof request.data?.reason === "string" && request.data.reason.trim()
      ? request.data.reason.trim().slice(0, 200)
      : "Payment cancelled or failed";

  if (!orderId) {
    throw new HttpsError("invalid-argument", "orderId is required.");
  }

  const db = getFirestore();
  const orderRef = db.collection("orders").doc(orderId);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();
    if (order.userId !== ctx.uid) {
      throw new HttpsError("permission-denied", "Cannot update another user's order.");
    }
    if (order.status !== ORDER_STATUS.AWAITING_PAYMENT) {
      return { orderId, status: order.status, unchanged: true };
    }

    const paymentRef = db.collection("payments").doc(order.paymentId);
    tx.update(orderRef, {
      status: ORDER_STATUS.PAYMENT_FAILED,
      paymentStatus: "failed",
      failureReason: reason,
      updatedAt: now,
      statusHistory: [
        ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
        { status: ORDER_STATUS.PAYMENT_FAILED, time: now, by: ctx.uid, reason }
      ]
    });
    tx.update(paymentRef, {
      status: "failed",
      failureReason: reason,
      updatedAt: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: order.vendorId,
        action: "payment.failed",
        entity: "orders",
        entityId: orderId,
        before: { status: ORDER_STATUS.AWAITING_PAYMENT },
        after: { status: ORDER_STATUS.PAYMENT_FAILED, reason }
      },
      tx
    );

    return { orderId, status: ORDER_STATUS.PAYMENT_FAILED };
  });
});

const emulatorCompleteTestPayment = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    if (!isEmulator()) {
      throw new HttpsError(
        "failed-precondition",
        "Emulator test payment endpoint is disabled in production."
      );
    }

    const ctx = await requireRole(request, [ROLES.STUDENT, ROLES.FACULTY]);
    const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
    if (!orderId) {
      throw new HttpsError("invalid-argument", "orderId is required.");
    }

    const db = getFirestore();
    const orderSnap = await db.collection("orders").doc(orderId).get();
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();
    if (order.userId !== ctx.uid) {
      throw new HttpsError("permission-denied", "Cannot pay for another user's order.");
    }
    if (!String(order.razorpayOrderId || "").startsWith("order_emu_")) {
      throw new HttpsError("failed-precondition", "Order is not an emulator test order.");
    }

    const razorpayPaymentId = `pay_emu_${crypto.randomBytes(6).toString("hex")}`;
    const secret = getRazorpayKeySecret();
    const sig = computePaymentSignature(order.razorpayOrderId, razorpayPaymentId, secret);
    if (!verifyPaymentSignature(order.razorpayOrderId, razorpayPaymentId, sig, secret)) {
      throw new HttpsError("internal", "Emulator signature verification failed.");
    }

    return confirmPayment({
      orderId,
      razorpayOrderId: order.razorpayOrderId,
      razorpayPaymentId,
      amountPaise: order.amountPaise,
      currency: order.currency || "INR",
      source: "emulatorTestPayment"
    });
  }
);

const razorpayWebhook = onRequest(
  { secrets: [RAZORPAY_WEBHOOK_SECRET] },
  async (req, res) => {
    if (req.method !== "POST") {
      res.status(405).json({ error: "Method not allowed" });
      return;
    }

    const webhookSecret = getRazorpayWebhookSecret();
    if (!webhookSecret) {
      res.status(500).json({ error: "Webhook secret not configured" });
      return;
    }

    const signature = req.get("x-razorpay-signature") || req.headers["x-razorpay-signature"] || "";
    const rawBody = req.rawBody || (typeof req.body === "string" ? req.body : JSON.stringify(req.body || {}));

    if (!verifyWebhookSignature(rawBody, signature, webhookSecret)) {
      res.status(400).json({ error: "Invalid webhook signature" });
      return;
    }

    let event;
    try {
      event = typeof req.body === "object" && req.body !== null
        ? req.body
        : JSON.parse(Buffer.isBuffer(rawBody) ? rawBody.toString("utf8") : String(rawBody));
    } catch (err) {
      res.status(400).json({ error: "Invalid JSON payload" });
      return;
    }

    const eventType = event?.event;
    const paymentEntity = event?.payload?.payment?.entity || null;
    const orderEntity = event?.payload?.order?.entity || null;
    const razorpayOrderId = paymentEntity?.order_id || orderEntity?.id || "";
    const razorpayPaymentId = paymentEntity?.id || "";

    const db = getFirestore();

    if (eventType === "payment.captured" || eventType === "order.paid") {
      if (!razorpayOrderId || !razorpayPaymentId) {
        res.status(400).json({ error: "Missing order_id or payment id in webhook payload" });
        return;
      }

      const snap = await db
        .collection("orders")
        .where("razorpayOrderId", "==", razorpayOrderId)
        .limit(1)
        .get();

      if (snap.empty) {
        res.status(200).json({ ok: true, ignored: true, reason: "order_not_found" });
        return;
      }

      const order = snap.docs[0].data();
      try {
        const result = await confirmPayment({
          orderId: order.orderId,
          razorpayOrderId,
          razorpayPaymentId,
          amountPaise: paymentEntity?.amount ?? orderEntity?.amount,
          currency: paymentEntity?.currency ?? orderEntity?.currency ?? "INR",
          source: "razorpayWebhook"
        });
        res.status(200).json({ ok: true, ...result });
      } catch (err) {
        const status = err?.code === "already-exists" || err?.code === "invalid-argument" ? 400 : 409;
        res.status(status).json({ error: err.message });
      }
      return;
    }

    if (eventType === "payment.failed" && razorpayOrderId) {
      const snap = await db
        .collection("orders")
        .where("razorpayOrderId", "==", razorpayOrderId)
        .limit(1)
        .get();

      if (!snap.empty) {
        const orderDoc = snap.docs[0];
        const order = orderDoc.data();
        if (order.status === ORDER_STATUS.AWAITING_PAYMENT) {
          const now = new Date().toISOString();
          const reason = paymentEntity?.error_description || "Payment failed at gateway";
          await db.runTransaction(async (tx) => {
            const fresh = await tx.get(orderDoc.ref);
            if (!fresh.exists || fresh.data().status !== ORDER_STATUS.AWAITING_PAYMENT) return;
            tx.update(orderDoc.ref, {
              status: ORDER_STATUS.PAYMENT_FAILED,
              paymentStatus: "failed",
              failureReason: reason,
              updatedAt: now,
              statusHistory: [
                ...(Array.isArray(fresh.data().statusHistory) ? fresh.data().statusHistory : []),
                { status: ORDER_STATUS.PAYMENT_FAILED, time: now, by: "razorpayWebhook", reason }
              ]
            });
            if (order.paymentId) {
              tx.update(db.collection("payments").doc(order.paymentId), {
                status: "failed",
                razorpayPaymentId: razorpayPaymentId || null,
                failureReason: reason,
                updatedAt: now
              });
            }
          });
        }
      }
      res.status(200).json({ ok: true, status: ORDER_STATUS.PAYMENT_FAILED });
      return;
    }

    res.status(200).json({ ok: true, ignored: true, event: eventType });
  }
);

module.exports = {
  createPaymentOrder,
  verifyPayment,
  markPaymentFailed,
  emulatorCompleteTestPayment,
  razorpayWebhook,
  confirmPayment
};
