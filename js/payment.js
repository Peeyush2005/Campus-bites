// ============================================================
//  Kuksi / CampusBites — js/payment.js
//  Server-verified Razorpay checkout flow.
//  Emulator test modal is strictly gated to Firebase Emulator.
// ============================================================

const Payment = {
  async checkout({
    vendorId = RESTAURANT_ID,
    items,
    expectedTotalPaise = null,
    timeSlot,
    paymentMethod = "razorpay",
    userData = null
  }) {
    // 1. Create server-validated order + Razorpay order (with integer-paise guard)
    const payloadItems = items.map((i) => ({
      id: i.id,
      qty: Number(i.qty),
      expectedPricePaise: Number.isInteger(i.pricePaise) ? i.pricePaise : toPaise(i.price)
    }));
    const computedExpectedPaise = Number.isInteger(expectedTotalPaise)
      ? expectedTotalPaise
      : payloadItems.reduce((sum, i) => sum + i.expectedPricePaise * i.qty, 0);

    const orderRes = await callFunction("createPaymentOrder", {
      vendorId: vendorId || RESTAURANT_ID,
      items: payloadItems,
      expectedTotalPaise: computedExpectedPaise,
      timeSlot,
      paymentMethod
    });

    // 2. Emulator-only test gateway (unreachable in production; server also rejects outside emulator)
    if (orderRes.emulatorMode === true && isEmulatorEnvironment()) {
      return this._runEmulatorCheckout(orderRes);
    }

    // 3. Production / Razorpay Test-Key Checkout
    return this._runRazorpayCheckout(orderRes, userData);
  },

  async _runEmulatorCheckout(orderRes) {
    return new Promise((resolve, reject) => {
      const modalId = "emulator-gateway-modal";
      const oldModal = document.getElementById(modalId);
      if (oldModal) oldModal.remove();

      const bodyHtml = `
        <div style="text-align:center; padding:16px">
          <div class="badge badge-warning mb-3">EMULATOR ONLY — NOT AVAILABLE IN PRODUCTION</div>
          <div style="font-size:36px; margin-bottom:8px">💳</div>
          <h3 style="margin-bottom:6px">Razorpay Emulator Checkout</h3>
          <p style="font-size:12px; color:var(--text-muted); margin-bottom:12px">
            Order: <strong>${escapeHTML(orderRes.orderId)}</strong><br/>
            Gateway Order: <code>${escapeHTML(orderRes.razorpayOrderId)}</code>
          </p>
          <p style="font-size:32px; font-weight:800; color:var(--text-dark); margin-bottom:20px">
            ₹${orderRes.amount}
          </p>
          <button id="emu-pay-success-btn" class="btn btn-success btn-full btn-lg">
            Confirm Test Payment
          </button>
          <button id="emu-pay-fail-btn" class="btn btn-ghost btn-full mt-2" style="color:var(--error)">
            Simulate Payment Failure / Cancel
          </button>
        </div>
      `;

      document.body.insertAdjacentHTML(
        "beforeend",
        createModalHTML(modalId, "Emulator Payment Gateway", bodyHtml)
      );
      openModal(modalId);

      const successBtn = document.getElementById("emu-pay-success-btn");
      const failBtn = document.getElementById("emu-pay-fail-btn");

      successBtn.onclick = async () => {
        successBtn.disabled = true;
        failBtn.disabled = true;
        successBtn.textContent = "Verifying payment...";
        try {
          const verified = await callFunction("emulatorCompleteTestPayment", {
            orderId: orderRes.orderId
          });
          closeModal(modalId);
          resolve(verified);
        } catch (err) {
          closeModal(modalId);
          reject(err);
        }
      };

      failBtn.onclick = async () => {
        successBtn.disabled = true;
        failBtn.disabled = true;
        try {
          await callFunction("markPaymentFailed", {
            orderId: orderRes.orderId,
            reason: "Payment cancelled in emulator checkout"
          });
        } catch (_) {}
        closeModal(modalId);
        reject(new Error("Payment cancelled or failed. No token was issued."));
      };
    });
  },

  async _runRazorpayCheckout(orderRes, userData) {
    await loadScript("https://checkout.razorpay.com/v1/checkout.js");
    if (typeof window.Razorpay !== "function") {
      throw new Error("Razorpay Checkout SDK failed to load.");
    }

    return new Promise((resolve, reject) => {
      let settled = false;

      const options = {
        key: orderRes.keyId || RAZORPAY_KEY_ID,
        amount: orderRes.amountPaise,
        currency: orderRes.currency || "INR",
        order_id: orderRes.razorpayOrderId,
        name: APP_NAME,
        description: `Order ${orderRes.orderId}`,
        handler: async (response) => {
          if (settled) return;
          settled = true;
          try {
            const verified = await callFunction("verifyPayment", {
              orderId: orderRes.orderId,
              razorpayOrderId: response.razorpay_order_id,
              razorpayPaymentId: response.razorpay_payment_id,
              razorpaySignature: response.razorpay_signature
            });
            resolve(verified);
          } catch (err) {
            reject(err);
          }
        },
        prefill: {
          name: userData?.name || "",
          email: userData?.email || "",
          contact: userData?.phone || ""
        },
        theme: {
          color: "#0B3C6D"
        },
        modal: {
          ondismiss: async () => {
            if (settled) return;
            settled = true;
            try {
              await callFunction("markPaymentFailed", {
                orderId: orderRes.orderId,
                reason: "Payment dismissed by user"
              });
            } catch (_) {}
            reject(new Error("Payment cancelled. No collection token was generated."));
          }
        }
      };

      try {
        const rzp = new window.Razorpay(options);
        rzp.on("payment.failed", async (response) => {
          if (settled) return;
          settled = true;
          const reason = response?.error?.description || "Payment failed at gateway";
          try {
            await callFunction("markPaymentFailed", {
              orderId: orderRes.orderId,
              reason
            });
          } catch (_) {}
          reject(new Error(reason));
        });
        rzp.open();
      } catch (err) {
        if (!settled) {
          settled = true;
          reject(err);
        }
      }
    });
  }
};
