// ============================================================
//  Kuksi / CampusBites — js/student.js
//  Student & Faculty SPA Router, Live Listeners, Active Tokens,
//  Menu Browsing, and Order History.
// ============================================================

const STUDENT_APP = {
  currentRoute: "home",
  viewContainer: null,
  activeVendorId: null,
  historyFilter: "all",
  orders: [],
  tokens: [],
  _unsubOrders: null,
  _unsubTokens: null,
  _session: null,

  async init() {
    this.viewContainer = document.getElementById("student-view");
    if (!this.viewContainer) return;

    const role = window.location.pathname.includes("faculty.html") ? ROLES.FACULTY : ROLES.STUDENT;
    const session = await protectRoute(role);
    if (!session) return;
    this._session = session;

    const user = await DB.getUser(session.userId);
    const nameEl = document.getElementById("sidebar-user-name");
    if (nameEl) {
      nameEl.textContent = user?.name || (role === ROLES.FACULTY ? "Faculty" : "Student");
    }
    const avatarEl = document.getElementById("sidebar-avatar");
    if (avatarEl && user?.name) {
      avatarEl.textContent = user.name.charAt(0).toUpperCase();
    }

    const roleLabel = document.querySelector(".user-role");
    if (roleLabel) roleLabel.textContent = role.charAt(0).toUpperCase() + role.slice(1);

    document.querySelectorAll("[data-route]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        const route = el.getAttribute("data-route");
        this.navigate(route);
        document.getElementById("sidebar")?.classList.remove("open");
        document.getElementById("sidebar-overlay")?.classList.remove("active");
      });
    });

    document.getElementById("logout-btn")?.addEventListener("click", () => {
      this.cleanupListeners();
      performLogout();
    });

    this.startRealtimeListeners(session.userId);
    await this.navigate("home");
  },

  startRealtimeListeners(userId) {
    this.cleanupListeners();
    this._unsubOrders = listenToUserOrders(userId, (orders) => {
      this.orders = orders;
      if (this.currentRoute === "orders" || this.currentRoute === "tokens") {
        this.refreshCurrentViewSilently();
      }
    });
    this._unsubTokens = listenToUserTokens(userId, (tokens) => {
      this.tokens = tokens;
      this.updateActiveTokenBadge();
      if (this.currentRoute === "orders" || this.currentRoute === "tokens") {
        this.refreshCurrentViewSilently();
      }
    });
  },

  cleanupListeners() {
    if (typeof this._unsubOrders === "function") {
      this._unsubOrders();
      this._unsubOrders = null;
    }
    if (typeof this._unsubTokens === "function") {
      this._unsubTokens();
      this._unsubTokens = null;
    }
  },

  updateActiveTokenBadge() {
    const activeCount = this.tokens.filter(
      (t) => t.status === TOKEN_STATUS.ACTIVE || t.status === TOKEN_STATUS.VERIFIED
    ).length;
    document.querySelectorAll(".active-token-badge").forEach((el) => {
      el.textContent = activeCount;
      el.style.display = activeCount > 0 ? "inline-flex" : "none";
    });
  },

  async refreshCurrentViewSilently() {
    if (!this.viewContainer) return;
    try {
      let html = "";
      if (this.currentRoute === "tokens") html = await this.renderTokens();
      else if (this.currentRoute === "orders") html = await this.renderOrders();
      else return;

      this.viewContainer.innerHTML = html;
      initScrollReveal();
      await this.renderQRCodes();
    } catch (err) {
      console.warn("Silent refresh failed:", err.message);
    }
  },

  async navigate(route, params = {}) {
    this.currentRoute = route;
    if (params.vendorId) this.activeVendorId = params.vendorId;

    document.querySelectorAll("[data-route]").forEach((el) => {
      if (el.getAttribute("data-route") === route) el.classList.add("active");
      else el.classList.remove("active");
    });

    this.viewContainer.innerHTML = `<div style="text-align:center; padding:100px; opacity:0.5"><span class="loader-spinner" style="display:inline-block"></span></div>`;

    let html = "";
    try {
      switch (route) {
        case "home":
          html = await this.renderHome();
          break;
        case "menu":
          html = await this.renderMenu();
          break;
        case "tokens":
          html = await this.renderTokens();
          break;
        case "orders":
          html = await this.renderOrders();
          break;
        case "profile":
          html = await this.renderProfile();
          break;
        default:
          html = await this.renderHome();
          break;
      }
      this.viewContainer.innerHTML = html;
      initScrollReveal();

      if (route === "menu") this.bindMenuSearch();
      if (route === "profile") this.bindProfileTabs();
      if (route === "orders" || route === "tokens") await this.renderQRCodes();
    } catch (e) {
      console.error(e);
      this.viewContainer.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div><h3>Oops!</h3><p>Could not load the page. Please try again.</p></div>`;
    }
  },

  async renderPage() {
    await this.navigate(this.currentRoute, { vendorId: this.activeVendorId });
  },

  async renderQRCodes() {
    const containers = document.querySelectorAll(".qr-code-wrap[data-qr-payload]");
    if (!containers.length) return;

    try {
      if (typeof window.QRCode === "undefined") {
        await loadScript("https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js");
      }
      containers.forEach((el) => {
        const payload = el.getAttribute("data-qr-payload");
        if (!payload) return;
        el.innerHTML = "";
        new window.QRCode(el, {
          text: payload,
          width: 156,
          height: 156,
          colorDark: "#0B3C6D",
          colorLight: "#FFFFFF",
          correctLevel: window.QRCode.CorrectLevel.M
        });
      });
    } catch (err) {
      console.warn("QR library failed to load:", err.message);
      containers.forEach((el) => {
        const payload = el.getAttribute("data-qr-payload") || "";
        el.innerHTML = `<div style="padding:10px; border:1px dashed var(--border-dark); border-radius:8px; font-size:11px; word-break:break-all;">QR Payload: <code>${escapeHTML(payload)}</code></div>`;
      });
    }
  },

  // ─── HOME View ───────────────────────────────────────────────
  async renderHome() {
    const vendors = await DB.getVendors();
    vendors.sort((a, b) => {
      if (a.isOpen === b.isOpen) return (a.distanceNum || 0) - (b.distanceNum || 0);
      return a.isOpen ? -1 : 1;
    });

    return `
      <div class="page-header" data-reveal>
        <h1 class="page-title">Campus Vendors</h1>
        <p class="page-subtitle">Browse daily menus, check availability, and pre-order</p>
      </div>

      <div class="vendors-grid">
        ${vendors
          .map((v) => {
            const crowd = getCrowdLevel(v.orderCount || 0);
            return `
            <a href="#" onclick="STUDENT_APP.navigate('menu', {vendorId:'${escapeHTML(v.vendorId)}'}); return false;" class="vendor-card" data-reveal>
              <div class="vendor-card-cover" style="background:${escapeHTML(v.coverColor || "#0B3C6D")}; color:#fff; display:flex; align-items:center; justify-content:center; overflow:hidden; position:relative;">
                ${
                  v.logo
                    ? `<img src="${escapeHTML(v.logo)}" alt="${escapeHTML(v.name)}" style="width:100%; height:100%; object-fit:contain; padding:10px; position:absolute; z-index:2; background:${escapeHTML(v.coverColor || "#0B3C6D")}" onerror="this.style.opacity='0';" />`
                    : ""
                }
                <span style="font-size:48px; position:relative; z-index:1">${escapeHTML(v.emoji || "🏪")}</span>
                ${!v.isOpen ? `<div class="closed-banner" style="z-index:3">CLOSED</div>` : ""}
              </div>
              <div class="vendor-card-body">
                <h3 class="vendor-card-name">${escapeHTML(v.name)}</h3>
                <p class="vendor-card-type truncate">${escapeHTML(v.type)}</p>
                <div class="vendor-meta">
                  <div class="vendor-meta-item">📍 ${escapeHTML(v.distance)}</div>
                  <div class="vendor-meta-item">⏱ ${escapeHTML(v.prepTime)}</div>
                </div>
                <div class="flex justify-between items-center mt-4">
                  <div class="vendor-rating">
                    <span class="star">★</span> ${Number(v.rating || 0).toFixed(1)} <span style="font-weight:400;color:var(--text-light);font-size:12px">(${Number(v.reviewCount || 0)})</span>
                  </div>
                  ${
                    v.isOpen
                      ? `<div class="badge" style="background:${crowd.color}; color:${crowd.text}">Crowd: ${crowd.label}</div>`
                      : `<div class="badge badge-error">Closed Now</div>`
                  }
                </div>
              </div>
            </a>
          `;
          })
          .join("")}
      </div>
    `;
  },

  // ─── MENU View ───────────────────────────────────────────────
  async renderMenu() {
    if (!this.activeVendorId) return this.renderHome();

    const vendor = await DB.getVendor(this.activeVendorId);
    if (!vendor) return this.renderHome();

    const items = await DB.getMenuItems(this.activeVendorId);
    const menuMap = {};
    items.forEach((i) => {
      if (!menuMap[i.category]) menuMap[i.category] = [];
      menuMap[i.category].push(i);
    });

    const categories = Array.isArray(vendor.categories) && vendor.categories.length
      ? vendor.categories
      : Object.keys(menuMap);
    // Include any extra categories added dynamically
    Object.keys(menuMap).forEach((cat) => {
      if (!categories.includes(cat)) categories.push(cat);
    });

    const isClosed = !vendor.isOpen;

    return `
      <div class="page-header flex justify-between items-start" data-reveal style="flex-wrap:wrap; gap:16px">
        <div>
          <button class="btn btn-ghost btn-sm mb-2" onclick="STUDENT_APP.navigate('home')">← Back to Vendors</button>
          <div style="display:flex;align-items:center;gap:12px">
             <div style="font-size:32px; width:48px; height:48px; display:flex; align-items:center; justify-content:center; background:${escapeHTML(vendor.coverColor || "#0B3C6D")}; border-radius:8px; overflow:hidden;">
                ${vendor.logo ? `<img src="${escapeHTML(vendor.logo)}" alt="${escapeHTML(vendor.name)}" style="width:80%; height:80%; object-fit:contain" />` : escapeHTML(vendor.emoji || "🏪")}
             </div>
             <div>
                <h1 class="page-title" style="margin-bottom:0">${escapeHTML(vendor.name)} ${isClosed ? `<span class="badge badge-error ml-2" style="font-size:12px;vertical-align:middle">CLOSED</span>` : ""}</h1>
                <p class="page-subtitle">${escapeHTML(vendor.type)} • 📍 ${escapeHTML(vendor.distance)} • ⭐️ ${Number(vendor.rating || 0).toFixed(1)}</p>
             </div>
          </div>
        </div>

        <div class="search-bar" style="max-width:300px">
          <span class="search-icon">🔍</span>
          <input type="text" id="menu-search" placeholder="Search menu..." />
        </div>
      </div>

      ${
        isClosed
          ? `
        <div class="active-order-banner" style="background:var(--error-bg);color:var(--error);margin-bottom:24px" data-reveal>
          <h3 style="margin-bottom:4px">This shop is currently closed.</h3>
          <p style="font-size:14px">You can browse the menu, but ordering is disabled right now.</p>
        </div>
      `
          : ""
      }

      <div class="category-tabs" data-reveal>
        ${categories
          .filter((c) => (menuMap[c] || []).length > 0)
          .map(
            (c, i) => `
          <div class="tab-btn ${i === 0 ? "active" : ""}" onclick="document.querySelectorAll('.tab-btn').forEach(b=>b.classList.remove('active')); this.classList.add('active'); document.getElementById('cat-${c.replace(/[^a-zA-Z0-9]/g, "")}')?.scrollIntoView({behavior:'smooth', block:'start'})">${escapeHTML(c)}</div>
        `
          )
          .join("")}
      </div>

      <div id="menu-lists">
        ${categories
          .map((cat) => {
            const catItems = menuMap[cat] || [];
            if (catItems.length === 0) return "";
            return `
            <div class="category-section" id="cat-${cat.replace(/[^a-zA-Z0-9]/g, "")}" data-reveal>
              <h3 class="category-title">${escapeHTML(cat)} <span class="category-count">${catItems.length}</span></h3>
              <div class="menu-grid">
                ${catItems
                  .map((item) => {
                    const canOrder = item.available === true && !isClosed;
                    const itemPayload = JSON.stringify({
                      id: item.id,
                      name: item.name,
                      price: item.price,
                      emoji: item.emoji || "🍽️"
                    }).replace(/'/g, "&#39;");
                    return `
                  <div class="menu-item-card ${!canOrder ? "unavailable" : ""}" data-search-item>
                    ${!item.available && !isClosed ? `<div class="oos-badge">Sold Out</div>` : ""}
                    <div class="menu-item-emoji">${escapeHTML(item.emoji || "🍽️")}</div>
                    <div class="menu-item-info">
                      <h4 class="menu-item-name">${escapeHTML(item.name)}</h4>
                      <p class="menu-item-category">${escapeHTML(item.category)}</p>
                      <div class="menu-item-price">₹${Number(item.price)}</div>
                    </div>
                    ${
                      canOrder
                        ? `<button class="qty-btn" style="align-self:center" aria-label="Add ${escapeHTML(item.name)} to cart" onclick='Cart.add(${itemPayload}, "${escapeHTML(vendor.vendorId)}", "${escapeHTML(vendor.name)}")'>+</button>`
                        : `<span class="badge badge-error" style="align-self:center">${isClosed ? "Closed" : "Unavailable"}</span>`
                    }
                  </div>
                `;
                  })
                  .join("")}
              </div>
            </div>
          `;
          })
          .join("")}
      </div>
    `;
  },

  bindMenuSearch() {
    const input = document.getElementById("menu-search");
    if (!input) return;
    input.addEventListener("input", (e) => {
      const txt = e.target.value.toLowerCase();
      document.querySelectorAll("[data-search-item]").forEach((el) => {
        const name = el.querySelector(".menu-item-name").textContent.toLowerCase();
        el.style.display = name.includes(txt) ? "" : "none";
      });
      document.querySelectorAll(".category-section").forEach((sec) => {
        const hasVisible = Array.from(sec.querySelectorAll("[data-search-item]")).some(
          (el) => el.style.display !== "none"
        );
        sec.style.display = hasVisible ? "" : "none";
      });
    });
  },

  // ─── ACTIVE TOKENS View ──────────────────────────────────────
  async renderTokens() {
    const session = this._session || getSession();
    const [orders, tokens] = await Promise.all([
      this.orders.length ? Promise.resolve(this.orders) : DB.getUserOrders(session.userId),
      this.tokens.length ? Promise.resolve(this.tokens) : DB.getUserTokens(session.userId)
    ]);
    this.orders = orders;
    this.tokens = tokens;
    this.updateActiveTokenBadge();

    const activeTokens = tokens.filter(
      (t) => t.status === TOKEN_STATUS.ACTIVE || t.status === TOKEN_STATUS.VERIFIED
    );
    const orderById = new Map(orders.map((o) => [o.orderId, o]));

    let html = `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Active Tokens</h1>
          <p class="page-subtitle">Valid collection tokens issued after confirmed payment</p>
        </div>
        <button class="btn btn-outline btn-sm" onclick="STUDENT_APP.navigate('orders')">View Order History</button>
      </div>
    `;

    if (activeTokens.length === 0) {
      html += `
        <div class="empty-state" data-reveal>
          <div class="empty-icon">🎫</div>
          <h3>No active tokens</h3>
          <p>Collection tokens appear here once your payment is confirmed, and are removed automatically after order completion or cancellation.</p>
          <button class="btn btn-primary mt-3" onclick="STUDENT_APP.navigate('home')">Browse Menu</button>
        </div>
      `;
      return html;
    }

    html += `<div class="grid-2" data-reveal>`;
    for (const tok of activeTokens) {
      const order = orderById.get(tok.orderId);
      if (!order) continue;
      html += OrderPipeline.renderActiveTracker(order, tok);
    }
    html += `</div>`;
    return html;
  },

  // ─── ORDERS & HISTORY View ───────────────────────────────────
  async renderOrders() {
    const session = this._session || getSession();
    const [orders, tokens] = await Promise.all([
      this.orders.length ? Promise.resolve(this.orders) : DB.getUserOrders(session.userId),
      this.tokens.length ? Promise.resolve(this.tokens) : DB.getUserTokens(session.userId)
    ]);
    this.orders = orders;
    this.tokens = tokens;
    this.updateActiveTokenBadge();

    const tokenByOrderId = new Map(tokens.map((t) => [t.orderId, t]));
    const activeOrders = orders.filter((o) => ACTIVE_ORDER_STATUSES.includes(o.status));
    const pastOrders = orders.filter((o) => !ACTIVE_ORDER_STATUSES.includes(o.status));

    for (const o of activeOrders) {
      if (o.status !== ORDER_STATUS.READY && o.status !== ORDER_STATUS.VERIFIED) {
        o._qPos = QueueManager.getQueuePosition(o);
        o._qWait = await QueueManager.getWaitTimeStr(o.vendorId, o._qPos);
      }
    }

    let html = `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">My Orders</h1>
          <p class="page-subtitle">Live order tracking and complete order history</p>
        </div>
        <button class="btn btn-accent btn-sm" onclick="STUDENT_APP.navigate('tokens')">🎫 Active Tokens</button>
      </div>
    `;

    if (activeOrders.length > 0) {
      html += `<h3 class="mb-4" data-reveal>Active Orders</h3>`;
      for (const o of activeOrders) {
        const tok = tokenByOrderId.get(o.orderId) || null;
        html += `<div data-reveal>${OrderPipeline.renderActiveTracker(o, tok)}</div>`;
        if (o.status !== ORDER_STATUS.READY && o.status !== ORDER_STATUS.VERIFIED && o.status !== ORDER_STATUS.PENDING) {
          html += `<div class="queue-badge mb-6" data-reveal>🧍 Queue #${o._qPos} (${escapeHTML(o._qWait)})</div>`;
        }
      }
    } else {
      html += `
        <div class="empty-state mb-8" data-reveal style="padding:32px 20px">
          <div class="empty-icon text-muted">🍽️</div>
          <h3>No active orders</h3>
          <button class="btn btn-primary mt-3" onclick="STUDENT_APP.navigate('home')">Browse Vendors</button>
        </div>
      `;
    }

    html += `<hr class="divider" data-reveal><div class="flex justify-between items-center mt-6 mb-4" style="flex-wrap:wrap; gap:12px" data-reveal>
      <h3>Order History</h3>
      <div class="category-tabs" style="padding-bottom:0">
        ${[
          { id: "all", label: "All" },
          { id: ORDER_STATUS.COMPLETED, label: "Completed" },
          { id: ORDER_STATUS.CANCELLED, label: "Cancelled / Refunded" },
          { id: ORDER_STATUS.PAYMENT_FAILED, label: "Payment Failed" }
        ]
          .map(
            (f) =>
              `<button class="tab-btn ${this.historyFilter === f.id ? "active" : ""}" onclick="STUDENT_APP.setHistoryFilter('${f.id}')">${f.label}</button>`
          )
          .join("")}
      </div>
    </div>`;

    const filteredPast = pastOrders.filter((o) => {
      if (this.historyFilter === "all") return true;
      if (this.historyFilter === ORDER_STATUS.CANCELLED) {
        return o.status === ORDER_STATUS.CANCELLED || o.status === ORDER_STATUS.REFUNDED;
      }
      return o.status === this.historyFilter;
    });

    if (filteredPast.length === 0) {
      html += `<div class="empty-state" data-reveal><p>No orders in this history view yet.</p></div>`;
      return html;
    }

    for (const o of filteredPast) {
      const canReview = o.status === ORDER_STATUS.COMPLETED && !Reviews.hasReviewed(session.userId, o.id);
      html += `
        <div class="history-card" data-reveal>
          <div class="history-header">
            <div>
              <div class="history-title">${escapeHTML(o.vendorEmoji || "🏪")} ${escapeHTML(o.vendorName)}</div>
              <div class="history-date">${formatDateTime(o.createdAt)} • ${escapeHTML(o.orderId)}</div>
            </div>
            ${statusBadgeHTML(o.status)}
          </div>

          <div class="history-items">
            ${(o.items || []).map((i) => `${Number(i.qty)}x ${escapeHTML(i.name)}`).join(", ")}
          </div>

          ${
            o.transactionRef
              ? `<div style="font-size:12px; color:var(--text-muted); margin-bottom:8px">Payment Ref: <code>${escapeHTML(o.transactionRef)}</code></div>`
              : ""
          }
          ${
            o.refundAmount > 0
              ? `<div style="font-size:12px; color:var(--info); margin-bottom:8px">Refunded: ₹${Number(o.refundAmount)} (${Number(o.refundPct || 0)}%)${o.refundRef ? ` • Ref: <code>${escapeHTML(o.refundRef)}</code>` : ""}</div>`
              : ""
          }

          <div class="history-footer">
            <div class="history-total">₹${Number(o.totalAmount)}</div>
            ${o.paperTokenNumber ? `<span class="badge badge-primary">Paper Token #${escapeHTML(o.paperTokenNumber)}</span>` : ""}
          </div>

          <div class="history-actions">
            <button class="btn btn-outline btn-sm" onclick="STUDENT_APP.reorder('${escapeHTML(o.id)}')">Order Again</button>
            ${
              o.status === ORDER_STATUS.COMPLETED
                ? `<button class="btn btn-ghost btn-sm" onclick="InvoiceGenerator.downloadPDF('${escapeHTML(o.id)}')">📄 Invoice</button>`
                : ""
            }
            ${
              canReview
                ? `<button class="btn btn-accent btn-sm" onclick="Reviews.openReviewModal('${escapeHTML(o.id)}','${escapeHTML(o.vendorId)}','${escapeHTML(o.vendorName)}')">⭐ Rate &amp; Review</button>`
                : ""
            }
          </div>
        </div>
      `;
    }

    return html;
  },

  setHistoryFilter(filter) {
    this.historyFilter = filter;
    this.refreshCurrentViewSilently();
  },

  async reorder(orderId) {
    const o = await DB.getOrder(orderId);
    if (!o) return;
    const v = await DB.getVendor(o.vendorId);
    if (!v || !v.isOpen) {
      return showToast("This vendor is currently closed. Cannot reorder.", "error");
    }

    const menuItems = await DB.getMenuItems(o.vendorId);
    const menuById = new Map(menuItems.map((m) => [m.id, m]));

    const availableItems = [];
    const unavailableNames = [];
    for (const item of o.items || []) {
      const fresh = menuById.get(item.id);
      if (fresh && fresh.available === true) {
        availableItems.push({ fresh, qty: item.qty });
      } else {
        unavailableNames.push(item.name);
      }
    }

    if (availableItems.length === 0) {
      return showToast("None of the items from this order are currently available.", "error");
    }

    Cart.clear();
    for (const entry of availableItems) {
      await Cart.add(
        {
          id: entry.fresh.id,
          name: entry.fresh.name,
          price: entry.fresh.price,
          emoji: entry.fresh.emoji || "🍽️"
        },
        o.vendorId,
        v.name,
        entry.qty
      );
    }

    if (unavailableNames.length > 0) {
      showToast(`Skipped sold-out items: ${unavailableNames.join(", ")}`, "warning", 4500);
    } else {
      showToast("Reordered! Proceed to cart to checkout.", "success");
    }
    Cart.openPanel();
  },

  // ─── PROFILE View ──────────────────────────────────────────────
  async renderProfile() {
    const session = this._session || getSession();
    const user = await DB.getUser(session.userId);
    const allO = await DB.getUserOrders(user.uid);
    const invoiceO = allO.filter((o) => o.status === ORDER_STATUS.COMPLETED);

    let invHtml = invoiceO
      .map(
        (o) => `
      <div class="invoice-item">
         <div class="invoice-item-info">
            <h4>${escapeHTML(o.vendorName)}</h4>
            <p>${formatDate(o.createdAt)} • ₹${Number(o.totalAmount)} • ${escapeHTML(o.orderId)}</p>
         </div>
         <button class="btn btn-outline btn-icon" onclick="InvoiceGenerator.downloadPDF('${escapeHTML(o.id)}')" aria-label="Download">⬇️</button>
      </div>
    `
      )
      .join("");

    if (!invHtml) {
      invHtml = `<div class="empty-state"><p>No invoices available yet. Complete an order first!</p></div>`;
    }

    return `
      <div class="page-header" data-reveal>
        <h1 class="page-title">My Profile</h1>
      </div>

      <div class="profile-header flex justify-between items-center" data-reveal>
        <div class="flex items-center" style="gap:var(--space-6)">
          <div class="profile-avatar" style="cursor:pointer; position:relative" onclick="STUDENT_APP.openEditProfileModal()" title="Edit Profile">
             <div style="position:absolute; bottom:-4px; right:-4px; background:var(--accent); color:var(--white); border-radius:50%; width:24px; height:24px; display:flex; align-items:center; justify-content:center; border:2px solid var(--body-bg); font-size:12px;">✏️</div>
             ${escapeHTML((user.name || "U").charAt(0).toUpperCase())}
          </div>
          <div class="profile-info">
            <div class="flex items-center gap-2">
              <h2>${escapeHTML(user.name)}</h2>
              <button class="btn btn-ghost btn-sm" onclick="STUDENT_APP.openEditProfileModal()" style="padding:4px; font-size:14px; min-width:auto; border:none;" title="Edit Profile">✏️</button>
            </div>
            <p>${escapeHTML(user.email)} • ${escapeHTML(user.phone || "No phone")}</p>
            <div style="display:flex; gap:12px; font-size:12px; margin-top:4px; color:var(--text-light); flex-wrap:wrap">
              <span class="coin-badge">🪙 ${Number(user.coins || 0)} Coins</span>
              ${user.gender ? `<span>${user.gender === "male" ? "👨" : user.gender === "female" ? "👩" : "🧑"} ${escapeHTML(capitalize(user.gender))}</span>` : ""}
              ${user.dob ? `<span>🎂 ${formatDate(user.dob)}</span>` : ""}
            </div>
          </div>
        </div>
        <button class="btn btn-outline" style="border-color:var(--error); color:var(--error); min-width:auto; padding:6px 12px;" onclick="performLogout()">
          🚪 Log Out
        </button>
      </div>

      <div class="profile-tabs" data-reveal>
        <div class="profile-tab active" data-tab="invoices">My Invoices</div>
      </div>

      <div id="tab-invoices" class="tab-content active">
        <h3 class="mb-4">Past Invoices</h3>
        ${invHtml}
      </div>

      <div style="margin-top: 40px; padding-top: 20px; border-top: 1px solid var(--border-light); text-align: center; font-size: 12px; color: var(--text-muted);" data-reveal>
         <a href="#" onclick="openLegalModal('privacy'); return false;" style="color: var(--text-muted); text-decoration: none; margin-right: 16px;">Privacy Policy</a>
         <a href="#" onclick="openLegalModal('terms'); return false;" style="color: var(--text-muted); text-decoration: none;">Terms of Service</a>
      </div>
    `;
  },

  bindProfileTabs() {
    const tabs = document.querySelectorAll(".profile-tab");
    tabs.forEach((t) => {
      t.addEventListener("click", () => {
        tabs.forEach((x) => x.classList.remove("active"));
        t.classList.add("active");
        document.querySelectorAll(".tab-content").forEach((c) => c.classList.remove("active"));
        document.getElementById(`tab-${t.getAttribute("data-tab")}`)?.classList.add("active");
      });
    });
  },

  async openEditProfileModal() {
    const session = this._session || getSession();
    const user = await DB.getUser(session.userId);

    let modal = document.getElementById("edit-profile-modal");
    if (!modal) {
      modal = document.createElement("div");
      modal.id = "edit-profile-modal";
      modal.className = "modal-overlay";
      modal.style.display = "none";
      modal.onclick = (e) => {
        if (e.target === modal) closeModal("edit-profile-modal");
      };
      document.body.appendChild(modal);
    }

    modal.innerHTML = `
      <div class="modal-box animate-slideUp">
        <div class="modal-header">
          <h3 class="modal-title">Edit Profile</h3>
          <button class="modal-close" onclick="closeModal('edit-profile-modal')">✕</button>
        </div>
        <div class="modal-body">
          <form id="edit-profile-form">
            <div class="form-group">
              <label class="form-label">Name</label>
              <input type="text" id="ep-name" class="form-input" value="${escapeHTML(user.name || "")}" required />
            </div>
            <div class="form-group">
              <label class="form-label">Email</label>
              <input type="email" id="ep-email" class="form-input" value="${escapeHTML(user.email || "")}" readonly title="Email cannot be changed here" />
            </div>
            <div class="form-group">
              <label class="form-label">Phone Number</label>
              <input type="tel" id="ep-phone" class="form-input" value="${escapeHTML(user.phone || "")}" required />
            </div>
            <div class="form-group">
              <label class="form-label">Gender</label>
              <select id="ep-gender" class="form-input">
                <option value="">Select Gender</option>
                <option value="male" ${user.gender === "male" ? "selected" : ""}>Male</option>
                <option value="female" ${user.gender === "female" ? "selected" : ""}>Female</option>
                <option value="other" ${user.gender === "other" ? "selected" : ""}>Other</option>
              </select>
            </div>
            <div class="form-group">
              <label class="form-label">Date of Birth</label>
              <input type="date" id="ep-dob" class="form-input" value="${escapeHTML(user.dob || "")}" />
            </div>
            <button type="submit" class="btn btn-primary" style="width:100%; margin-top:16px;">Save Changes</button>
          </form>
        </div>
      </div>
    `;

    openModal("edit-profile-modal");

    document.getElementById("edit-profile-form").onsubmit = async (e) => {
      e.preventDefault();
      const btn = e.target.querySelector('button[type="submit"]');
      const prevText = btn.textContent;
      btn.innerHTML = '<span class="loader-spinner" style="width:20px;height:20px;border-width:2px;display:inline-block"></span>';
      btn.disabled = true;

      const name = document.getElementById("ep-name").value.trim();
      const phone = document.getElementById("ep-phone").value.trim();
      const gender = document.getElementById("ep-gender").value;
      const dob = document.getElementById("ep-dob").value;

      try {
        await DB.updateUserProfile(session.userId, { name, phone, gender, dob });
        showToast("Profile updated successfully", "success");
        closeModal("edit-profile-modal");

        session.name = name;
        saveSession(session, true);
        STUDENT_APP.renderPage();

        const sbName = document.getElementById("sidebar-user-name");
        if (sbName) sbName.textContent = name;
        const sbAva = document.getElementById("sidebar-avatar");
        if (sbAva) sbAva.textContent = name.charAt(0).toUpperCase();
      } catch (err) {
        console.error(err);
        showToast("Error updating profile", "error");
        btn.innerHTML = prevText;
        btn.disabled = false;
      }
    };
  }
};

document.addEventListener("DOMContentLoaded", () => STUDENT_APP.init());
