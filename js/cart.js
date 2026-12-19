// ============================================================
//  Kuksi / CampusBites — js/cart.js
//  Shopping cart state management & checkout panel rendering
// ============================================================

const Cart = {
  items: [],
  vendorId: null,
  vendorName: "",

  init() {
    this.load();
    this.bindPanel();
  },

  load() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(CART_KEY));
      if (saved && Array.isArray(saved.items) && saved.items.length > 0) {
        this.items = saved.items;
        this.vendorId = saved.vendorId;
        this.vendorName = saved.vendorName;
      }
    } catch (e) {
      console.error("Could not load cart");
    }
    this.updateBadge();
  },

  save() {
    if (this.items.length === 0) {
      sessionStorage.removeItem(CART_KEY);
      this.vendorId = null;
      this.vendorName = "";
    } else {
      sessionStorage.setItem(
        CART_KEY,
        JSON.stringify({
          vendorId: this.vendorId,
          vendorName: this.vendorName,
          items: this.items
        })
      );
    }
    this.updateBadge();

    const panel = document.getElementById("cart-panel");
    if (panel && panel.classList.contains("open")) {
      this.render();
    }
  },

  async add(item, vendorId, vendorName, qty = 1) {
    if (this.vendorId && this.vendorId !== vendorId) {
      const reset = confirm(
        `Your cart contains items from ${this.vendorName}. Clear it to add items from ${vendorName}?`
      );
      if (reset) this.clear();
      else return false;
    }

    this.vendorId = vendorId;
    this.vendorName = vendorName;

    const existing = this.items.find((i) => i.id === item.id);
    if (existing) {
      existing.qty += qty;
    } else {
      this.items.push({ ...item, qty });
    }

    this.save();
    showToast(`Added ${item.name} to cart`, "success", 2000);

    if (this.items.length === 1) this.openPanel();
    return true;
  },

  updateQty(itemId, delta) {
    const item = this.items.find((i) => i.id === itemId);
    if (!item) return;

    item.qty += delta;
    if (item.qty <= 0) {
      this.items = this.items.filter((i) => i.id !== itemId);
    }
    this.save();
  },

  clear() {
    this.items = [];
    this.save();
  },

  getTotal() {
    return this.items.reduce((sum, item) => sum + Number(item.price) * Number(item.qty), 0);
  },

  updateBadge() {
    const badges = document.querySelectorAll(".cart-badge");
    const count = this.items.reduce((c, i) => c + i.qty, 0);
    badges.forEach((b) => {
      b.textContent = count;
      b.style.display = count > 0 ? "flex" : "none";
    });
  },

  bindPanel() {
    const triggers = document.querySelectorAll("[data-cart-toggle]");
    triggers.forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.preventDefault();
        this.openPanel();
      })
    );

    const closeBtn = document.getElementById("cart-close");
    if (closeBtn) closeBtn.addEventListener("click", () => this.closePanel());

    const overlay = document.getElementById("cart-overlay");
    if (overlay) overlay.addEventListener("click", () => this.closePanel());
  },

  openPanel() {
    this.render();
    document.getElementById("cart-panel")?.classList.add("open");
    document.getElementById("cart-overlay")?.classList.add("open");
    document.body.style.overflow = "hidden";
  },

  closePanel() {
    document.getElementById("cart-panel")?.classList.remove("open");
    document.getElementById("cart-overlay")?.classList.remove("open");
    document.body.style.overflow = "";
  },

  render() {
    const bodyEl = document.getElementById("cart-items");
    const footerEl = document.getElementById("cart-footer");
    if (!bodyEl || !footerEl) return;

    if (this.items.length === 0) {
      bodyEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">🛒</div>
          <h3>Your cart is empty</h3>
          <p>Browse campus outlets and add your favourite meals.</p>
          <button class="btn btn-primary mt-4" onclick="Cart.closePanel(); STUDENT_APP.navigate('home')">Browse Vendors</button>
        </div>
      `;
      footerEl.style.display = "none";
      return;
    }

    footerEl.style.display = "block";

    let html = `<div class="cart-vendor-banner">Ordering from: <strong>${escapeHTML(this.vendorName)}</strong></div>`;

    html += this.items
      .map(
        (i) => `
      <div class="cart-item">
        <div class="cart-item-emoji">${escapeHTML(i.emoji || "🍽️")}</div>
        <div class="cart-item-info">
          <div class="cart-item-name truncate">${escapeHTML(i.name)}</div>
          <div class="cart-item-price">₹${Number(i.price)}</div>
        </div>
        <div class="qty-control" style="margin-top:0">
          <button class="qty-btn" style="width:24px;height:24px;font-size:14px" onclick="Cart.updateQty('${escapeHTML(i.id)}', -1)" aria-label="Decrease quantity">−</button>
          <span class="qty-count" style="font-size:14px;min-width:20px">${Number(i.qty)}</span>
          <button class="qty-btn" style="width:24px;height:24px;font-size:14px" onclick="Cart.updateQty('${escapeHTML(i.id)}', 1)" aria-label="Increase quantity">+</button>
        </div>
      </div>
    `
      )
      .join("");

    bodyEl.innerHTML = html;

    const total = this.getTotal();
    const coinsPreview = Math.floor(total / COIN_RATE);
    const generatedSlots = generateTimeSlots().slice(0, 5);
    const timeSlots = generatedSlots.length > 0 ? generatedSlots : ["ASAP (Next Slot)"];

    if (!window._selectedSlot || !timeSlots.includes(window._selectedSlot)) {
      window._selectedSlot = timeSlots[0];
    }
    window._selectedPayMethod = "razorpay";

    footerEl.innerHTML = `
      <div class="cart-summary-row"><span>Subtotal:</span> <span>₹${total}</span></div>
      <div class="cart-summary-row"><span>Reward Coins (on confirmation):</span> <span>+${coinsPreview} 🪙</span></div>
      <div class="cart-summary-total"><span>Total to Pay:</span> <span>₹${total}</span></div>

      <div class="time-slot-picker">
        <label style="font-size:12px;font-weight:600">Select Pickup Time:</label>
        <div class="time-slot-grid" id="checkout-slots">
          ${timeSlots
            .map(
              (s) => `
            <div class="time-slot-btn ${window._selectedSlot === s ? "active" : ""}" onclick="document.querySelectorAll('.time-slot-btn').forEach(b=>b.classList.remove('active')); this.classList.add('active'); window._selectedSlot='${escapeHTML(s)}'">${escapeHTML(s)}</div>
          `
            )
            .join("")}
        </div>
      </div>

      <div class="payment-method-picker">
        <label style="font-size:12px;font-weight:600">Payment Gateway:</label>
        <div class="payment-methods">
          <div class="pay-btn active" onclick="selectPayMethod(this, 'razorpay')">
            <span class="pay-icon">💳</span> Razorpay (UPI / Card / Netbanking)
          </div>
        </div>
      </div>

      <button id="checkout-btn" class="btn btn-primary btn-full btn-lg mt-4" style="font-size:16px" onclick="processCheckout()">
        Pay &amp; Place Order • ₹${total}
      </button>
    `;
  }
};

window.selectPayMethod = (el, method) => {
  document.querySelectorAll(".pay-btn").forEach((b) => b.classList.remove("active"));
  el.classList.add("active");
  window._selectedPayMethod = method;
};

document.addEventListener("DOMContentLoaded", () => Cart.init());
