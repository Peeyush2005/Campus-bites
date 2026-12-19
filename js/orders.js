// ============================================================
//  Kuksi / CampusBites — js/orders.js
//  Server-backed checkout, live order tracker, QR token display,
//  and policy-driven cancellation.
//  Students can NEVER mark orders completed or generate tokens.
// ============================================================

window.processCheckout = async () => {
  const btn = document.getElementById("checkout-btn");
  if (!btn || btn.disabled) return;

  const session = getSession();
  if (!session) return showToast("Session expired, please login.", "error");

  if (!window._selectedSlot) {
    return showToast("Please select a pickup time slot.", "error");
  }

  if (Cart.items.length === 0) {
    return showToast("Your cart is empty. Add items before ordering.", "error");
  }

  const vendorId = Cart.vendorId;
  const total = Cart.getTotal();
  const method = window._selectedPayMethod || "razorpay";

  btn.disabled = true;
  btn.innerHTML = `<span class="loader-spinner" style="width:20px;height:20px;border-width:2px;display:inline-block"></span> Processing...`;

  try {
    const vendorInfo = await DB.getVendor(vendorId);
    if (!vendorInfo || !vendorInfo.isOpen) {
      throw new Error("This vendor is currently closed. Please try again later.");
    }

    const currentMenuItems = await DB.getMenuItems(vendorId);
    const allAvailable = Cart.items.every((cartItem) => {
      const freshItem = currentMenuItems.find((m) => m.id === cartItem.id);
      return freshItem && freshItem.available === true;
    });
    if (!allAvailable) {
      throw new Error("Some items in your cart are no longer available.");
    }

    const user = await DB.getUser(session.userId);
    const result = await Payment.checkout({
      vendorId,
      items: Cart.items,
      timeSlot: window._selectedSlot,
      paymentMethod: method,
      userData: user
    });

    showToast(
      `Payment confirmed! Digital token #${result.tokenCode} issued.`,
      "success",
      4500
    );

    Cart.clear();
    Cart.closePanel();

    if (typeof STUDENT_APP !== "undefined") {
      STUDENT_APP.navigate("tokens");
    }
  } catch (err) {
    console.error("Checkout error:", err);
    showToast(err.message || "Payment could not be processed. Please retry.", "error");
    btn.disabled = false;
    btn.innerHTML = `Pay &amp; Place Order • ₹${total}`;
  }
};

// ─── Order Render & Pipeline Helpers ──────────────────────────
const OrderPipeline = {
  renderActiveTracker(order, tokenDoc = null) {
    if (!order) return "";

    const steps = [
      ORDER_STATUS.PENDING,
      ORDER_STATUS.ACCEPTED,
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY,
      ORDER_STATUS.VERIFIED,
      ORDER_STATUS.COMPLETED
    ];
    const labels = {
      pending: "Paid",
      accepted: "Accepted",
      preparing: "Cooking",
      ready: "Ready!",
      verified: "Paper Token",
      completed: "Completed"
    };
    const icons = {
      pending: "📨",
      accepted: "✅",
      preparing: "👨‍🍳",
      ready: "🛍️",
      verified: "🎫",
      completed: "🎉"
    };

    const currentIdx = steps.indexOf(order.status);
    const tokenCode = tokenDoc?.code || order.pickupToken;
    const qrPayload = tokenDoc?.qrPayload || order.qrPayload;
    const tokenStatus = tokenDoc?.status || (order.status === ORDER_STATUS.VERIFIED ? TOKEN_STATUS.VERIFIED : TOKEN_STATUS.ACTIVE);
    const paperToken = tokenDoc?.paperTokenNumber || order.paperTokenNumber;

    const canCancel =
      order.status === ORDER_STATUS.PENDING || order.status === ORDER_STATUS.ACCEPTED;

    return `
      <div class="active-order-banner">
        <div class="active-order-header">
          <div>
            <div class="active-order-id">${escapeHTML(order.orderId)}</div>
            <div class="active-order-vendor">${escapeHTML(order.vendorEmoji || "🏪")} ${escapeHTML(order.vendorName)}</div>
            <div style="font-size:12px; opacity:0.85; margin-top:2px">
              ${(order.items || []).map((i) => `${Number(i.qty)}x ${escapeHTML(i.name)}`).join(", ")} • <strong>₹${Number(order.totalAmount)}</strong>
            </div>
          </div>
          ${
            order.status === ORDER_STATUS.PENDING && order.autoCancelAt
              ? `<div class="countdown-badge outline">
                   ⏱ Auto-cancel in: <span class="auto-cancel-timer" data-time="${escapeHTML(order.autoCancelAt)}"></span>
                 </div>`
              : order.status === ORDER_STATUS.READY
              ? `<div class="badge badge-success" style="font-size:13px; padding:6px 12px">Ready at Collection Counter!</div>`
              : order.status === ORDER_STATUS.VERIFIED
              ? `<div class="badge badge-accent" style="font-size:13px; padding:6px 12px">Paper Token #${escapeHTML(paperToken || "—")}</div>`
              : `<div class="countdown-badge">Slot: ${escapeHTML(order.timeSlot)}</div>`
          }
        </div>

        <div class="order-progress">
          ${steps
            .map((st, i) => {
              const isDone = i < currentIdx;
              const isActive = i === currentIdx;
              const cls = isActive ? "active" : isDone ? "done" : "";
              const timeObj = (order.statusHistory || []).find((h) => h.status === st);
              const timeLabel = timeObj
                ? new Date(timeObj.time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                : "";

              return `
                <div class="progress-step ${cls}">
                  <div class="step-dot">${isDone ? "✓" : isActive ? icons[st] : ""}</div>
                  <div class="step-label">${labels[st]}</div>
                  <div class="step-time">${timeLabel}</div>
                </div>
              `;
            })
            .join("")}
        </div>

        ${
          tokenCode && tokenStatus === TOKEN_STATUS.ACTIVE && order.status !== ORDER_STATUS.VERIFIED
            ? `
          <div class="pickup-token-box animate-slideUp" style="margin-top:16px; background:var(--white); color:var(--text-dark)">
            <div class="token-label" style="color:var(--text-muted)">Digital Collection Token</div>
            <div class="token-value">${escapeHTML(tokenCode)}</div>
            ${
              qrPayload
                ? `<div class="qr-code-wrap" data-qr-payload="${escapeHTML(qrPayload)}" style="display:flex; justify-content:center; margin:12px auto;"></div>`
                : ""
            }
            <div class="token-instruction" style="color:var(--text-body)">
              ${
                order.status === ORDER_STATUS.READY
                  ? "Show this QR code or token number at the collection counter to receive your paper token."
                  : "Token issued after payment confirmation. Present at the collection counter once your order is Ready."
              }
            </div>
            ${
              order.transactionRef
                ? `<div style="font-size:11px; color:var(--text-muted); margin-top:8px">Payment Ref: <code>${escapeHTML(order.transactionRef)}</code></div>`
                : ""
            }
          </div>
        `
            : ""
        }

        ${
          order.status === ORDER_STATUS.VERIFIED
            ? `
          <div class="pickup-token-box animate-slideUp" style="margin-top:16px; background:var(--white); color:var(--text-dark)">
            <div class="token-label" style="color:var(--text-muted)">Serving Counter Paper Token</div>
            <div class="token-value" style="color:var(--primary)">#${escapeHTML(paperToken || "—")}</div>
            <div class="token-instruction" style="color:var(--text-body)">
              Digital token verified. Present your physical paper token <strong>#${escapeHTML(paperToken || "—")}</strong> at the serving counter. Staff will mark your order completed upon handover.
            </div>
          </div>
        `
            : ""
        }

        ${
          canCancel
            ? `<button class="btn btn-outline mt-4" style="color:#fff; border-color:rgba(255,255,255,0.4)" onclick="OrderPipeline.cancelOrder('${escapeHTML(order.orderId)}', '${escapeHTML(order.status)}')">Cancel Order</button>`
            : ""
        }
      </div>
    `;
  },

  async cancelOrder(orderId, currentStatus) {
    const policy = await DB.getRefundPolicy();
    const refundInfo = getRefundInfo(currentStatus, policy);
    const order = await DB.getOrder(orderId);
    if (!order) return showToast("Order not found.", "error");

    const refundAmt = Math.floor(order.totalAmount * (refundInfo.pct / 100));
    const policyNote = policy.unapprovedDefault ? `\n(${policy.notice})` : "";
    const confirmMsg = `Cancel order ${order.orderId}? You will receive ${refundInfo.label}: ${formatCurrency(refundAmt)}.${policyNote}`;
    if (!confirm(confirmMsg)) return;

    try {
      const res = await callFunction("cancelOrder", {
        orderId: order.orderId,
        reason: "Cancelled by student"
      });
      if (res.refundAmount > 0) {
        showToast(`Order cancelled. Refund of ₹${res.refundAmount} initiated.`, "success");
      } else {
        showToast("Order cancelled.", "info");
      }
    } catch (err) {
      console.error("Cancel order failed:", err);
      showToast(err.message || "Could not cancel order.", "error");
    }
  }
};

// ─── Visual Auto-Cancel Countdown (display only; server executes auto-cancel) ─
setInterval(() => {
  const timers = document.querySelectorAll(".auto-cancel-timer");
  timers.forEach((el) => {
    const ms = new Date(el.dataset.time).getTime() - Date.now();
    if (ms <= 0) {
      el.textContent = "00:00 (Awaiting server auto-cancel...)";
      el.parentElement?.classList.add("danger");
    } else {
      const m = Math.floor(ms / 60000);
      const s = Math.floor((ms % 60000) / 1000);
      el.textContent = `${m}:${String(s).padStart(2, "0")}`;
      if (m < 2) el.parentElement?.classList.add("danger");
    }
  });
}, 1000);
