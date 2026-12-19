// ============================================================
//  Kuksi / CampusBites — functions/src/refunds.js
//  Policy-driven server-side refunds, student cancelOrder,
//  and token invalidation.
// ============================================================

const crypto = require("crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const {
  ROLES,
  ORDER_STATUS,
  ALLOWED_ORDER_TRANSITIONS,
  TOKEN_STATUS,
  DEFAULT_REFUND_POLICY
} = require("./constants");
const { requireAuthAndEnabled, requireRole, writeAuditLog } = require("./audit");
const {
  RAZORPAY_KEY_SECRET,
  isEmulator,
  getRazorpayClient
} = require("./razorpayClient");

async function getRefundPolicy(db) {
  const snap = await db.collection("config").doc("refundPolicy").get();
  if (snap.exists && snap.data().rules) {
    return snap.data();
  }
  return DEFAULT_REFUND_POLICY;
}

/**
 * Executes a policy-driven refund (or zero-refund cancellation) and invalidates any active token.
 */
async function processOrderRefund({
  orderId,
  targetStatus = ORDER_STATUS.CANCELLED,
  actorUid,
  actorRole,
  actorName = null,
  reason = "Order cancelled",
  overridePct = null
}) {
  const db = getFirestore();
  const orderRef = db.collection("orders").doc(orderId);
  const initialOrderSnap = await orderRef.get();
  if (!initialOrderSnap.exists) {
    throw new HttpsError("not-found", "Order not found.");
  }
  const initialOrder = initialOrderSnap.data();

  const allowedNext = ALLOWED_ORDER_TRANSITIONS[initialOrder.status] || [];
  if (!allowedNext.includes(targetStatus)) {
    throw new HttpsError(
      "failed-precondition",
      `Cannot transition order from '${initialOrder.status}' to '${targetStatus}'.`
    );
  }

  const policy = await getRefundPolicy(db);
  const pct =
    overridePct !== null
      ? Number(overridePct)
      : Number(policy.rules?.[initialOrder.status] ?? 0);

  if (!Number.isFinite(pct) || pct < 0 || pct > 100) {
    throw new HttpsError("invalid-argument", "Invalid refund percentage.");
  }

  const refundAmount =
    initialOrder.paymentStatus === "paid"
      ? Math.floor(initialOrder.totalAmount * (pct / 100))
      : 0;
  const refundPaise = Math.round(refundAmount * 100);

  let refundRef = null;
  if (refundPaise > 0 && initialOrder.paymentId) {
    const paymentSnap = await db.collection("payments").doc(initialOrder.paymentId).get();
    const payment = paymentSnap.exists ? paymentSnap.data() : null;
    if (payment && payment.status === "captured" && payment.razorpayPaymentId) {
      const rzp = getRazorpayClient();
      if (rzp && !String(payment.razorpayPaymentId).startsWith("pay_emu_")) {
        try {
          const rzpRefund = await rzp.payments.refund(payment.razorpayPaymentId, {
            amount: refundPaise,
            notes: {
              orderId,
              reason: String(reason).slice(0, 200),
              actorUid
            }
          });
          refundRef = rzpRefund.id;
        } catch (err) {
          throw new HttpsError(
            "internal",
            `Gateway refund failed: ${err?.error?.description || err.message}`
          );
        }
      } else if (isEmulator()) {
        refundRef = `rfnd_emu_${crypto.randomBytes(6).toString("hex")}`;
      } else {
        throw new HttpsError(
          "failed-precondition",
          "Payment gateway is not configured to process refunds."
        );
      }
    }
  }

  const now = new Date().toISOString();

  const result = await db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();
    const legalNext = ALLOWED_ORDER_TRANSITIONS[order.status] || [];
    if (!legalNext.includes(targetStatus)) {
      throw new HttpsError(
        "failed-precondition",
        `Order status changed to '${order.status}'; cannot transition to '${targetStatus}'.`
      );
    }

    let paymentSnap = null;
    const paymentDocRef = order.paymentId
      ? db.collection("payments").doc(order.paymentId)
      : null;
    if (paymentDocRef) {
      paymentSnap = await tx.get(paymentDocRef);
    }

    let tokenSnap = null;
    const tokenDocRef = order.tokenId
      ? db.collection("tokens").doc(order.tokenId)
      : null;
    if (tokenDocRef) {
      tokenSnap = await tx.get(tokenDocRef);
    }

    let activeCodeRef = null;
    let activeCodeSnap = null;
    if (tokenSnap && tokenSnap.exists && tokenSnap.data().code) {
      activeCodeRef = db.collection("activeTokenCodes").doc(tokenSnap.data().code);
      activeCodeSnap = await tx.get(activeCodeRef);
    }

    const nextHistory = [
      ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
      { status: targetStatus, time: now, by: actorUid, reason }
    ];

    const orderUpdates = {
      status: targetStatus,
      refundAmount,
      refundPct: pct,
      refundRef,
      refundReason: reason,
      updatedAt: now,
      statusHistory: nextHistory
    };
    if (refundAmount > 0) {
      orderUpdates.paymentStatus =
        refundAmount >= order.totalAmount ? "refunded" : "partially_refunded";
    }
    tx.update(orderRef, orderUpdates);

    if (paymentDocRef && paymentSnap && paymentSnap.exists && refundAmount > 0) {
      const pData = paymentSnap.data();
      const totalRefunded = (pData.refundedAmount || 0) + refundAmount;
      tx.update(paymentDocRef, {
        status: totalRefunded >= pData.amount ? "refunded" : "partially_refunded",
        refundedAmount: totalRefunded,
        refunds: FieldValue.arrayUnion({
          refundRef,
          amount: refundAmount,
          amountPaise: refundPaise,
          pct,
          reason,
          actorUid,
          actorRole,
          createdAt: now
        }),
        updatedAt: now
      });
    }

    if (tokenDocRef && tokenSnap && tokenSnap.exists) {
      tx.update(tokenDocRef, {
        status: TOKEN_STATUS.INVALIDATED,
        invalidatedAt: now,
        invalidatedReason: reason
      });
      if (
        activeCodeRef &&
        activeCodeSnap &&
        activeCodeSnap.exists &&
        activeCodeSnap.data().tokenId === order.tokenId
      ) {
        tx.delete(activeCodeRef);
      }
    }

    const notifMsg =
      refundAmount > 0
        ? `Order ${orderId} was ${targetStatus}. Refund of ₹${refundAmount} (${pct}%) initiated${refundRef ? ` (Ref: ${refundRef})` : ""}.`
        : `Order ${orderId} was ${targetStatus}.`;

    tx.set(db.collection("notifications").doc(), {
      userId: order.userId,
      type: targetStatus === ORDER_STATUS.REFUNDED ? "info" : "warning",
      icon: refundAmount > 0 ? "💸" : "❌",
      message: notifMsg,
      read: false,
      relatedOrderId: orderId,
      createdAt: now
    });

    await writeAuditLog(
      {
        actorUid,
        actorRole,
        actorName,
        vendorId: order.vendorId,
        action: targetStatus === ORDER_STATUS.REFUNDED ? "order.refunded" : "order.cancelled",
        entity: "orders",
        entityId: orderId,
        before: { status: order.status, paymentStatus: order.paymentStatus },
        after: {
          status: targetStatus,
          refundAmount,
          refundPct: pct,
          refundRef
        },
        metadata: { reason }
      },
      tx
    );

    return {
      orderId,
      status: targetStatus,
      refundAmount,
      refundPct: pct,
      refundRef
    };
  });

  return result;
}

const cancelOrder = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    const ctx = await requireAuthAndEnabled(request);
    const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
    const reason =
      typeof request.data?.reason === "string" && request.data.reason.trim()
        ? request.data.reason.trim().slice(0, 200)
        : "Cancelled by student";

    if (!orderId) {
      throw new HttpsError("invalid-argument", "orderId is required.");
    }

    const db = getFirestore();
    const orderSnap = await db.collection("orders").doc(orderId).get();
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();

    const isStudentOwner =
      (ctx.user.role === ROLES.STUDENT || ctx.user.role === ROLES.FACULTY) &&
      order.userId === ctx.uid;

    if (!isStudentOwner) {
      throw new HttpsError("permission-denied", "You can only cancel your own orders.");
    }

    const studentCancellable = [
      ORDER_STATUS.AWAITING_PAYMENT,
      ORDER_STATUS.PENDING,
      ORDER_STATUS.ACCEPTED
    ];
    if (!studentCancellable.includes(order.status)) {
      throw new HttpsError(
        "failed-precondition",
        `Orders in '${order.status}' status cannot be cancelled by the student.`
      );
    }

    return processOrderRefund({
      orderId,
      targetStatus: ORDER_STATUS.CANCELLED,
      actorUid: ctx.uid,
      actorRole: ctx.user.role,
      actorName: ctx.user.name || null,
      reason
    });
  }
);

const issueRefund = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    const ctx = await requireRole(request, [ROLES.OWNER]);

    const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
    const reason =
      typeof request.data?.reason === "string" && request.data.reason.trim()
        ? request.data.reason.trim().slice(0, 240)
        : "Manual refund issued by owner";
    const hasOverride =
      request.data?.overridePct !== undefined &&
      request.data?.overridePct !== null &&
      request.data?.overridePct !== "";
    const overridePct = hasOverride ? Number(request.data.overridePct) : null;

    if (!orderId) {
      throw new HttpsError("invalid-argument", "orderId is required.");
    }
    if (hasOverride && (!Number.isFinite(overridePct) || overridePct < 0 || overridePct > 100)) {
      throw new HttpsError("invalid-argument", "overridePct must be between 0 and 100.");
    }

    return processOrderRefund({
      orderId,
      targetStatus: ORDER_STATUS.REFUNDED,
      actorUid: ctx.uid,
      actorRole: ctx.user.role,
      actorName: ctx.user.name || null,
      reason,
      overridePct
    });
  }
);

async function runAutoCancelStaleOrders(nowDate = new Date()) {
  const db = getFirestore();
  const nowIso = nowDate.toISOString();
  const staleCheckoutCutoff = new Date(nowDate.getTime() - 30 * 60 * 1000).toISOString();

  // 1. Auto-cancel pending orders past 10-minute vendor acceptance deadline
  const stalePendingSnap = await db
    .collection("orders")
    .where("status", "==", ORDER_STATUS.PENDING)
    .where("autoCancelAt", "<=", nowIso)
    .limit(50)
    .get();

  let cancelledCount = 0;
  for (const doc of stalePendingSnap.docs) {
    const order = doc.data();
    try {
      await processOrderRefund({
        orderId: order.orderId,
        targetStatus: ORDER_STATUS.CANCELLED,
        actorUid: "system-scheduler",
        actorRole: "system",
        actorName: "autoCancelStaleOrders",
        reason: "Auto-cancelled: vendor did not accept within 10 minutes",
        overridePct: 100
      });
      await db
        .collection("vendors")
        .doc(order.vendorId)
        .update({
          missedOrdersCount: FieldValue.increment(1),
          lastUpdated: nowIso
        })
        .catch(() => {});
      cancelledCount++;
    } catch (err) {
      console.warn(`autoCancelStaleOrders skipped ${order.orderId}:`, err.message);
    }
  }

  // 2. Expire abandoned awaiting_payment orders older than 30 minutes
  const staleAwaitingSnap = await db
    .collection("orders")
    .where("status", "==", ORDER_STATUS.AWAITING_PAYMENT)
    .where("createdAt", "<=", staleCheckoutCutoff)
    .limit(50)
    .get();

  let expiredCheckouts = 0;
  for (const doc of staleAwaitingSnap.docs) {
    const order = doc.data();
    try {
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(doc.ref);
        if (!fresh.exists || fresh.data().status !== ORDER_STATUS.AWAITING_PAYMENT) return;
        tx.update(doc.ref, {
          status: ORDER_STATUS.PAYMENT_FAILED,
          paymentStatus: "failed",
          failureReason: "Checkout expired without payment confirmation",
          updatedAt: nowIso,
          statusHistory: [
            ...(Array.isArray(fresh.data().statusHistory) ? fresh.data().statusHistory : []),
            {
              status: ORDER_STATUS.PAYMENT_FAILED,
              time: nowIso,
              by: "system-scheduler",
              reason: "Checkout expired"
            }
          ]
        });
        if (order.paymentId) {
          tx.update(db.collection("payments").doc(order.paymentId), {
            status: "failed",
            failureReason: "Checkout expired",
            updatedAt: nowIso
          });
        }
      });
      expiredCheckouts++;
    } catch (err) {
      console.warn(`expireAwaitingPayment skipped ${order.orderId}:`, err.message);
    }
  }

  return { cancelledCount, expiredCheckouts };
}

const autoCancelStaleOrders = onSchedule(
  {
    schedule: "every 2 minutes",
    timeZone: "Asia/Kolkata",
    secrets: [RAZORPAY_KEY_SECRET]
  },
  async () => {
    await runAutoCancelStaleOrders(new Date());
  }
);

module.exports = {
  getRefundPolicy,
  processOrderRefund,
  cancelOrder,
  issueRefund,
  runAutoCancelStaleOrders,
  autoCancelStaleOrders
};
