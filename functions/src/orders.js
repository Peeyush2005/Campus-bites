// ============================================================
//  Kuksi / CampusBites — functions/src/orders.js
//  Staff order status transitions, atomic token verification,
//  daily paper-token allocation, order completion, and shop toggle.
// ============================================================

const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");
const {
  ROLES,
  ORDER_STATUS,
  ALLOWED_ORDER_TRANSITIONS,
  TOKEN_STATUS
} = require("./constants");
const { requireStaffOrOwner, writeAuditLog } = require("./audit");
const { RAZORPAY_KEY_SECRET } = require("./razorpayClient");
const { processOrderRefund } = require("./refunds");

function getIstDateKey(date = new Date()) {
  // Format YYYYMMDD in Asia/Kolkata (IST) so daily paper-token counters reset at midnight IST
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value;
  const m = parts.find((p) => p.type === "month")?.value;
  const d = parts.find((p) => p.type === "day")?.value;
  return `${y}${m}${d}`;
}

function parseTokenInput({ code, scannedPayload }) {
  let parsedTokenId = null;
  let parsedOrderId = null;
  let parsedCode = typeof code === "string" ? code.trim() : "";
  let parsedVendorId = null;

  if (typeof scannedPayload === "string" && scannedPayload.trim()) {
    const raw = scannedPayload.trim();
    if (raw.startsWith("{")) {
      try {
        const obj = JSON.parse(raw);
        if (typeof obj.tokenId === "string") parsedTokenId = obj.tokenId.trim();
        if (typeof obj.orderId === "string") parsedOrderId = obj.orderId.trim();
        if (typeof obj.code === "string") parsedCode = obj.code.trim();
        if (typeof obj.vendorId === "string") parsedVendorId = obj.vendorId.trim();
      } catch (_) {
        throw new HttpsError("invalid-argument", "Invalid QR payload format.");
      }
    } else if (/^\d{6}$/.test(raw)) {
      parsedCode = raw;
    } else {
      parsedTokenId = raw;
    }
  }

  if (!parsedTokenId && !/^\d{6}$/.test(parsedCode)) {
    throw new HttpsError("invalid-argument", "Enter a valid 6-digit token code or scan a valid QR code.");
  }

  return {
    tokenId: parsedTokenId,
    orderId: parsedOrderId,
    code: parsedCode,
    vendorId: parsedVendorId
  };
}

const staffUpdateOrderStatus = onCall(
  { secrets: [RAZORPAY_KEY_SECRET] },
  async (request) => {
    const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
    const newStatus = typeof request.data?.newStatus === "string" ? request.data.newStatus.trim() : "";
    const reason =
      typeof request.data?.reason === "string" && request.data.reason.trim()
        ? request.data.reason.trim().slice(0, 200)
        : "Rejected by canteen staff";

    if (!orderId || !newStatus) {
      throw new HttpsError("invalid-argument", "orderId and newStatus are required.");
    }

    const staffAllowedTargets = [
      ORDER_STATUS.ACCEPTED,
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY,
      ORDER_STATUS.CANCELLED
    ];
    if (!staffAllowedTargets.includes(newStatus)) {
      throw new HttpsError(
        "invalid-argument",
        `Use verifyCollectionToken/completeOrder for '${newStatus}' or choose a valid kitchen status.`
      );
    }

    const db = getFirestore();
    const orderRef = db.collection("orders").doc(orderId);
    const initialSnap = await orderRef.get();
    if (!initialSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const initialOrder = initialSnap.data();

    const ctx = await requireStaffOrOwner(request, "orders", initialOrder.vendorId);

    // Staff rejection from pending -> cancelled triggers full refund + token invalidation
    if (newStatus === ORDER_STATUS.CANCELLED) {
      if (initialOrder.status !== ORDER_STATUS.PENDING && ctx.user.role !== ROLES.OWNER) {
        throw new HttpsError(
          "failed-precondition",
          "Staff can only reject orders that are still pending."
        );
      }
      return processOrderRefund({
        orderId,
        targetStatus: ORDER_STATUS.CANCELLED,
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        reason,
        overridePct: initialOrder.status === ORDER_STATUS.PENDING ? 100 : null
      });
    }

    const now = new Date().toISOString();

    return db.runTransaction(async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists) {
        throw new HttpsError("not-found", "Order not found.");
      }
      const order = orderSnap.data();
      const allowedNext = ALLOWED_ORDER_TRANSITIONS[order.status] || [];
      if (!allowedNext.includes(newStatus)) {
        throw new HttpsError(
          "failed-precondition",
          `Cannot transition order from '${order.status}' to '${newStatus}'.`
        );
      }

      const nextHistory = [
        ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
        { status: newStatus, time: now, by: ctx.uid }
      ];

      tx.update(orderRef, {
        status: newStatus,
        updatedAt: now,
        statusHistory: nextHistory
      });

      let msg = "";
      let icon = "🔔";
      if (newStatus === ORDER_STATUS.ACCEPTED) {
        msg = `Order ${orderId} accepted! Preparation will begin shortly.`;
        icon = "✅";
      } else if (newStatus === ORDER_STATUS.PREPARING) {
        msg = `Order ${orderId} is now being prepared!`;
        icon = "👨‍🍳";
      } else if (newStatus === ORDER_STATUS.READY) {
        msg = `Order ${orderId} is READY! Show your digital token #${order.pickupToken || ""} at the collection counter.`;
        icon = "🛍️";
      }

      if (msg) {
        tx.set(db.collection("notifications").doc(), {
          userId: order.userId,
          type: "info",
          icon,
          message: msg,
          read: false,
          relatedOrderId: orderId,
          createdAt: now
        });
      }

      await writeAuditLog(
        {
          actorUid: ctx.uid,
          actorRole: ctx.user.role,
          actorName: ctx.user.name || null,
          vendorId: order.vendorId,
          action: `order.status_${newStatus}`,
          entity: "orders",
          entityId: orderId,
          before: { status: order.status },
          after: { status: newStatus }
        },
        tx
      );

      return { orderId, status: newStatus };
    });
  }
);

const verifyCollectionToken = onCall(async (request) => {
  const parsed = parseTokenInput({
    code: request.data?.code,
    scannedPayload: request.data?.scannedPayload
  });
  const requestedVendorId =
    typeof request.data?.vendorId === "string" ? request.data.vendorId.trim() : parsed.vendorId;

  const ctx = await requireStaffOrOwner(request, "orders", requestedVendorId || null);
  const staffVendorId = ctx.user.role === ROLES.STAFF ? ctx.user.vendorId : requestedVendorId || null;

  const db = getFirestore();
  const now = new Date().toISOString();
  const dateKey = getIstDateKey();

  return db.runTransaction(async (tx) => {
    let tokenRef = null;
    let tokenSnap = null;

    if (parsed.tokenId) {
      tokenRef = db.collection("tokens").doc(parsed.tokenId);
      tokenSnap = await tx.get(tokenRef);
    } else {
      const activeCodeSnap = await tx.get(db.collection("activeTokenCodes").doc(parsed.code));
      if (activeCodeSnap.exists && activeCodeSnap.data().tokenId) {
        tokenRef = db.collection("tokens").doc(activeCodeSnap.data().tokenId);
        tokenSnap = await tx.get(tokenRef);
      } else {
        // Fallback lookup so already-verified / used / invalidated tokens return a clear error
        let q = db.collection("tokens").where("code", "==", parsed.code);
        if (staffVendorId) {
          q = q.where("vendorId", "==", staffVendorId);
        }
        const qSnap = await tx.get(q.orderBy("createdAt", "desc").limit(1));
        if (!qSnap.empty) {
          tokenSnap = qSnap.docs[0];
          tokenRef = tokenSnap.ref;
        }
      }
    }

    if (!tokenSnap || !tokenSnap.exists) {
      throw new HttpsError("not-found", "Invalid collection token. No matching token found.");
    }

    const token = tokenSnap.data();

    if (ctx.user.role === ROLES.STAFF && token.vendorId !== ctx.user.vendorId) {
      throw new HttpsError("permission-denied", "This token belongs to a different vendor.");
    }
    if (requestedVendorId && token.vendorId !== requestedVendorId) {
      throw new HttpsError("permission-denied", "Token does not belong to the selected vendor.");
    }
    if (parsed.orderId && token.orderId !== parsed.orderId) {
      throw new HttpsError("invalid-argument", "QR payload orderId mismatch.");
    }
    if (parsed.code && token.code !== parsed.code) {
      throw new HttpsError("invalid-argument", "Token code mismatch.");
    }

    if (token.status === TOKEN_STATUS.VERIFIED) {
      throw new HttpsError(
        "failed-precondition",
        `Token already verified. Paper Token #${token.paperTokenNumber || "—"} was already issued.`
      );
    }
    if (token.status === TOKEN_STATUS.USED) {
      throw new HttpsError(
        "failed-precondition",
        `Token already used. Order ${token.orderId} is already completed.`
      );
    }
    if (token.status === TOKEN_STATUS.INVALIDATED) {
      throw new HttpsError(
        "failed-precondition",
        "Token has been invalidated and cannot be used."
      );
    }
    if (token.status !== TOKEN_STATUS.ACTIVE) {
      throw new HttpsError("failed-precondition", `Token is in invalid state '${token.status}'.`);
    }

    const orderRef = db.collection("orders").doc(token.orderId);
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Linked order not found.");
    }
    const order = orderSnap.data();

    if (order.status !== ORDER_STATUS.READY) {
      throw new HttpsError(
        "failed-precondition",
        `Order ${order.orderId} is currently '${order.status}'. It must be 'ready' before verifying the token.`
      );
    }

    const counterRef = db.collection("dailyCounters").doc(`${token.vendorId}_${dateKey}`);
    const counterSnap = await tx.get(counterRef);
    const paperTokenNumber = (counterSnap.exists ? Number(counterSnap.data().seq || 0) : 0) + 1;

    tx.set(
      counterRef,
      {
        vendorId: token.vendorId,
        date: dateKey,
        seq: paperTokenNumber,
        updatedAt: now
      },
      { merge: true }
    );

    tx.update(tokenRef, {
      status: TOKEN_STATUS.VERIFIED,
      paperTokenNumber,
      verifiedAt: now,
      verifiedBy: ctx.uid,
      verifiedByName: ctx.user.name || ctx.user.email || null
    });

    const nextHistory = [
      ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
      { status: ORDER_STATUS.VERIFIED, time: now, by: ctx.uid, paperTokenNumber }
    ];

    tx.update(orderRef, {
      status: ORDER_STATUS.VERIFIED,
      paperTokenNumber,
      verifiedAt: now,
      verifiedBy: ctx.uid,
      updatedAt: now,
      statusHistory: nextHistory
    });

    tx.set(db.collection("notifications").doc(), {
      userId: order.userId,
      type: "info",
      icon: "🎫",
      message: `Token verified for ${order.orderId}! Your Paper Token is #${paperTokenNumber}. Present it at the serving counter.`,
      read: false,
      relatedOrderId: order.orderId,
      createdAt: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: token.vendorId,
        action: "token.verified",
        entity: "tokens",
        entityId: token.tokenId,
        before: { status: TOKEN_STATUS.ACTIVE, orderStatus: order.status },
        after: {
          status: TOKEN_STATUS.VERIFIED,
          orderStatus: ORDER_STATUS.VERIFIED,
          paperTokenNumber
        },
        metadata: { orderId: order.orderId, code: token.code }
      },
      tx
    );

    return {
      orderId: order.orderId,
      tokenId: token.tokenId,
      code: token.code,
      vendorId: token.vendorId,
      vendorName: order.vendorName,
      paperTokenNumber,
      items: order.items || [],
      totalAmount: order.totalAmount,
      userName: order.userName || "",
      verifiedAt: now
    };
  });
});

const completeOrder = onCall(async (request) => {
  const orderId = typeof request.data?.orderId === "string" ? request.data.orderId.trim() : "";
  if (!orderId) {
    throw new HttpsError("invalid-argument", "orderId is required.");
  }

  const db = getFirestore();
  const orderRef = db.collection("orders").doc(orderId);
  const initialSnap = await orderRef.get();
  if (!initialSnap.exists) {
    throw new HttpsError("not-found", "Order not found.");
  }
  const initialOrder = initialSnap.data();

  const ctx = await requireStaffOrOwner(request, "orders", initialOrder.vendorId);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const orderSnap = await tx.get(orderRef);
    if (!orderSnap.exists) {
      throw new HttpsError("not-found", "Order not found.");
    }
    const order = orderSnap.data();

    if (order.status !== ORDER_STATUS.VERIFIED) {
      throw new HttpsError(
        "failed-precondition",
        `Order ${orderId} is '${order.status}'. Digital token must be verified before completing handover.`
      );
    }

    let tokenRef = null;
    let tokenSnap = null;
    let activeCodeRef = null;
    let activeCodeSnap = null;

    if (order.tokenId) {
      tokenRef = db.collection("tokens").doc(order.tokenId);
      tokenSnap = await tx.get(tokenRef);
      if (tokenSnap.exists && tokenSnap.data().code) {
        activeCodeRef = db.collection("activeTokenCodes").doc(tokenSnap.data().code);
        activeCodeSnap = await tx.get(activeCodeRef);
      }
    }

    if (tokenSnap && tokenSnap.exists && tokenSnap.data().status !== TOKEN_STATUS.VERIFIED) {
      throw new HttpsError(
        "failed-precondition",
        `Token is '${tokenSnap.data().status}' and cannot be completed.`
      );
    }

    const nextHistory = [
      ...(Array.isArray(order.statusHistory) ? order.statusHistory : []),
      { status: ORDER_STATUS.COMPLETED, time: now, by: ctx.uid }
    ];

    tx.update(orderRef, {
      status: ORDER_STATUS.COMPLETED,
      completedAt: now,
      completedBy: ctx.uid,
      updatedAt: now,
      statusHistory: nextHistory
    });

    if (tokenRef && tokenSnap && tokenSnap.exists) {
      tx.update(tokenRef, {
        status: TOKEN_STATUS.USED,
        usedAt: now,
        invalidatedAt: now,
        completedBy: ctx.uid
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

    tx.set(db.collection("notifications").doc(), {
      userId: order.userId,
      type: "success",
      icon: "🎉",
      message: `Order ${orderId} completed! Enjoy your meal.`,
      read: false,
      relatedOrderId: orderId,
      createdAt: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: order.vendorId,
        action: "order.completed",
        entity: "orders",
        entityId: orderId,
        before: { status: ORDER_STATUS.VERIFIED },
        after: {
          status: ORDER_STATUS.COMPLETED,
          tokenStatus: TOKEN_STATUS.USED,
          paperTokenNumber: order.paperTokenNumber || null
        }
      },
      tx
    );

    return {
      orderId,
      status: ORDER_STATUS.COMPLETED,
      tokenId: order.tokenId || null,
      tokenStatus: TOKEN_STATUS.USED
    };
  });
});

const staffToggleVendorOpen = onCall(async (request) => {
  const vendorId = typeof request.data?.vendorId === "string" ? request.data.vendorId.trim() : "";
  const isOpen = request.data?.isOpen;
  const closedReason =
    typeof request.data?.closedReason === "string" ? request.data.closedReason.trim().slice(0, 160) : null;
  const reopenTime =
    typeof request.data?.reopenTime === "string" ? request.data.reopenTime.trim().slice(0, 40) : null;

  if (!vendorId || typeof isOpen !== "boolean") {
    throw new HttpsError("invalid-argument", "vendorId and boolean isOpen are required.");
  }

  const ctx = await requireStaffOrOwner(request, "orders", vendorId);
  const db = getFirestore();
  const vendorRef = db.collection("vendors").doc(vendorId);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(vendorRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Vendor not found.");
    }
    const prev = snap.data();

    tx.update(vendorRef, {
      isOpen,
      closedReason: isOpen ? null : closedReason,
      reopenTime: isOpen ? null : reopenTime,
      lastUpdated: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId,
        action: isOpen ? "vendor.opened" : "vendor.closed",
        entity: "vendors",
        entityId: vendorId,
        before: { isOpen: Boolean(prev.isOpen) },
        after: { isOpen, closedReason: isOpen ? null : closedReason, reopenTime: isOpen ? null : reopenTime }
      },
      tx
    );

    return { vendorId, isOpen };
  });
});

module.exports = {
  staffUpdateOrderStatus,
  verifyCollectionToken,
  completeOrder,
  staffToggleVendorOpen
};
