// ============================================================
//  Kuksi — js/admin.js
//  Role-based Staff Operations Portal (single-restaurant):
//   - Permission-gated navigation (orders, menu, inventory)
//   - Real-time order queue & status transitions
//   - QR + manual token verification -> daily paper token
//   - Order completion (invalidates token)
//   - Menu management (staff: availability & non-price edits;
//     owner: full control incl. price & archive)
// ============================================================

const ADMIN_APP = {
  currentRoute: "dashboard",
  activeVendorId: RESTAURANT_ID,
  activeFilter: ORDER_STATUS.PENDING,
  session: null,
  features: FEATURES,
  orders: [],
  menuItems: [],
  inventoryItems: [],
  inventoryLedger: [],
  invFilters: { itemId: "all", staffUid: "all", date: "" },
  vendor: null,
  lastVerifyResult: null,
  lastVerifyError: null,
  chartInstances: {},
  _unsubOrders: null,
  _unsubInvItems: null,
  _unsubInvLedger: null,
  _qrScanner: null,

  hasPerm(perm) {
    if (!this.session) return false;
    if (this.session.role === ROLES.OWNER) return true;
    return Boolean(this.session.permissions && this.session.permissions[perm] === true);
  },

  async init() {
    const session = await protectRoute([ROLES.STAFF, ROLES.OWNER]);
    if (!session) return;
    this.session = session;
    this.features = await DB.getFeatures();
    this.activeVendorId = RESTAURANT_ID;

    if (session.role === ROLES.OWNER) {
      this.renderOwnerLink();
    } else if (session.vendorId !== RESTAURANT_ID) {
      const vCont = document.getElementById("admin-view");
      if (vCont) {
        vCont.innerHTML = `<div class="empty-state"><div class="empty-icon">🔒</div><h3>Account Needs Rebinding</h3><p>This staff account is not linked to ${escapeHTML(RESTAURANT_NAME)}. Please ask the owner to update your permissions in the Owner Console.</p></div>`;
      }
      showToast(`Staff account is not assigned to ${RESTAURANT_NAME}.`, "error");
      return;
    }

    this.applyPermissionGates();
    await this.loadVendorHeader();

    document.querySelectorAll("[data-route]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        this.navigate(el.getAttribute("data-route"));
        document.getElementById("sidebar")?.classList.remove("open");
        document.getElementById("sidebar-overlay")?.classList.remove("active");
      });
    });

    document.getElementById("logout-btn")?.addEventListener("click", () => {
      this.cleanup();
      performLogout();
    });

    this.startRealtimeOrders();
    if (this.hasPerm("inventory")) {
      this.startRealtimeInventory();
    }
    await this.navigate("dashboard");
  },

  applyPermissionGates() {
    document.querySelectorAll("[data-perm]").forEach((el) => {
      const perm = el.getAttribute("data-perm");
      if (!this.hasPerm(perm)) {
        el.classList.add("hidden");
      } else {
        el.classList.remove("hidden");
      }
    });

    const roleEl = document.getElementById("sidebar-staff-role");
    if (roleEl) {
      roleEl.textContent =
        this.session.role === ROLES.OWNER ? "Owner (All Access)" : "Canteen Staff";
    }
  },

  renderOwnerLink() {
    const wrap = document.getElementById("owner-console-link");
    if (!wrap) return;
    wrap.classList.remove("hidden");
    wrap.innerHTML = `<a href="owner.html" class="btn btn-accent btn-sm">Owner Console</a>`;
  },

  async loadVendorHeader() {
    const v = await DB.getVendor(this.activeVendorId);
    this.vendor = v;
    const nameEl = document.getElementById("sidebar-vendor-name");
    if (nameEl) nameEl.textContent = v?.name || this.session?.name || "Staff";

    const emojiCont = document.getElementById("sidebar-vendor-emoji");
    if (emojiCont) {
      if (v?.logo) {
        emojiCont.innerHTML = `<img src="${escapeHTML(v.logo)}" alt="Logo" style="width:100%; height:100%; object-fit:contain" />`;
      } else {
        emojiCont.textContent = v?.emoji || "👨‍🍳";
      }
    }
  },

  startRealtimeOrders() {
    if (typeof this._unsubOrders === "function") {
      this._unsubOrders();
      this._unsubOrders = null;
    }
    this._unsubOrders = listenToVendorOrders(this.activeVendorId, (orders) => {
      this.orders = orders;
      this.updatePendingBadge();
      if (this.currentRoute === "orders") {
        this.setOrderFilter(this.activeFilter, orders);
      } else if (this.currentRoute === "verify") {
        this.refreshVerifiedQueueOnly();
      } else if (this.currentRoute === "dashboard") {
        this.refreshDashboardStatsOnly();
      }
    });
  },

  updatePendingBadge() {
    const pendingCount = this.orders.filter((o) => o.status === ORDER_STATUS.PENDING).length;
    const badge = document.getElementById("sidebar-pending-badge");
    if (badge) {
      badge.textContent = pendingCount;
      badge.style.display = pendingCount > 0 ? "flex" : "none";
    }
  },

  async stopQrScanner() {
    if (this._qrScanner) {
      try {
        await this._qrScanner.stop();
      } catch (_) {}
      try {
        this._qrScanner.clear();
      } catch (_) {}
      this._qrScanner = null;
    }
  },

  startRealtimeInventory() {
    if (typeof this._unsubInvItems === "function") {
      this._unsubInvItems();
      this._unsubInvItems = null;
    }
    if (typeof this._unsubInvLedger === "function") {
      this._unsubInvLedger();
      this._unsubInvLedger = null;
    }
    this._unsubInvItems = listenToInventoryItems(this.activeVendorId, (items) => {
      this.inventoryItems = items;
      if (this.currentRoute === "inventory") {
        this.refreshInventoryViewOnly();
      }
    });
    this._unsubInvLedger = listenToInventoryLedger(this.activeVendorId, (entries) => {
      this.inventoryLedger = entries;
      if (this.currentRoute === "inventory") {
        this.refreshInventoryViewOnly();
      }
    });
  },

  cleanup() {
    this.stopQrScanner();
    if (typeof this._unsubOrders === "function") {
      this._unsubOrders();
      this._unsubOrders = null;
    }
    if (typeof this._unsubInvItems === "function") {
      this._unsubInvItems();
      this._unsubInvItems = null;
    }
    if (typeof this._unsubInvLedger === "function") {
      this._unsubInvLedger();
      this._unsubInvLedger = null;
    }
  },

  async navigate(route) {
    await this.stopQrScanner();
    this.currentRoute = route;

    document.querySelectorAll("[data-route]").forEach((el) => {
      if (el.getAttribute("data-route") === route) el.classList.add("active");
      else el.classList.remove("active");
    });

    const vCont = document.getElementById("admin-view");
    vCont.innerHTML = `<div style="text-align:center; padding:100px;"><span class="loader-spinner" style="display:inline-block"></span></div>`;

    if ((route === "orders" || route === "verify") && !this.hasPerm("orders")) {
      vCont.innerHTML = `<div class="empty-state"><div class="empty-icon">🔒</div><h3>Access Restricted</h3><p>Your staff account does not have <strong>orders</strong> permission.</p></div>`;
      return;
    }
    if (route === "menu" && !this.hasPerm("menu")) {
      vCont.innerHTML = `<div class="empty-state"><div class="empty-icon">🔒</div><h3>Access Restricted</h3><p>Your staff account does not have <strong>menu</strong> permission.</p></div>`;
      return;
    }
    if (route === "inventory" && !this.hasPerm("inventory")) {
      vCont.innerHTML = `<div class="empty-state"><div class="empty-icon">🔒</div><h3>Access Restricted</h3><p>Your staff account does not have <strong>inventory</strong> permission.</p></div>`;
      return;
    }

    let html = "";
    try {
      switch (route) {
        case "dashboard":
          html = await this.renderDashboard();
          break;
        case "orders":
          html = await this.renderOrders();
          break;
        case "verify":
          html = await this.renderVerify();
          break;
        case "menu":
          html = await this.renderMenu();
          break;
        case "inventory":
          html = await this.renderInventory();
          break;
        case "reviews":
          html = await this.renderReviews();
          break;
        case "profile":
          html = await this.renderProfile();
          break;
        default:
          html = await this.renderDashboard();
      }
      vCont.innerHTML = html;
      initScrollReveal();

      if (route === "dashboard") this.renderCharts();
      if (route === "menu") {
        this.bindMenuSearch();
        this.bindMenuActions();
      }
      if (route === "orders") this.setOrderFilter(this.activeFilter);
      if (route === "verify") this.bindVerifyHandlers();
    } catch (e) {
      console.error(e);
      vCont.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div><h3>Error loading page</h3><p>${escapeHTML(e.message)}</p></div>`;
    }
  },

  // ─── DASHBOARD View ───────────────────────────────────────────
  async renderDashboard() {
    const orders = this.orders.length ? this.orders : await DB.getVendorOrders(this.activeVendorId);
    this.orders = orders;
    const vendor = await DB.getVendor(this.activeVendorId);
    this.vendor = vendor;
    const menuItems = await DB.getMenuItems(this.activeVendorId);

    const today = new Date().toDateString();
    const validStatuses = [
      ORDER_STATUS.PENDING,
      ORDER_STATUS.ACCEPTED,
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY,
      ORDER_STATUS.VERIFIED,
      ORDER_STATUS.COMPLETED
    ];
    const todayOrders = orders.filter(
      (o) => new Date(o.createdAt).toDateString() === today && validStatuses.includes(o.status)
    );
    const revToday = todayOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
    const pendingCount = orders.filter((o) => o.status === ORDER_STATUS.PENDING).length;
    const verifiedCount = orders.filter((o) => o.status === ORDER_STATUS.VERIFIED).length;

    // Compute real item counts from orders
    const itemCounts = new Map();
    for (const o of orders) {
      if (!validStatuses.includes(o.status)) continue;
      for (const it of o.items || []) {
        itemCounts.set(it.name, (itemCounts.get(it.name) || 0) + Number(it.qty || 1));
      }
    }
    const topSelling = Array.from(itemCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3);
    const unavailableItems = menuItems.filter((m) => m.available !== true).slice(0, 4);

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:16px">
        <div>
          <h1 class="page-title">Operations Dashboard</h1>
          <p class="page-subtitle">Overview for ${escapeHTML(vendor?.name || this.activeVendorId)}</p>
        </div>
        ${
          this.hasPerm("orders")
            ? `<div class="flex items-center gap-2">
                 <span style="font-size:14px;font-weight:600">Shop Status:</span>
                 <button id="shop-toggle-btn" class="btn ${vendor?.isOpen ? "btn-success" : "btn-outline"}" onclick="ADMIN_APP.toggleShopClosed()">
                   ${vendor?.isOpen ? "🟢 Open Taking Orders" : "🔴 Closed"}
                 </button>
               </div>`
            : ""
        }
      </div>

      <div class="stats-grid mb-8" id="dashboard-stats-grid" data-reveal>
        <div class="stat-card">
          <div class="stat-label">Pending Requests</div>
          <div class="stat-value text-error">${pendingCount}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Awaiting Handover</div>
          <div class="stat-value text-warning">${verifiedCount}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Today's Orders</div>
          <div class="stat-value text-primary">${todayOrders.length}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Today's Revenue</div>
          <div class="stat-value text-success">₹${revToday}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Avg Rating</div>
          <div class="stat-value text-warning">⭐ ${Number(vendor?.rating || 0).toFixed(1)}</div>
        </div>
      </div>

      <div class="chart-grid" data-reveal>
        <div class="chart-card">
          <h3 class="chart-title">Revenue (Last 7 Days)</h3>
          <div class="chart-container"><canvas id="chart-revenue"></canvas></div>
        </div>
        <div class="chart-card">
          <h3 class="chart-title">Orders by Hour</h3>
          <div class="chart-container"><canvas id="chart-times"></canvas></div>
        </div>
      </div>

      <div class="chart-card mb-6" data-reveal>
         <h3 class="chart-title">Live Restaurant Summary</h3>
         <div class="insights-grid">
           <div class="insight-box">
             <div class="insight-header"><span class="insight-icon">📈</span> Top Ordered Items</div>
             <ul class="insight-list">
               ${
                 topSelling.length
                   ? topSelling
                       .map(([name, qty]) => `<li><span>${escapeHTML(name)}</span> <span>${qty} sold</span></li>`)
                       .join("")
                   : `<li><span class="text-muted">No completed/active orders yet</span></li>`
               }
             </ul>
           </div>
           <div class="insight-box">
             <div class="insight-header"><span class="insight-icon">⚠️</span> Sold Out Items</div>
             <ul class="insight-list">
               ${
                 unavailableItems.length
                   ? unavailableItems
                       .map((m) => `<li><span>${escapeHTML(m.name)}</span> <span class="text-error">Sold Out</span></li>`)
                       .join("")
                   : `<li><span class="text-success">All menu items available</span></li>`
               }
             </ul>
           </div>
           <div class="insight-box">
             <div class="insight-header"><span class="insight-icon">🎫</span> Quick Actions</div>
             <div class="flex flex-col gap-2 mt-1">
               ${this.hasPerm("orders") ? `<button class="btn btn-primary btn-sm" onclick="ADMIN_APP.navigate('verify')">Verify Collection Token</button>` : ""}
               ${this.hasPerm("orders") ? `<button class="btn btn-outline btn-sm" onclick="ADMIN_APP.navigate('orders')">Open Orders Queue</button>` : ""}
               ${this.hasPerm("menu") ? `<button class="btn btn-ghost btn-sm" onclick="ADMIN_APP.navigate('menu')">Manage Daily Menu</button>` : ""}
             </div>
           </div>
         </div>
      </div>
    `;
  },

  refreshDashboardStatsOnly() {
    const grid = document.getElementById("dashboard-stats-grid");
    if (!grid) return;
    const today = new Date().toDateString();
    const validStatuses = [
      ORDER_STATUS.PENDING,
      ORDER_STATUS.ACCEPTED,
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY,
      ORDER_STATUS.VERIFIED,
      ORDER_STATUS.COMPLETED
    ];
    const todayOrders = this.orders.filter(
      (o) => new Date(o.createdAt).toDateString() === today && validStatuses.includes(o.status)
    );
    const revToday = todayOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);
    const pendingCount = this.orders.filter((o) => o.status === ORDER_STATUS.PENDING).length;
    const verifiedCount = this.orders.filter((o) => o.status === ORDER_STATUS.VERIFIED).length;

    grid.innerHTML = `
      <div class="stat-card"><div class="stat-label">Pending Requests</div><div class="stat-value text-error">${pendingCount}</div></div>
      <div class="stat-card"><div class="stat-label">Awaiting Handover</div><div class="stat-value text-warning">${verifiedCount}</div></div>
      <div class="stat-card"><div class="stat-label">Today's Orders</div><div class="stat-value text-primary">${todayOrders.length}</div></div>
      <div class="stat-card"><div class="stat-label">Today's Revenue</div><div class="stat-value text-success">₹${revToday}</div></div>
      <div class="stat-card"><div class="stat-label">Avg Rating</div><div class="stat-value text-warning">⭐ ${Number(this.vendor?.rating || 0).toFixed(1)}</div></div>
    `;
  },

  async renderCharts() {
    if (typeof Chart === "undefined") {
      try {
        await loadScript("https://cdnjs.cloudflare.com/ajax/libs/Chart.js/4.4.1/chart.umd.min.js");
      } catch (e) {
        return console.error("ChartJS failed to load");
      }
    }

    const orders = this.orders.length ? this.orders : await DB.getVendorOrders(this.activeVendorId);
    const paidStatuses = [
      ORDER_STATUS.PENDING,
      ORDER_STATUS.ACCEPTED,
      ORDER_STATUS.PREPARING,
      ORDER_STATUS.READY,
      ORDER_STATUS.VERIFIED,
      ORDER_STATUS.COMPLETED
    ];

    if (this.chartInstances.rev) this.chartInstances.rev.destroy();
    if (this.chartInstances.time) this.chartInstances.time.destroy();

    // Last 7 days revenue
    const dayLabels = [];
    const dayTotals = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = d.toDateString();
      dayLabels.push(d.toLocaleDateString("en-IN", { weekday: "short" }));
      const sum = orders
        .filter((o) => new Date(o.createdAt).toDateString() === key && paidStatuses.includes(o.status))
        .reduce((acc, o) => acc + Number(o.totalAmount || 0), 0);
      dayTotals.push(sum);
    }

    const ctxR = document.getElementById("chart-revenue");
    if (ctxR) {
      this.chartInstances.rev = new Chart(ctxR, {
        type: "line",
        data: {
          labels: dayLabels,
          datasets: [
            {
              label: "Revenue (₹)",
              data: dayTotals,
              borderColor: "#0B3C6D",
              backgroundColor: "rgba(11, 60, 109, 0.1)",
              tension: 0.35,
              fill: true
            }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });
    }

    // Peak hours 9 AM - 9 PM
    const hours = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20];
    const hourLabels = hours.map((h) => (h > 12 ? `${h - 12}pm` : h === 12 ? "12pm" : `${h}am`));
    const hourCounts = hours.map(
      (h) =>
        orders.filter(
          (o) => paidStatuses.includes(o.status) && new Date(o.createdAt).getHours() === h
        ).length
    );

    const ctxT = document.getElementById("chart-times");
    if (ctxT) {
      this.chartInstances.time = new Chart(ctxT, {
        type: "bar",
        data: {
          labels: hourLabels,
          datasets: [
            {
              label: "Orders",
              data: hourCounts,
              backgroundColor: "#F4C430",
              borderRadius: 4
            }
          ]
        },
        options: { responsive: true, maintainAspectRatio: false }
      });
    }
  },

  async toggleShopClosed() {
    const v = await DB.getVendor(this.activeVendorId);
    if (!v) return;
    const newState = !v.isOpen;
    try {
      await callFunction("staffToggleVendorOpen", {
        vendorId: this.activeVendorId,
        isOpen: newState
      });
      showToast(`Restaurant is now ${newState ? "Open" : "Closed"}`, newState ? "success" : "warning");
      await this.loadVendorHeader();
      await this.navigate(this.currentRoute);
    } catch (err) {
      showToast(err.message || "Failed to update shop status.", "error");
    }
  },

  // ─── ORDERS QUEUE View ────────────────────────────────────────
  async renderOrders() {
    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Order Management</h1>
          <p class="page-subtitle">Real-time queue for ${escapeHTML(this.vendor?.name || this.activeVendorId)}</p>
        </div>
        <button class="btn btn-accent btn-sm" onclick="ADMIN_APP.navigate('verify')">🎫 Open Token Verification</button>
      </div>

      <div class="order-filter-tabs" id="order-filters" data-reveal></div>

      <div class="orders-grid animate-fadeIn" id="admin-orders-grid" data-reveal>
        <div style="text-align:center;width:100%;padding:40px"><span class="loader-spinner"></span></div>
      </div>
    `;
  },

  async setOrderFilter(status, ordersList = null) {
    this.activeFilter = status;
    const tabsContainer = document.getElementById("order-filters");
    const grid = document.getElementById("admin-orders-grid");
    if (!tabsContainer || !grid) return;

    const all = ordersList || (this.orders.length ? this.orders : await DB.getVendorOrders(this.activeVendorId));
    this.orders = all;

    const counts = {
      pending: all.filter((o) => o.status === ORDER_STATUS.PENDING).length,
      accepted: all.filter((o) => o.status === ORDER_STATUS.ACCEPTED).length,
      preparing: all.filter((o) => o.status === ORDER_STATUS.PREPARING).length,
      ready: all.filter((o) => o.status === ORDER_STATUS.READY).length,
      verified: all.filter((o) => o.status === ORDER_STATUS.VERIFIED).length,
      completed: all.filter((o) => o.status === ORDER_STATUS.COMPLETED).length,
      cancelled: all.filter(
        (o) => o.status === ORDER_STATUS.CANCELLED || o.status === ORDER_STATUS.REFUNDED
      ).length
    };

    const filters = [
      { id: ORDER_STATUS.PENDING, label: "New Requests", c: counts.pending },
      { id: ORDER_STATUS.ACCEPTED, label: "Accepted", c: counts.accepted },
      { id: ORDER_STATUS.PREPARING, label: "Preparing", c: counts.preparing },
      { id: ORDER_STATUS.READY, label: "Ready", c: counts.ready },
      { id: ORDER_STATUS.VERIFIED, label: "Verified (Paper Token)", c: counts.verified },
      { id: ORDER_STATUS.COMPLETED, label: "Completed", c: counts.completed },
      { id: ORDER_STATUS.CANCELLED, label: "Cancelled / Refunded", c: counts.cancelled }
    ];

    tabsContainer.innerHTML = filters
      .map(
        (f) => `
      <div class="filter-tab ${this.activeFilter === f.id ? "active" : ""}" onclick="ADMIN_APP.setOrderFilter('${f.id}')">
        ${f.label} <span class="filter-tab-count">${f.c}</span>
      </div>
    `
      )
      .join("");

    grid.innerHTML = this.generateOrdersGridHTML(status, all);
  },

  generateOrdersGridHTML(status, ordersList = null) {
    const all = ordersList || this.orders;
    const orders = all.filter((o) => {
      if (status === ORDER_STATUS.CANCELLED) {
        return o.status === ORDER_STATUS.CANCELLED || o.status === ORDER_STATUS.REFUNDED;
      }
      return o.status === status;
    });

    if (status === ORDER_STATUS.COMPLETED || status === ORDER_STATUS.CANCELLED) {
      orders.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    } else {
      orders.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    }

    if (orders.length === 0) {
      return `<div class="empty-state" style="grid-column:1/-1">📋 No orders in this stage right now.</div>`;
    }

    return orders
      .map((o) => {
        let actionsHTML = "";

        if (o.status === ORDER_STATUS.PENDING) {
          actionsHTML = `
          <div class="action-grid">
            <button class="btn btn-outline btn-reject" onclick="ADMIN_APP.updateOrderStatus('${escapeHTML(o.orderId)}', '${ORDER_STATUS.CANCELLED}')">Reject &amp; Refund</button>
            <button class="btn btn-primary" onclick="ADMIN_APP.updateOrderStatus('${escapeHTML(o.orderId)}', '${ORDER_STATUS.ACCEPTED}')">Accept Order</button>
          </div>`;
        } else if (o.status === ORDER_STATUS.ACCEPTED) {
          actionsHTML = `<button class="btn btn-primary btn-full" onclick="ADMIN_APP.updateOrderStatus('${escapeHTML(o.orderId)}', '${ORDER_STATUS.PREPARING}')">Start Preparing</button>`;
        } else if (o.status === ORDER_STATUS.PREPARING) {
          actionsHTML = `<button class="btn btn-success btn-full" onclick="ADMIN_APP.updateOrderStatus('${escapeHTML(o.orderId)}', '${ORDER_STATUS.READY}')">Mark as Ready</button>`;
        } else if (o.status === ORDER_STATUS.READY) {
          actionsHTML = `
          <div class="token-verify-strip">
            <input type="text" id="token-${escapeHTML(o.orderId)}" placeholder="6-Digit Token" maxlength="6" inputmode="numeric" />
            <button class="btn btn-success" onclick="ADMIN_APP.verifyTokenInline('${escapeHTML(o.orderId)}')">Verify</button>
          </div>
        `;
        } else if (o.status === ORDER_STATUS.VERIFIED) {
          actionsHTML = `
          <div class="flex flex-col gap-2">
            <div class="badge badge-accent" style="padding:6px 10px; font-size:13px">Paper Token #${escapeHTML(o.paperTokenNumber || "—")}</div>
            <button class="btn btn-success btn-full" onclick="ADMIN_APP.completeOrder('${escapeHTML(o.orderId)}')">Mark Completed (Handed Over)</button>
          </div>
        `;
        }

        return `
        <div class="admin-order-card">
          <div class="order-card-header">
            <div>
               <div class="order-id-txt">${escapeHTML(o.orderId)}</div>
               <div style="font-size:12px;color:var(--text-muted)">${escapeHTML(o.userName || "Student")} • ${formatRelativeTime(o.createdAt)}</div>
            </div>
            <div class="order-time-slot">🎫 Slot: ${escapeHTML(o.timeSlot)}</div>
          </div>
          <div class="order-card-body">
            <div class="order-items-list">
              ${(o.items || []).map((i) => `<div><strong>${Number(i.qty)}x</strong> ${escapeHTML(i.name)}</div>`).join("")}
            </div>
            <div class="flex gap-2 flex-wrap">
              ${statusBadgeHTML(o.status)}
              ${o.transactionRef ? `<span class="badge badge-primary">Ref: ${escapeHTML(o.transactionRef)}</span>` : ""}
            </div>
          </div>
          <div class="order-card-footer">
            <div class="footer-row">
              <span style="font-size:14px;color:var(--text-muted)">Total</span>
              <span class="order-total-txt">₹${Number(o.totalAmount)}</span>
            </div>
            ${actionsHTML}
          </div>
        </div>
      `;
      })
      .join("");
  },

  async updateOrderStatus(orderId, newStatus) {
    if (newStatus === ORDER_STATUS.CANCELLED) {
      if (!confirm(`Reject order ${orderId} and issue a full refund to the student?`)) return;
    }
    try {
      await callFunction("staffUpdateOrderStatus", {
        orderId,
        newStatus,
        reason: newStatus === ORDER_STATUS.CANCELLED ? "Rejected by canteen staff" : undefined
      });
      showToast(`Order ${orderId} updated to ${capitalize(newStatus)}.`, "success");
    } catch (err) {
      showToast(err.message || "Failed to update order status.", "error");
    }
  },

  async verifyTokenInline(orderId) {
    const input = document.getElementById(`token-${orderId}`);
    if (!input) return;
    const code = input.value.trim();
    if (!/^\d{6}$/.test(code)) {
      return showToast("Enter a valid 6-digit token code.", "error");
    }
    try {
      const res = await callFunction("verifyCollectionToken", {
        code,
        vendorId: this.activeVendorId
      });
      this.lastVerifyResult = res;
      this.lastVerifyError = null;
      showToast(`Verified! Issue Paper Token #${res.paperTokenNumber}`, "success", 5000);
      this.navigate("verify");
    } catch (err) {
      showToast(err.message || "Token verification failed.", "error");
    }
  },

  async completeOrder(orderId) {
    try {
      await callFunction("completeOrder", { orderId });
      if (this.lastVerifyResult?.orderId === orderId) {
        this.lastVerifyResult = null;
      }
      showToast(`Order ${orderId} marked completed! Token invalidated.`, "success");
      if (this.currentRoute === "verify") {
        this.navigate("verify");
      }
    } catch (err) {
      showToast(err.message || "Could not complete order.", "error");
    }
  },

  // ─── TOKEN VERIFICATION View ──────────────────────────────────
  async renderVerify() {
    const features = await DB.getFeatures();
    this.features = features;
    const allowQr = features.tokenVerification?.qr !== false;
    const allowManual = features.tokenVerification?.manual !== false;
    const allowPrint = features.paperToken?.systemPrinted !== false;

    const verifiedOrders = this.orders.filter((o) => o.status === ORDER_STATUS.VERIFIED);

    let resultBanner = "";
    if (this.lastVerifyResult) {
      const r = this.lastVerifyResult;
      resultBanner = `
        <div id="printable-paper-slip" class="paper-token-slip mb-6 animate-slideUp">
          <div class="badge badge-success mb-2">DIGITAL TOKEN VERIFIED</div>
          <div style="font-size:13px; color:var(--text-muted)">${escapeHTML(r.vendorName || this.vendor?.name || "")}</div>
          <div class="paper-token-number">Paper Token #${escapeHTML(r.paperTokenNumber)}</div>
          <div style="font-size:14px; font-weight:600; margin-bottom:8px">
            Order ${escapeHTML(r.orderId)} • ${escapeHTML(r.userName || "Student")}
          </div>
          <div style="font-size:13px; color:var(--text-body); margin-bottom:12px">
            ${(r.items || []).map((i) => `${Number(i.qty)}x ${escapeHTML(i.name)}`).join(", ")} • <strong>₹${Number(r.totalAmount)}</strong>
          </div>
          <div class="flex justify-center gap-3 flex-wrap no-print">
            ${
              allowPrint
                ? `<button class="btn btn-outline btn-sm" onclick="window.print()">🖨️ Print Paper Token Slip</button>`
                : ""
            }
            <button class="btn btn-success btn-sm" onclick="ADMIN_APP.completeOrder('${escapeHTML(r.orderId)}')">✅ Mark Order Completed</button>
          </div>
        </div>
      `;
    } else if (this.lastVerifyError) {
      resultBanner = `
        <div class="card mb-6" style="border-color:var(--error); background:var(--error-bg)">
          <div class="card-body" style="color:var(--error)">
            <strong>❌ Verification Rejected:</strong> ${escapeHTML(this.lastVerifyError)}
          </div>
        </div>
      `;
    }

    return `
      <div class="page-header" data-reveal>
        <h1 class="page-title">Token Verification</h1>
        <p class="page-subtitle">Verify student digital tokens at the collection counter to issue a paper token</p>
      </div>

      ${resultBanner}

      <div class="verify-grid" data-reveal>
        ${
          allowManual
            ? `
          <div class="card">
            <div class="card-header"><h3 class="font-600">Manual Token Entry</h3></div>
            <div class="card-body">
              <form id="manual-verify-form">
                <div class="form-group">
                  <label for="manual-token-code">6-Digit Digital Token</label>
                  <input type="text" id="manual-token-code" class="form-control" maxlength="6" inputmode="numeric" placeholder="e.g. 482910" required style="font-size:22px; font-weight:700; letter-spacing:4px; text-align:center" />
                </div>
                <button type="submit" class="btn btn-primary btn-full">Verify &amp; Issue Paper Token</button>
              </form>
            </div>
          </div>
        `
            : ""
        }

        ${
          allowQr
            ? `
          <div class="card">
            <div class="card-header"><h3 class="font-600">QR Code Scanner</h3></div>
            <div class="card-body">
              <div id="qr-reader" class="qr-reader-box mb-3">
                <span class="text-muted text-sm">Camera inactive</span>
              </div>
              <div class="flex gap-2 mb-3 flex-wrap">
                <button type="button" id="start-qr-btn" class="btn btn-accent flex-1">📷 Start Camera Scan</button>
                <button type="button" id="stop-qr-btn" class="btn btn-ghost hidden">Stop</button>
              </div>
              <div class="form-group mb-0">
                <label for="qr-payload-input" class="text-xs">Or paste scanned QR payload</label>
                <div class="flex gap-2">
                  <input type="text" id="qr-payload-input" class="form-control" placeholder='{"v":1,"orderId":...}' />
                  <button type="button" id="verify-qr-payload-btn" class="btn btn-outline">Verify</button>
                </div>
              </div>
            </div>
          </div>
        `
            : ""
        }
      </div>

      <div class="card" data-reveal>
        <div class="card-header">
          <h3 class="font-600">Verified Orders Awaiting Serving Handover</h3>
          <span class="badge badge-primary">${verifiedOrders.length}</span>
        </div>
        <div class="card-body" id="verified-handover-list">
          ${this.renderVerifiedHandoverListHTML(verifiedOrders)}
        </div>
      </div>
    `;
  },

  renderVerifiedHandoverListHTML(verifiedOrders) {
    if (!verifiedOrders.length) {
      return `<div class="empty-state" style="padding:24px"><p>No verified orders waiting at the serving counter.</p></div>`;
    }
    return verifiedOrders
      .map(
        (o) => `
      <div class="invoice-item" style="margin-bottom:10px">
        <div>
          <div class="font-700">Paper Token #${escapeHTML(o.paperTokenNumber || "—")} • ${escapeHTML(o.orderId)}</div>
          <div class="text-xs text-muted">${escapeHTML(o.userName || "Student")} • ${(o.items || []).map((i) => `${Number(i.qty)}x ${escapeHTML(i.name)}`).join(", ")}</div>
        </div>
        <button class="btn btn-success btn-sm" onclick="ADMIN_APP.completeOrder('${escapeHTML(o.orderId)}')">Mark Completed</button>
      </div>
    `
      )
      .join("");
  },

  refreshVerifiedQueueOnly() {
    const list = document.getElementById("verified-handover-list");
    if (!list) return;
    const verifiedOrders = this.orders.filter((o) => o.status === ORDER_STATUS.VERIFIED);
    list.innerHTML = this.renderVerifiedHandoverListHTML(verifiedOrders);
  },

  bindVerifyHandlers() {
    const manualForm = document.getElementById("manual-verify-form");
    if (manualForm) {
      manualForm.addEventListener("submit", async (e) => {
        e.preventDefault();
        const code = document.getElementById("manual-token-code")?.value.trim() || "";
        await this.submitTokenVerification({ code });
      });
    }

    const payloadBtn = document.getElementById("verify-qr-payload-btn");
    if (payloadBtn) {
      payloadBtn.addEventListener("click", async () => {
        const scannedPayload = document.getElementById("qr-payload-input")?.value.trim() || "";
        if (!scannedPayload) return showToast("Paste a QR payload first.", "error");
        await this.submitTokenVerification({ scannedPayload });
      });
    }

    const startBtn = document.getElementById("start-qr-btn");
    const stopBtn = document.getElementById("stop-qr-btn");
    if (startBtn) {
      startBtn.addEventListener("click", async () => {
        try {
          if (typeof window.Html5Qrcode === "undefined") {
            showToast("Loading QR scanner...", "info");
            await loadScript("https://cdnjs.cloudflare.com/ajax/libs/html5-qrcode/2.3.8/html5-qrcode.min.js");
          }
          const readerEl = document.getElementById("qr-reader");
          if (!readerEl) return;
          readerEl.innerHTML = "";
          const scanner = new window.Html5Qrcode("qr-reader");
          this._qrScanner = scanner;
          startBtn.classList.add("hidden");
          stopBtn?.classList.remove("hidden");

          await scanner.start(
            { facingMode: "environment" },
            { fps: 10, qrbox: { width: 220, height: 220 } },
            async (decodedText) => {
              await this.stopQrScanner();
              await this.submitTokenVerification({ scannedPayload: decodedText });
            },
            () => {}
          );
        } catch (err) {
          console.error("QR scanner error:", err);
          showToast("Camera unavailable. Use manual token entry or paste QR payload.", "warning");
          startBtn.classList.remove("hidden");
          stopBtn?.classList.add("hidden");
        }
      });
    }

    if (stopBtn) {
      stopBtn.addEventListener("click", async () => {
        await this.stopQrScanner();
        startBtn?.classList.remove("hidden");
        stopBtn.classList.add("hidden");
      });
    }
  },

  async submitTokenVerification({ code = "", scannedPayload = "" }) {
    try {
      const res = await callFunction("verifyCollectionToken", {
        code,
        scannedPayload,
        vendorId: this.activeVendorId
      });
      this.lastVerifyResult = res;
      this.lastVerifyError = null;
      showToast(`Token verified! Paper Token #${res.paperTokenNumber}`, "success", 4500);
    } catch (err) {
      this.lastVerifyResult = null;
      this.lastVerifyError = err.message || "Token verification failed.";
      showToast(this.lastVerifyError, "error");
    }
    await this.navigate("verify");
  },

  // ─── MENU View ────────────────────────────────────────────────
  async renderMenu() {
    const [rest, items] = await Promise.all([
      DB.getRestaurant(),
      DB.getMenuItems(RESTAURANT_ID, false)
    ]);
    this.vendor = rest;
    this.menuItems = items;
    const isOwner = this.session?.role === ROLES.OWNER;

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:16px">
        <div>
          <h1 class="page-title">Menu Management</h1>
          <p class="page-subtitle">${isOwner ? "Owner mode: full menu, price &amp; archive control" : "Staff mode: update availability &amp; non-price details (pricing and archiving are owner-only)"}</p>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
           <div class="search-bar" style="width:240px">
             <span class="search-icon">🔍</span>
             <input type="text" id="admin-menu-search" placeholder="Search items..." />
           </div>
           ${isOwner ? `<a href="owner.html" class="btn btn-outline btn-sm">Categories &amp; Archive</a>` : ""}
           ${isOwner ? `<button class="btn btn-accent" onclick="ADMIN_APP.openAddItemModal()">+ Add New Item</button>` : ""}
        </div>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table" id="menu-management-table">
            <thead>
              <tr>
                <th style="text-align:left">Item Name</th>
                <th>Category</th>
                <th>Price</th>
                <th>Availability</th>
                <th style="text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody id="admin-menu-tbody">
              ${items.length ? items.map((i) => this.generateMenuRow(i)).join("") : `<tr><td colspan="5" class="text-muted" style="padding:28px">No active menu items yet.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  generateMenuRow(item) {
    const isOwner = this.session?.role === ROLES.OWNER;
    const scheduleWindow = formatScheduleWindow(item.schedule);
    return `
      <tr data-search-menu-item>
        <td style="text-align:left">
           <div class="item-name-cell">
             <div class="item-emoji-box">${item.photoUrl ? `<img src="${escapeHTML(item.photoUrl)}" alt="${escapeHTML(item.name)}" style="width:100%;height:100%;object-fit:cover;border-radius:var(--radius-sm)" />` : escapeHTML(item.emoji || "🍽️")}</div>
             <div>
               <span class="menu-item-name-col font-600">${escapeHTML(item.name)}</span>
               ${item.isSpecial ? ` <span class="badge" style="background:#FEF3C7;color:#92400E;font-size:10px">★ Special</span>` : ""}
               ${scheduleWindow ? `<div class="text-xs text-muted">🕒 ${escapeHTML(scheduleWindow)}</div>` : ""}
             </div>
           </div>
        </td>
        <td>${escapeHTML(item.category)}</td>
        <td class="font-600 text-primary">${formatPrice(item.price)}</td>
        <td>
           <button class="avail-toggle" data-state="${item.available}" data-action="toggle-avail" data-id="${escapeHTML(item.id)}" data-current="${item.available}">
             ${item.available ? "● Available" : "○ Sold Out"}
           </button>
        </td>
        <td style="text-align:right">
           <div class="flex justify-end gap-2">
             <button class="btn-icon-sm" aria-label="Edit" data-action="edit" data-id="${escapeHTML(item.id)}">✏️</button>
             ${isOwner ? `<button class="btn-icon-sm danger" aria-label="Archive" title="Archive item" data-action="archive" data-id="${escapeHTML(item.id)}">🗄️</button>` : ""}
           </div>
        </td>
      </tr>
    `;
  },

  async toggleAvail(itemId, newState) {
    const btn = document.querySelector(`button[data-action="toggle-avail"][data-id="${itemId}"]`);
    if (btn) {
      btn.dataset.current = String(newState);
      btn.dataset.state = String(newState);
      btn.innerHTML = newState ? "● Available" : "○ Sold Out";
      btn.disabled = true;
    }

    try {
      await callFunction("staffToggleMenuAvailability", { itemId, available: newState });
      const target = this.menuItems.find((m) => m.id === itemId);
      if (target) target.available = newState;
      showToast(
        newState ? "Item marked as Available ✅" : "Item marked as Sold Out",
        newState ? "success" : "warning"
      );
    } catch (e) {
      showToast(e.message || "Failed to update availability.", "error");
      if (btn) {
        btn.dataset.current = String(!newState);
        btn.dataset.state = String(!newState);
        btn.innerHTML = !newState ? "● Available" : "○ Sold Out";
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  },

  async archiveMenuItem(itemId) {
    const item = this.menuItems.find((i) => i.id === itemId);
    if (!item) return;
    if (!confirm(`Archive "${item.name}"? It will be hidden from students and can be restored by the owner.`)) return;
    try {
      await callFunction("archiveMenuItem", {
        itemId,
        expectedUpdatedAt: item.updatedAt || ""
      });
      showToast(`"${item.name}" archived.`, "success");
      await this.navigate("menu");
    } catch (err) {
      showToast(err.message || "Failed to archive item.", "error");
      await this.navigate("menu");
    }
  },

  async editMenuItem(itemId) {
    const items = await DB.getMenuItems(RESTAURANT_ID, false);
    this.menuItems = items;
    const item = items.find((i) => i.id === itemId);
    if (!item) return;
    const categories = normalizeCategories(this.vendor?.categories);
    const catOptions = categories.length
      ? categories.map((c) => `<option value="${escapeHTML(c.name)}" ${item.category === c.name ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")
      : `<option value="${escapeHTML(item.category)}" selected>${escapeHTML(item.category)}</option>`;

    const isOwner = this.session?.role === ROLES.OWNER;
    const modalId = "edit-item-modal";
    const sched = item.schedule || { enabled: false, startTime: "", endTime: "" };
    const bodyHtml = `
      <div class="form-group mb-3">
        <label>Item Name</label>
        <input type="text" id="edit-item-name" class="form-control" maxlength="${MENU_LIMITS.MAX_NAME_LEN}" value="${escapeHTML(item.name)}" />
      </div>
      <div class="form-group mb-3">
        <label>Category</label>
        <select id="edit-item-cat" class="form-control">${catOptions}</select>
      </div>
      <div class="form-group mb-3">
        <label>Price (₹) ${isOwner ? "" : '<span class="text-xs text-muted">(Owner-only)</span>'}</label>
        <input type="number" step="0.01" id="edit-item-price" class="form-control" value="${Number(item.price)}" ${isOwner ? "" : "readonly disabled"} />
      </div>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Emoji Icon</label>
          <input type="text" id="edit-item-emoji" class="form-control" maxlength="${MENU_LIMITS.MAX_EMOJI_LEN}" value="${escapeHTML(item.emoji || "🍽️")}" />
        </div>
        <div class="form-group mb-0">
          <label>Prep Time (min)</label>
          <input type="number" min="1" max="${MENU_LIMITS.MAX_PREP_MIN}" step="1" id="edit-item-prep" class="form-control" value="${Number(item.prepTime || 10)}" />
        </div>
      </div>
      <div class="form-group mb-3">
        <label>Description <span class="text-xs text-muted">(optional)</span></label>
        <textarea id="edit-item-desc" class="form-control" rows="2" maxlength="${MENU_LIMITS.MAX_DESC_LEN}">${escapeHTML(item.description || "")}</textarea>
      </div>
      <div class="flex gap-4 flex-wrap mb-4">
        <label class="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" id="edit-item-special" ${item.isSpecial === true ? "checked" : ""} /> ★ Today's Special
        </label>
        <label class="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" id="edit-item-sched" ${sched.enabled === true ? "checked" : ""} onchange="document.getElementById('edit-item-sched-wrap').style.display=this.checked?'grid':'none';" /> Scheduled (IST)
        </label>
      </div>
      <div id="edit-item-sched-wrap" class="grid-2 mb-4" style="display:${sched.enabled === true ? "grid" : "none"}">
        <input type="time" id="edit-item-start" class="form-control" value="${escapeHTML(sched.startTime || "07:00")}" />
        <input type="time" id="edit-item-end" class="form-control" value="${escapeHTML(sched.endTime || "11:30")}" />
      </div>
      <div class="flex gap-3">
        <button class="btn btn-ghost flex-1" onclick="closeModal('${modalId}')">Cancel</button>
        <button class="btn btn-primary flex-1" onclick="ADMIN_APP.submitEditItem('${escapeHTML(itemId)}', '${modalId}', ${Boolean(item.available)})">Save Changes</button>
      </div>
    `;
    document.getElementById(modalId)?.remove();
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Edit Menu Item", bodyHtml));
    openModal(modalId);
  },

  async submitEditItem(itemId, modalId, available) {
    const existing = this.menuItems.find((i) => i.id === itemId);
    const name = document.getElementById("edit-item-name").value.trim();
    const category = document.getElementById("edit-item-cat").value.trim();
    const emoji = document.getElementById("edit-item-emoji").value.trim() || "🍽️";
    const prepTime = Number(document.getElementById("edit-item-prep").value || 10);
    const description = document.getElementById("edit-item-desc").value.trim();
    const isSpecial = document.getElementById("edit-item-special").checked;
    const schedEnabled = document.getElementById("edit-item-sched").checked;
    const schedule = schedEnabled
      ? {
          enabled: true,
          startTime: document.getElementById("edit-item-start").value.trim(),
          endTime: document.getElementById("edit-item-end").value.trim()
        }
      : { enabled: false, startTime: "", endTime: "" };
    const isOwner = this.session?.role === ROLES.OWNER;

    const payload = {
      itemId,
      name,
      category,
      emoji,
      prepTime,
      description,
      isSpecial,
      schedule,
      available,
      expectedUpdatedAt: existing?.updatedAt || ""
    };
    if (isOwner) {
      const price = Number(document.getElementById("edit-item-price").value);
      if (!Number.isFinite(price) || price <= 0) {
        return showToast("Please enter a valid price.", "error");
      }
      payload.price = price;
    }

    try {
      await callFunction("staffUpsertMenuItem", payload);
      closeModal(modalId);
      showToast("Menu item updated.", "success");
      await this.navigate("menu");
    } catch (err) {
      showToast(err.message || "Failed to update item.", "error");
      if (err.message && err.message.toLowerCase().includes("changed by someone else")) {
        closeModal(modalId);
        await this.navigate("menu");
      }
    }
  },

  async openAddItemModal() {
    const categories = normalizeCategories(this.vendor?.categories);
    if (categories.length === 0) {
      return showToast("No categories exist yet. Create a category in Owner Console first.", "warning");
    }
    const modalId = "add-item-modal";
    document.getElementById(modalId)?.remove();

    const bodyHtml = `
      <div class="form-group mb-3">
        <label>Item Name</label>
        <input type="text" id="add-item-name" class="form-control" maxlength="${MENU_LIMITS.MAX_NAME_LEN}" placeholder="e.g. Cheese Sandwich" />
      </div>
      <div class="form-group mb-3">
        <label>Category</label>
        <select id="add-item-cat" class="form-control">
          ${categories.map((c) => `<option value="${escapeHTML(c.name)}">${escapeHTML(c.name)}</option>`).join("")}
        </select>
      </div>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Price (₹)</label>
          <input type="number" step="0.01" min="0.01" id="add-item-price" class="form-control" placeholder="e.g. 50" />
        </div>
        <div class="form-group mb-0">
          <label>Prep Time (min)</label>
          <input type="number" min="1" max="${MENU_LIMITS.MAX_PREP_MIN}" step="1" id="add-item-prep" class="form-control" value="10" />
        </div>
      </div>
      <div class="form-group mb-3">
        <label>Emoji Icon</label>
        <input type="text" id="add-item-emoji" class="form-control" maxlength="${MENU_LIMITS.MAX_EMOJI_LEN}" value="🍽️" />
      </div>
      <div class="form-group mb-3">
        <label>Description <span class="text-xs text-muted">(optional)</span></label>
        <textarea id="add-item-desc" class="form-control" rows="2" maxlength="${MENU_LIMITS.MAX_DESC_LEN}"></textarea>
      </div>
      <div class="flex gap-4 flex-wrap mb-4">
        <label class="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" id="add-item-special" /> ★ Today's Special
        </label>
      </div>
      <button class="btn btn-primary btn-full mt-2" onclick="ADMIN_APP.submitNewItem()">Save to Menu</button>
    `;

    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Add New Menu Item", bodyHtml));
    openModal(modalId);
  },

  async submitNewItem() {
    const name = document.getElementById("add-item-name").value.trim();
    const category = document.getElementById("add-item-cat").value.trim();
    const priceStr = document.getElementById("add-item-price").value;
    const emoji = document.getElementById("add-item-emoji").value.trim() || "🍽️";
    const prepTime = Number(document.getElementById("add-item-prep").value || 10);
    const description = document.getElementById("add-item-desc").value.trim();
    const isSpecial = document.getElementById("add-item-special").checked;

    if (!name || !category || !priceStr) {
      return showToast("Please fill all required fields.", "error");
    }
    const price = Number(priceStr);
    if (!Number.isFinite(price) || price <= 0) {
      return showToast("Invalid price.", "error");
    }

    try {
      await callFunction("staffUpsertMenuItem", {
        name,
        category,
        price,
        emoji,
        prepTime,
        description,
        isSpecial,
        available: true
      });
      closeModal("add-item-modal");
      showToast("New item added to menu!", "success");
      await this.navigate("menu");
    } catch (err) {
      showToast(err.message || "Failed to add item.", "error");
    }
  },

  bindMenuSearch() {
    const input = document.getElementById("admin-menu-search");
    if (!input) return;
    input.addEventListener("input", (e) => {
      const q = e.target.value.toLowerCase();
      document.querySelectorAll("[data-search-menu-item]").forEach((tr) => {
        const name = tr.querySelector(".menu-item-name-col").textContent.toLowerCase();
        tr.style.display = name.includes(q) ? "" : "none";
      });
    });
  },

  bindMenuActions() {
    const table = document.getElementById("menu-management-table");
    if (!table) return;

    table.addEventListener("click", async (e) => {
      const btn = e.target.closest("button");
      if (!btn) return;

      const action = btn.dataset.action;
      const id = btn.dataset.id;
      if (!action || !id) return;

      if (action === "edit") {
        await this.editMenuItem(id);
      } else if (action === "archive") {
        await this.archiveMenuItem(id);
      } else if (action === "toggle-avail") {
        const current = btn.dataset.current === "true";
        await this.toggleAvail(id, !current);
      }
    });
  },

  // ─── INVENTORY View ───────────────────────────────────────────
  async renderInventory() {
    const [items, ledger, features] = await Promise.all([
      this.inventoryItems.length ? Promise.resolve(this.inventoryItems) : DB.getInventoryItems(this.activeVendorId),
      this.inventoryLedger.length ? Promise.resolve(this.inventoryLedger) : DB.getInventoryLedger(this.activeVendorId),
      DB.getFeatures()
    ]);
    this.inventoryItems = items;
    this.inventoryLedger = ledger;
    this.features = features;

    const lowStockItems =
      features.lowStockAlerts === true
        ? items.filter(
            (i) =>
              i.lowStockThreshold !== null &&
              i.lowStockThreshold !== undefined &&
              Number(i.currentQty) <= Number(i.lowStockThreshold)
          )
        : [];

    const staffOptions = Array.from(
      new Map(ledger.map((e) => [e.staffUid, e.staffName || e.staffUid])).entries()
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:16px">
        <div>
          <h1 class="page-title">Inventory &amp; Raw Materials</h1>
          <p class="page-subtitle">Live stock tracking and immutable audit ledger for ${escapeHTML(this.vendor?.name || this.activeVendorId)}</p>
        </div>
        <button class="btn btn-accent" onclick="ADMIN_APP.openReceiveStockModal()">+ Record Stock Received</button>
      </div>

      ${
        lowStockItems.length > 0
          ? `<div class="card mb-6" style="border-color:var(--warning); background:var(--warning-bg)" data-reveal>
               <div class="card-body" style="color:var(--warning)">
                 <strong>⚠️ Low Stock Alert:</strong> ${lowStockItems.map((i) => `${escapeHTML(i.name)} (${formatBaseQty(i.currentQty, i.baseUnit)})`).join(", ")}
               </div>
             </div>`
          : ""
      }

      <div class="menu-table-wrapper mb-8" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Current Stock</h3>
          <span class="text-xs text-muted">Stored in exact integer base units (g, ml, pcs)</span>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Material</th>
                <th>Received</th>
                <th>Consumed</th>
                <th>Remaining</th>
                <th>Status</th>
                <th>Last Updated</th>
                <th style="text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody id="inventory-stock-tbody">
              ${this.renderInventoryStockRowsHTML(items)}
            </tbody>
          </table>
        </div>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Inventory History (Append-Only Ledger)</h3>
          <div class="flex gap-2 flex-wrap">
            <select id="inv-filter-item" class="form-control" style="padding:6px 10px; font-size:13px; width:auto" onchange="ADMIN_APP.setInvFilter('itemId', this.value)">
              <option value="all">All Materials</option>
              ${items.map((i) => `<option value="${escapeHTML(i.itemId)}" ${this.invFilters.itemId === i.itemId ? "selected" : ""}>${escapeHTML(i.name)}</option>`).join("")}
            </select>
            <select id="inv-filter-staff" class="form-control" style="padding:6px 10px; font-size:13px; width:auto" onchange="ADMIN_APP.setInvFilter('staffUid', this.value)">
              <option value="all">All Staff</option>
              ${staffOptions.map(([uid, name]) => `<option value="${escapeHTML(uid)}" ${this.invFilters.staffUid === uid ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}
            </select>
            <input type="date" id="inv-filter-date" class="form-control" style="padding:6px 10px; font-size:13px; width:auto" value="${escapeHTML(this.invFilters.date)}" onchange="ADMIN_APP.setInvFilter('date', this.value)" />
          </div>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Date / Time</th>
                <th style="text-align:left">Material</th>
                <th>Type</th>
                <th>Entered Qty</th>
                <th>Balance After</th>
                <th>Staff</th>
                <th style="text-align:left">Note / Trace</th>
                <th style="text-align:right">Correction</th>
              </tr>
            </thead>
            <tbody id="inventory-ledger-tbody">
              ${this.renderInventoryLedgerRowsHTML(ledger)}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  renderInventoryStockRowsHTML(items) {
    if (!items.length) {
      return `<tr><td colspan="7" class="text-muted" style="padding:32px">No raw materials recorded yet. Click "+ Record Stock Received" to begin.</td></tr>`;
    }
    return items
      .map((item) => {
        const isExhausted = item.status === INVENTORY_STATUS.EXHAUSTED;
        const isZero = Number(item.currentQty) === 0;
        const isLow =
          this.features?.lowStockAlerts === true &&
          item.lowStockThreshold !== null &&
          item.lowStockThreshold !== undefined &&
          Number(item.currentQty) <= Number(item.lowStockThreshold);

        return `
        <tr>
          <td style="text-align:left">
            <div class="font-600">${escapeHTML(item.name)}</div>
            <div class="text-xs text-muted">Base unit: ${escapeHTML(item.baseUnit)}</div>
          </td>
          <td>${escapeHTML(formatBaseQty(item.totalReceivedBase || 0, item.baseUnit))}</td>
          <td>${escapeHTML(formatBaseQty(item.totalConsumedBase || 0, item.baseUnit))}</td>
          <td class="font-700 ${isZero ? "text-error" : "text-primary"}">
            ${escapeHTML(formatBaseQty(item.currentQty, item.baseUnit))}
            ${
              Number(item.netCorrectionBase || 0) !== 0
                ? `<div class="text-xs text-muted">Adj: ${Number(item.netCorrectionBase) > 0 ? "+" : ""}${escapeHTML(formatBaseQty(item.netCorrectionBase, item.baseUnit))}</div>`
                : ""
            }
          </td>
          <td>
            ${
              isExhausted
                ? `<span class="badge badge-error">Exhausted</span>`
                : isLow
                ? `<span class="badge badge-warning">Low Stock</span>`
                : `<span class="badge badge-success">Active</span>`
            }
          </td>
          <td>
            <div class="text-xs">${escapeHTML(item.lastUpdatedByName || "—")}</div>
            <div class="text-xs text-muted">${formatDateTime(item.updatedAt)}</div>
          </td>
          <td style="text-align:right">
            <div class="flex justify-end gap-2 flex-wrap">
              <button class="btn btn-outline btn-sm" onclick="ADMIN_APP.openReceiveStockModal('${escapeHTML(item.itemId)}')">+ Receive</button>
              ${
                !isZero
                  ? `<button class="btn btn-primary btn-sm" onclick="ADMIN_APP.openConsumeStockModal('${escapeHTML(item.itemId)}')">− Consume</button>`
                  : !isExhausted
                  ? `<button class="btn btn-danger btn-sm" onclick="ADMIN_APP.markItemExhausted('${escapeHTML(item.itemId)}')">Mark Exhausted</button>`
                  : ""
              }
            </div>
          </td>
        </tr>
      `;
      })
      .join("");
  },

  renderInventoryLedgerRowsHTML(entries) {
    const filtered = entries.filter((e) => {
      if (this.invFilters.itemId !== "all" && e.itemId !== this.invFilters.itemId) return false;
      if (this.invFilters.staffUid !== "all" && e.staffUid !== this.invFilters.staffUid) return false;
      if (this.invFilters.date) {
        const ts = e.timestamp?.toDate ? e.timestamp.toDate() : new Date(e.createdAt || 0);
        const entryDate = Number.isNaN(ts.getTime()) ? "" : ts.toLocaleDateString("en-CA");
        if (entryDate !== this.invFilters.date) return false;
      }
      return true;
    });

    if (!filtered.length) {
      return `<tr><td colspan="8" class="text-muted" style="padding:28px">No inventory ledger entries match the current filters.</td></tr>`;
    }

    const typeBadge = {
      received: "badge-success",
      consumed: "badge-warning",
      exhausted: "badge-error",
      correction: "badge-primary"
    };

    return filtered
      .map((e) => {
        const ts = e.timestamp?.toDate ? e.timestamp.toDate().toISOString() : e.createdAt;
        const qtyDisplay =
          e.type === INVENTORY_LEDGER_TYPES.EXHAUSTED
            ? "0"
            : `${e.type === INVENTORY_LEDGER_TYPES.CORRECTION && Number(e.qty) > 0 ? "+" : ""}${Number(e.qty)} ${escapeHTML(e.unit)}`;
        return `
        <tr>
          <td style="text-align:left; font-size:12px">${formatDateTime(ts)}</td>
          <td style="text-align:left" class="font-600">${escapeHTML(e.itemName)}</td>
          <td><span class="badge ${typeBadge[e.type] || "badge-primary"}">${escapeHTML(capitalize(e.type))}</span></td>
          <td class="font-600">${qtyDisplay}</td>
          <td class="font-600">${escapeHTML(formatBaseQty(e.balanceAfterBase, e.baseUnit))}</td>
          <td class="text-xs">${escapeHTML(e.staffName || e.staffUid)}</td>
          <td style="text-align:left; font-size:12px">
            ${escapeHTML(e.note || "—")}
            ${e.correctsEntryId ? `<div class="text-xs text-muted">Corrects: <code>${escapeHTML(e.correctsEntryId)}</code></div>` : ""}
          </td>
          <td style="text-align:right">
            ${
              e.type !== INVENTORY_LEDGER_TYPES.EXHAUSTED
                ? `<button class="btn btn-ghost btn-sm" onclick="ADMIN_APP.openCorrectionModal('${escapeHTML(e.entryId)}')">Correct</button>`
                : "—"
            }
          </td>
        </tr>
      `;
      })
      .join("");
  },

  setInvFilter(key, value) {
    this.invFilters[key] = value;
    this.refreshInventoryViewOnly();
  },

  refreshInventoryViewOnly() {
    const stockBody = document.getElementById("inventory-stock-tbody");
    if (stockBody) {
      stockBody.innerHTML = this.renderInventoryStockRowsHTML(this.inventoryItems);
    }
    const ledgerBody = document.getElementById("inventory-ledger-tbody");
    if (ledgerBody) {
      ledgerBody.innerHTML = this.renderInventoryLedgerRowsHTML(this.inventoryLedger);
    }
    const itemSel = document.getElementById("inv-filter-item");
    if (itemSel) {
      itemSel.innerHTML = `<option value="all">All Materials</option>${this.inventoryItems
        .map(
          (i) =>
            `<option value="${escapeHTML(i.itemId)}" ${this.invFilters.itemId === i.itemId ? "selected" : ""}>${escapeHTML(i.name)}</option>`
        )
        .join("")}`;
    }
    const staffSel = document.getElementById("inv-filter-staff");
    if (staffSel) {
      const staffOptions = Array.from(
        new Map(this.inventoryLedger.map((e) => [e.staffUid, e.staffName || e.staffUid])).entries()
      );
      staffSel.innerHTML = `<option value="all">All Staff</option>${staffOptions
        .map(
          ([uid, name]) =>
            `<option value="${escapeHTML(uid)}" ${this.invFilters.staffUid === uid ? "selected" : ""}>${escapeHTML(name)}</option>`
        )
        .join("")}`;
    }
  },

  openReceiveStockModal(itemId = "") {
    const existing = itemId ? this.inventoryItems.find((i) => i.itemId === itemId) : null;
    const modalId = "receive-stock-modal";
    document.getElementById(modalId)?.remove();

    const allowedUnits = existing
      ? Object.entries(INVENTORY_UNITS)
          .filter(([, spec]) => spec.baseUnit === existing.baseUnit)
          .map(([u]) => u)
      : Object.keys(INVENTORY_UNITS);

    const bodyHtml = `
      <div class="form-group mb-3">
        <label>Material Name</label>
        <input type="text" id="rec-name" class="form-control" value="${escapeHTML(existing?.name || "")}" ${existing ? "readonly" : ""} placeholder="e.g. Potato" />
      </div>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Quantity</label>
          <input type="number" step="any" min="0.001" id="rec-qty" class="form-control" placeholder="e.g. 1" />
        </div>
        <div class="form-group mb-0">
          <label>Unit</label>
          <select id="rec-unit" class="form-control">
            ${allowedUnits.map((u) => `<option value="${u}">${u}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-group mb-3">
        <label>Low-Stock Threshold (optional, in base unit)</label>
        <input type="number" min="1" id="rec-threshold" class="form-control" value="${existing?.lowStockThreshold ?? ""}" placeholder="e.g. 500" />
      </div>
      <div class="form-group mb-4">
        <label>Note (optional)</label>
        <input type="text" id="rec-note" class="form-control" placeholder="Supplier / batch note" />
      </div>
      <button class="btn btn-primary btn-full" onclick="ADMIN_APP.submitReceiveStock('${escapeHTML(itemId)}', '${modalId}')">Record Stock Received</button>
    `;

    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Record Incoming Stock", bodyHtml));
    openModal(modalId);
  },

  async submitReceiveStock(itemId, modalId) {
    const name = document.getElementById("rec-name").value.trim();
    const qty = Number(document.getElementById("rec-qty").value);
    const unit = document.getElementById("rec-unit").value;
    const thresholdRaw = document.getElementById("rec-threshold").value.trim();
    const note = document.getElementById("rec-note").value.trim();

    if (!itemId && !name) return showToast("Enter a material name.", "error");
    if (!Number.isFinite(qty) || qty <= 0) return showToast("Enter a valid positive quantity.", "error");

    const payload = {
      vendorId: this.activeVendorId,
      itemId: itemId || undefined,
      name: itemId ? undefined : name,
      qty,
      unit,
      note
    };
    if (thresholdRaw !== "") {
      payload.lowStockThreshold = Number(thresholdRaw);
    }

    try {
      const res = await callFunction("recordStockReceived", payload);
      closeModal(modalId);
      showToast(`Recorded receipt for ${res.name}. Remaining: ${formatBaseQty(res.currentQty, res.baseUnit)}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to record stock receipt.", "error");
    }
  },

  openConsumeStockModal(itemId) {
    const item = this.inventoryItems.find((i) => i.itemId === itemId);
    if (!item) return;
    const modalId = "consume-stock-modal";
    document.getElementById(modalId)?.remove();

    const allowedUnits = Object.entries(INVENTORY_UNITS)
      .filter(([, spec]) => spec.baseUnit === item.baseUnit)
      .map(([u]) => u);

    const bodyHtml = `
      <p class="text-sm text-muted mb-3">
        Material: <strong>${escapeHTML(item.name)}</strong> • Available: <strong>${escapeHTML(formatBaseQty(item.currentQty, item.baseUnit))}</strong>
      </p>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Quantity Consumed</label>
          <input type="number" step="any" min="0.001" id="con-qty" class="form-control" placeholder="e.g. 250" />
        </div>
        <div class="form-group mb-0">
          <label>Unit</label>
          <select id="con-unit" class="form-control">
            ${allowedUnits.map((u) => `<option value="${u}">${u}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-group mb-4">
        <label>Note (optional)</label>
        <input type="text" id="con-note" class="form-control" placeholder="e.g. Morning prep" />
      </div>
      <button class="btn btn-primary btn-full" onclick="ADMIN_APP.submitConsumeStock('${escapeHTML(itemId)}', '${modalId}')">Record Consumption</button>
    `;

    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Record Stock Consumption", bodyHtml));
    openModal(modalId);
  },

  async submitConsumeStock(itemId, modalId) {
    const qty = Number(document.getElementById("con-qty").value);
    const unit = document.getElementById("con-unit").value;
    const note = document.getElementById("con-note").value.trim();

    if (!Number.isFinite(qty) || qty <= 0) return showToast("Enter a valid positive quantity.", "error");

    try {
      const res = await callFunction("recordStockConsumed", { itemId, qty, unit, note });
      closeModal(modalId);
      showToast(`Consumed! Remaining ${res.name}: ${formatBaseQty(res.currentQty, res.baseUnit)}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to record consumption.", "error");
    }
  },

  async markItemExhausted(itemId) {
    const item = this.inventoryItems.find((i) => i.itemId === itemId);
    if (!item) return;
    if (!confirm(`Mark '${item.name}' as exhausted? All previous receipts and history will be preserved.`)) return;

    try {
      await callFunction("markStockExhausted", { itemId });
      showToast(`${item.name} marked as exhausted.`, "warning");
    } catch (err) {
      showToast(err.message || "Could not mark item exhausted.", "error");
    }
  },

  openCorrectionModal(entryId) {
    const entry = this.inventoryLedger.find((e) => e.entryId === entryId);
    if (!entry) return;
    const modalId = "correct-stock-modal";
    document.getElementById(modalId)?.remove();

    const allowedUnits = Object.entries(INVENTORY_UNITS)
      .filter(([, spec]) => spec.baseUnit === entry.baseUnit)
      .map(([u]) => u);

    const bodyHtml = `
      <p class="text-sm text-muted mb-3">
        Correcting entry <code>${escapeHTML(entry.entryId)}</code> for <strong>${escapeHTML(entry.itemName)}</strong>.<br/>
        Original entry is preserved permanently; this creates a traceable correction entry.
      </p>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Adjustment Delta (+ or −)</label>
          <input type="number" step="any" id="cor-delta" class="form-control" placeholder="e.g. -50 or +100" />
        </div>
        <div class="form-group mb-0">
          <label>Unit</label>
          <select id="cor-unit" class="form-control">
            ${allowedUnits.map((u) => `<option value="${u}">${u}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-group mb-4">
        <label>Mandatory Reason</label>
        <input type="text" id="cor-reason" class="form-control" placeholder="Explain why this correction is needed" required />
      </div>
      <button class="btn btn-primary btn-full" onclick="ADMIN_APP.submitCorrection('${escapeHTML(entry.itemId)}', '${escapeHTML(entry.entryId)}', '${modalId}')">Submit Traceable Correction</button>
    `;

    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Record Stock Correction", bodyHtml));
    openModal(modalId);
  },

  async submitCorrection(itemId, correctsEntryId, modalId) {
    const deltaQty = Number(document.getElementById("cor-delta").value);
    const unit = document.getElementById("cor-unit").value;
    const reason = document.getElementById("cor-reason").value.trim();

    if (!Number.isFinite(deltaQty) || deltaQty === 0) {
      return showToast("Enter a non-zero adjustment delta.", "error");
    }
    if (reason.length < 3) {
      return showToast("Please enter a correction reason (min 3 characters).", "error");
    }

    try {
      const res = await callFunction("recordStockCorrection", {
        itemId,
        correctsEntryId,
        deltaQty,
        unit,
        reason
      });
      closeModal(modalId);
      const baseUnit = this.inventoryItems.find((i) => i.itemId === itemId)?.baseUnit || "";
      showToast(`Correction recorded. New balance: ${formatBaseQty(res.currentQty, baseUnit)}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to record correction.", "error");
    }
  },

  // ─── REVIEWS View ─────────────────────────────────────────────
  async renderReviews() {
    const reviews = await DB.getVendorReviews(this.activeVendorId);

    if (reviews.length === 0) {
      return `
        <div class="page-header" data-reveal><h1 class="page-title">Customer Reviews</h1></div>
        <div class="empty-state" data-reveal><p>No reviews received yet.</p></div>
      `;
    }

    return `
      <div class="page-header" data-reveal>
        <h1 class="page-title">Customer Reviews</h1>
      </div>

      <div class="grid grid-cols-1 md-grid-cols-2 lg-grid-cols-3 gap-4" data-reveal>
        ${reviews
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
          .map(
            (r) => `
           <div class="admin-review-card">
              <div class="flex justify-between items-center mb-2">
                 <div class="font-600">${escapeHTML(r.userName)}</div>
                 <div class="text-xs text-muted">${formatDate(r.createdAt)}</div>
              </div>
              <div class="text-warning text-lg mb-2">
                 ${"★".repeat(Math.floor(r.rating))}${"☆".repeat(5 - Math.floor(r.rating))} <span class="text-sm font-600 text-dark">(${Number(r.rating)})</span>
              </div>
              ${r.comment ? `<div class="bg-surface p-3 rounded-sm text-sm mt-2">"${escapeHTML(r.comment)}"</div>` : ""}
              <div class="flex gap-4 mt-3 pt-3 border-t border-dashed border-gray-200">
                <div class="text-xs">Food: ${Number(r.metrics?.food || 0)}</div>
                <div class="text-xs">Speed: ${Number(r.metrics?.speed || 0)}</div>
                <div class="text-xs">Value: ${Number(r.metrics?.value || 0)}</div>
              </div>
           </div>
        `
          )
          .join("")}
      </div>
    `;
  },

  // ─── PROFILE View ─────────────────────────────────────────────
  async renderProfile() {
    const session = this.session || getSession();
    const vendor = await DB.getVendor(this.activeVendorId);
    const perms = session.role === ROLES.OWNER
      ? { orders: true, menu: true, inventory: true }
      : session.permissions || {};

    return `
      <div class="page-header" data-reveal>
        <h1 class="page-title">Staff Profile</h1>
        <p class="page-subtitle">Restaurant assignment, permissions, and session controls</p>
      </div>

      <div class="profile-card card mb-6" data-reveal>
        <div class="card-body flex flex-col items-center text-center py-8">
          <div class="user-avatar mb-4" style="width:80px; height:80px; font-size:40px; background:var(--surface); border:2px solid var(--primary); overflow:hidden; display:flex; align-items:center; justify-content:center;">
            ${vendor?.logo ? `<img src="${escapeHTML(vendor.logo)}" alt="Logo" style="width:80%; height:80%; object-fit:contain" />` : escapeHTML(vendor?.emoji || "👨‍🍳")}
          </div>
          <h2 class="text-xl font-700">${escapeHTML(session.name || "Staff")}</h2>
          <p class="text-muted mb-4">${escapeHTML(vendor?.name || this.activeVendorId)}</p>

          <div class="flex gap-2 mb-6 flex-wrap justify-center">
            <span class="badge ${perms.orders ? "badge-success" : "badge-error"}">Orders: ${perms.orders ? "Allowed" : "Denied"}</span>
            <span class="badge ${perms.menu ? "badge-success" : "badge-error"}">Menu: ${perms.menu ? "Allowed" : "Denied"}</span>
            <span class="badge ${perms.inventory ? "badge-success" : "badge-error"}">Inventory: ${perms.inventory ? "Allowed" : "Denied"}</span>
          </div>

          <div class="w-full" style="max-width:360px">
            ${
              this.hasPerm("orders")
                ? `<button class="btn ${vendor?.isOpen ? "btn-success" : "btn-outline"} btn-full mb-3" onclick="ADMIN_APP.toggleShopClosed()">
                     ${vendor?.isOpen ? "🟢 Shop is Open" : "🔴 Shop is Closed"}
                   </button>`
                : ""
            }
            <button class="btn btn-danger btn-full" onclick="ADMIN_APP.cleanup(); performLogout()">
              🚪 Logout from Portal
            </button>
          </div>
        </div>
      </div>

      <div class="card" data-reveal>
        <div class="card-header"><h3 class="font-600">Account Details</h3></div>
        <div class="card-body">
          <div class="flex justify-between py-2 border-b border-dashed">
            <span class="text-muted">Email</span>
            <span class="font-500">${escapeHTML(session.email)}</span>
          </div>
          <div class="flex justify-between py-2 border-b border-dashed">
            <span class="text-muted">Role</span>
            <span class="font-500">${escapeHTML(capitalize(session.role))}</span>
          </div>
          <div class="flex justify-between py-2">
            <span class="text-muted">Restaurant</span>
            <span class="font-500">${escapeHTML(vendor?.name || RESTAURANT_NAME)}</span>
          </div>
        </div>
      </div>
    `;
  }
};

document.addEventListener("DOMContentLoaded", () => ADMIN_APP.init());
