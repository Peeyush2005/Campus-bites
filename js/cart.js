// ============================================================
//  Kuksi — js/cart.js
//  Single-restaurant shopping cart with live menu reconciliation
//  (integer paise pricing, unavailable/archived & price-change guards)
// ============================================================

const Cart = {
  items: [],
  restaurantOpen: true,
  restaurantName: RESTAURANT_NAME,

  init() {
    this.load();
    this.bindPanel();
  },

  load() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(CART_KEY));
      if (saved && Array.isArray(saved.items) && saved.items.length > 0) {
        const savedId = saved.restaurantId || saved.vendorId || RESTAURANT_ID;
        if (savedId === RESTAURANT_ID) {
          this.items = saved.items
            .filter((i) => i && i.id && Number(i.qty) > 0)
            .map((i) => {
              const pricePaise = Number.isInteger(i.pricePaise)
                ? i.pricePaise
                : toPaise(i.price);
              return {
                id: i.id,
                name: i.name || "",
                price: pricePaise / 100,
                pricePaise,
                qty: Math.min(50, Math.max(1, Math.floor(Number(i.qty) || 1))),
                emoji: i.emoji || "🍽️",
                photoUrl: i.photoUrl || null,
                schedule: i.schedule || null,
                unavailable: i.unavailable === true,
                unavailableReason: i.unavailableReason || "",
                priceChanged: i.priceChanged === true,
                previousPricePaise: Number.isInteger(i.previousPricePaise)
                  ? i.previousPricePaise
                  : null
              };
            });
        } else {
          sessionStorage.removeItem(CART_KEY);
          this.items = [];
        }
      }
    } catch (e) {
      console.error("Could not load cart");
      this.items = [];
    }
    this.updateBadge();
  },

  save() {
    if (this.items.length === 0) {
      sessionStorage.removeItem(CART_KEY);
    } else {
      sessionStorage.setItem(
        CART_KEY,
        JSON.stringify({
          restaurantId: RESTAURANT_ID,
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

  async add(item, qty = 1, options = {}) {
    if (!item || !item.id) return false;
    if (this.restaurantOpen === false && !options.allowWhenClosed) {
      showToast(`${this.restaurantName} is currently closed.`, "error");
      return false;
    }
    if (item.available === false || item.archived === true) {
      showToast(`${item.name} is currently unavailable.`, "error");
      return false;
    }
    if (!isMenuItemWithinSchedule(item)) {
      const win = formatScheduleWindow(item.schedule);
      showToast(
        `${item.name} is only available ${win || "during scheduled hours"}.`,
        "warning"
      );
      return false;
    }

    const addQty = Math.max(1, Math.floor(Number(qty) || 1));
    const pricePaise = toPaise(item.price);
    const prevPaise = Number.isInteger(options.previousPricePaise)
      ? options.previousPricePaise
      : null;
    const priceChanged = prevPaise !== null && prevPaise !== pricePaise;

    const existing = this.items.find((i) => i.id === item.id);
    if (existing) {
      const nextQty = existing.qty + addQty;
      if (nextQty > 50) {
        showToast("Maximum quantity per item is 50.", "warning");
        existing.qty = 50;
      } else {
        existing.qty = nextQty;
      }
      existing.name = item.name;
      existing.emoji = item.emoji || "🍽️";
      existing.photoUrl = item.photoUrl || null;
      existing.schedule = item.schedule || null;
      existing.unavailable = false;
      existing.unavailableReason = "";
      if (existing.pricePaise !== pricePaise) {
        if (!existing.priceChanged) existing.previousPricePaise = existing.pricePaise;
        existing.price = pricePaise / 100;
        existing.pricePaise = pricePaise;
        existing.priceChanged = true;
      }
    } else {
      this.items.push({
        id: item.id,
        name: item.name,
        price: pricePaise / 100,
        pricePaise,
        qty: Math.min(50, addQty),
        emoji: item.emoji || "🍽️",
        photoUrl: item.photoUrl || null,
        schedule: item.schedule || null,
        unavailable: false,
        unavailableReason: "",
        priceChanged,
        previousPricePaise: priceChanged ? prevPaise : null
      });
    }

    this.save();
    if (!options.silent) {
      showToast(`Added ${item.name} to cart`, "success", 2000);
    }

    if (options.autoOpen !== false && this.items.length === 1) {
      this.openPanel();
    }
    return true;
  },

  updateQty(itemId, delta) {
    const item = this.items.find((i) => i.id === itemId);
    if (!item) return;
    if (delta > 0 && item.unavailable) return;

    const nextQty = item.qty + delta;
    if (nextQty > 50) {
      showToast("Maximum quantity per item is 50.", "warning");
      return;
    }
    item.qty = nextQty;
    if (item.qty <= 0) {
      this.items = this.items.filter((i) => i.id !== itemId);
    }
    this.save();
  },

  removeItem(itemId) {
    this.items = this.items.filter((i) => i.id !== itemId);
    this.save();
  },

  removeUnavailableItems() {
    const before = this.items.length;
    this.items = this.items.filter((i) => !i.unavailable);
    if (this.items.length !== before) {
      this.save();
      showToast("Removed unavailable items from your cart.", "info", 2500);
    }
  },

  clear() {
    this.items = [];
    this.save();
  },

  getTotalPaise() {
    return this.items.reduce(
      (sum, item) => sum + Number(item.pricePaise || toPaise(item.price)) * Number(item.qty),
      0
    );
  },

  getTotal() {
    return this.getTotalPaise() / 100;
  },

  hasUnavailableItems() {
    return this.items.some((i) => i.unavailable === true);
  },

  hasUnacknowledgedPriceChange() {
    return this.items.some((i) => i.priceChanged === true && !i.unavailable);
  },

  acknowledgePriceChanges() {
    this.items.forEach((i) => {
      i.priceChanged = false;
      i.previousPricePaise = null;
    });
    this.save();
    showToast("Updated prices confirmed. Press Pay & Place Order to proceed.", "info", 3000);
  },

  reconcileWithMenu(menuItems, restaurant = null) {
    if (restaurant) {
      const wasOpen = this.restaurantOpen;
      this.restaurantOpen = restaurant.isOpen === true;
      this.restaurantName = restaurant.name || RESTAURANT_NAME;
      if (wasOpen !== this.restaurantOpen) {
        const panel = document.getElementById("cart-panel");
        if (panel && panel.classList.contains("open")) {
          this.render();
        }
      }
    }

    if (this.items.length === 0) {
      return { changed: false, unavailableCount: 0, priceChangedCount: 0, newlyUnavailable: [], newlyPriceChanged: [] };
    }

    const menuById = new Map((menuItems || []).map((m) => [m.id, m]));
    let changed = false;
    const newlyUnavailable = [];
    const newlyPriceChanged = [];

    for (const cartItem of this.items) {
      const fresh = menuById.get(cartItem.id);

      if (!fresh || fresh.archived === true) {
        if (!cartItem.unavailable || cartItem.unavailableReason !== "No longer available") {
          cartItem.unavailable = true;
          cartItem.unavailableReason = "No longer available";
          cartItem.priceChanged = false;
          changed = true;
          newlyUnavailable.push(cartItem.name);
        }
        continue;
      }

      if (fresh.available !== true) {
        if (!cartItem.unavailable || cartItem.unavailableReason !== "Sold out") {
          cartItem.unavailable = true;
          cartItem.unavailableReason = "Sold out";
          changed = true;
          newlyUnavailable.push(cartItem.name);
        }
      } else if (!isMenuItemWithinSchedule(fresh)) {
        const reason = `Available ${formatScheduleWindow(fresh.schedule)}`;
        if (!cartItem.unavailable || cartItem.unavailableReason !== reason) {
          cartItem.unavailable = true;
          cartItem.unavailableReason = reason;
          changed = true;
          newlyUnavailable.push(cartItem.name);
        }
      } else if (cartItem.unavailable) {
        cartItem.unavailable = false;
        cartItem.unavailableReason = "";
        changed = true;
      }

      if (cartItem.name !== fresh.name) {
        cartItem.name = fresh.name;
        changed = true;
      }
      const nextEmoji = fresh.emoji || "🍽️";
      if (cartItem.emoji !== nextEmoji) {
        cartItem.emoji = nextEmoji;
        changed = true;
      }
      const nextPhoto = fresh.photoUrl || null;
      if (cartItem.photoUrl !== nextPhoto) {
        cartItem.photoUrl = nextPhoto;
        changed = true;
      }
      cartItem.schedule = fresh.schedule || null;

      const freshPaise = toPaise(fresh.price);
      const currentPaise = Number.isInteger(cartItem.pricePaise)
        ? cartItem.pricePaise
        : toPaise(cartItem.price);

      if (freshPaise !== currentPaise) {
        if (!cartItem.priceChanged) {
          cartItem.previousPricePaise = currentPaise;
        }
        cartItem.price = freshPaise / 100;
        cartItem.pricePaise = freshPaise;
        if (!cartItem.unavailable) {
          cartItem.priceChanged = true;
          newlyPriceChanged.push({
            name: cartItem.name,
            from: cartItem.previousPricePaise,
            to: freshPaise
          });
        }
        changed = true;
      }
    }

    if (changed) {
      this.save();
    }

    return {
      changed,
      unavailableCount: this.items.filter((i) => i.unavailable).length,
      priceChangedCount: this.items.filter((i) => i.priceChanged && !i.unavailable).length,
      newlyUnavailable,
      newlyPriceChanged
    };
  },

  applyServerMenuChanged(details) {
    const changedItems = Array.isArray(details?.changedItems) ? details.changedItems : [];
    for (const entry of changedItems) {
      const cartItem = this.items.find((i) => i.id === entry.id);
      if (!cartItem) continue;

      if (entry.reason === "archived") {
        cartItem.unavailable = true;
        cartItem.unavailableReason = "No longer available";
        cartItem.priceChanged = false;
      } else if (entry.reason === "unavailable") {
        cartItem.unavailable = true;
        cartItem.unavailableReason = "Sold out";
      } else if (entry.reason === "out_of_stock") {
        cartItem.unavailable = true;
        cartItem.unavailableReason = "Out of stock";
      } else if (entry.reason === "outside_schedule") {
        const win = formatScheduleWindow(entry.schedule);
        cartItem.unavailable = true;
        cartItem.unavailableReason = win ? `Available ${win}` : "Outside serving hours";
      } else if (entry.reason === "price_changed" && Number.isInteger(entry.currentPricePaise)) {
        if (!cartItem.priceChanged) {
          cartItem.previousPricePaise = Number.isInteger(entry.expectedPricePaise)
            ? entry.expectedPricePaise
            : cartItem.pricePaise;
        }
        cartItem.price = entry.currentPricePaise / 100;
        cartItem.pricePaise = entry.currentPricePaise;
        cartItem.priceChanged = true;
      }
    }
    this.save();
    this.openPanel();
  },

  updateBadge() {
    const badges = document.querySelectorAll(".cart-badge");
    const count = this.items.reduce((c, i) => c + Number(i.qty || 0), 0);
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
          <p>Browse the ${escapeHTML(this.restaurantName)} menu and add your favourite items.</p>
          <button class="btn btn-primary mt-4" onclick="Cart.closePanel(); STUDENT_APP.navigate('home')">Browse Menu</button>
        </div>
      `;
      footerEl.style.display = "none";
      return;
    }

    footerEl.style.display = "block";

    const hasUnavailable = this.hasUnavailableItems();
    const hasPriceChange = this.hasUnacknowledgedPriceChange();
    const isClosed = this.restaurantOpen === false;

    let html = `<div class="cart-restaurant-banner">Ordering from: <strong>${escapeHTML(this.restaurantName)}</strong></div>`;

    if (isClosed) {
      html += `
        <div class="cart-alert cart-alert-error" role="alert">
          <strong>${escapeHTML(this.restaurantName)} is currently closed.</strong>
          <div>Ordering is paused until the restaurant reopens.</div>
        </div>
      `;
    }

    if (hasUnavailable) {
      html += `
        <div class="cart-alert cart-alert-error" role="alert">
          <div><strong>Some items are no longer available.</strong> Remove them before placing your order.</div>
          <button class="btn btn-sm btn-outline mt-2" style="border-color:var(--error);color:var(--error)" onclick="Cart.removeUnavailableItems()">Remove unavailable items</button>
        </div>
      `;
    }

    if (hasPriceChange) {
      html += `
        <div class="cart-alert cart-alert-warning" role="alert">
          <strong>Price updated.</strong> Please review the updated prices below and confirm before paying.
        </div>
      `;
    }

    html += this.items
      .map((i) => {
        const linePaise = Number(i.pricePaise || toPaise(i.price)) * Number(i.qty);
        const priceChangeText =
          i.priceChanged && !i.unavailable && Number.isInteger(i.previousPricePaise)
            ? `<div class="cart-item-notice">Price changed: ${formatPaise(i.previousPricePaise)} → ${formatPaise(i.pricePaise)}</div>`
            : "";
        const unavailText = i.unavailable
          ? `<div class="cart-item-unavailable-label">${escapeHTML(i.unavailableReason || "No longer available")}</div>`
          : "";
        const thumb = i.photoUrl
          ? `<img src="${escapeHTML(i.photoUrl)}" alt="${escapeHTML(i.name)}" class="cart-item-photo" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="cart-item-emoji-fallback" style="display:none">${escapeHTML(i.emoji || "🍽️")}</span>`
          : `<span>${escapeHTML(i.emoji || "🍽️")}</span>`;
        const safeId = escapeHTML(i.id);

        return `
      <div class="cart-item ${i.unavailable ? "cart-item-unavailable" : ""} ${i.priceChanged && !i.unavailable ? "cart-item-price-changed" : ""}" data-cart-item-id="${safeId}">
        <div class="cart-item-emoji">${thumb}</div>
        <div class="cart-item-info">
          <div class="cart-item-name truncate">${escapeHTML(i.name)}</div>
          <div class="cart-item-price">${formatPaise(i.pricePaise)} <span class="cart-item-line-total">(${formatPaise(linePaise)})</span></div>
          ${priceChangeText}
          ${unavailText}
        </div>
        ${
          i.unavailable
            ? `<button class="btn btn-sm btn-outline" style="border-color:var(--error);color:var(--error);padding:4px 8px;font-size:12px" onclick="Cart.removeItem('${safeId}')" aria-label="Remove ${escapeHTML(i.name)}">Remove</button>`
            : `<div class="qty-control" style="margin-top:0">
                <button class="qty-btn" style="width:24px;height:24px;font-size:14px" onclick="Cart.updateQty('${safeId}', -1)" aria-label="Decrease quantity">−</button>
                <span class="qty-count" style="font-size:14px;min-width:20px">${Number(i.qty)}</span>
                <button class="qty-btn" style="width:24px;height:24px;font-size:14px" onclick="Cart.updateQty('${safeId}', 1)" aria-label="Increase quantity">+</button>
              </div>`
        }
      </div>
    `;
      })
      .join("");

    bodyEl.innerHTML = html;

    const totalPaise = this.getTotalPaise();
    const totalStr = formatPaise(totalPaise);
    const coinsPreview = Math.floor(totalPaise / 100 / COIN_RATE);
    const generatedSlots = generateTimeSlots().slice(0, 5);
    const timeSlots = generatedSlots.length > 0 ? generatedSlots : ["ASAP (Next Slot)"];

    if (!window._selectedSlot || !timeSlots.includes(window._selectedSlot)) {
      window._selectedSlot = timeSlots[0];
    }
    window._selectedPayMethod = "razorpay";

    let checkoutBtnHtml = "";
    if (isClosed) {
      checkoutBtnHtml = `<button id="checkout-btn" class="btn btn-primary btn-full btn-lg mt-4" style="font-size:15px" disabled>${escapeHTML(this.restaurantName)} is closed</button>`;
    } else if (hasUnavailable) {
      checkoutBtnHtml = `<button id="checkout-btn" class="btn btn-primary btn-full btn-lg mt-4" style="font-size:15px" disabled>Remove unavailable items to continue</button>`;
    } else if (hasPriceChange) {
      checkoutBtnHtml = `<button id="checkout-btn" class="btn btn-accent btn-full btn-lg mt-4" style="font-size:15px" onclick="Cart.acknowledgePriceChanges()">Confirm Updated Total • ${totalStr}</button>`;
    } else {
      checkoutBtnHtml = `<button id="checkout-btn" class="btn btn-primary btn-full btn-lg mt-4" style="font-size:16px" onclick="processCheckout()">Pay &amp; Place Order • ${totalStr}</button>`;
    }

    footerEl.innerHTML = `
      <div class="cart-summary-row"><span>Subtotal:</span> <span>${totalStr}</span></div>
      <div class="cart-summary-row"><span>Reward Coins (on confirmation):</span> <span>+${coinsPreview} 🪙</span></div>
      <div class="cart-summary-total"><span>Total to Pay:</span> <span>${totalStr}</span></div>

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

      ${checkoutBtnHtml}
    `;
  }
};

window.selectPayMethod = (el, method) => {
  document.querySelectorAll(".pay-btn").forEach((b) => b.classList.remove("active"));
  el.classList.add("active");
  window._selectedPayMethod = method;
};

document.addEventListener("DOMContentLoaded", () => Cart.init());
