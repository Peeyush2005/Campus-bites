// ============================================================
//  Kuksi — js/owner.js
//  Single-restaurant Owner / Administrator Console:
//   - Live orders, payments/refunds, token records (scoped to Kuksi)
//   - Live inventory & append-only ledger monitoring
//   - Full Menu Manager: add, edit (with expectedUpdatedAt concurrency),
//     availability toggle, archive/restore (no hard delete), reorder,
//     category CRUD, photos, descriptions, IST schedules, specials
//   - Staff & student account management (pinned to Kuksi)
//   - Audit logs & reconciled CSV reports
// ============================================================

const OWNER_APP = {
  currentRoute: "overview",
  menuTab: "active", // "active" | "categories" | "archived"
  menuSearchQuery: "",
  session: null,
  restaurant: null,
  users: [],
  orders: [],
  payments: [],
  tokens: [],
  inventoryItems: [],
  inventoryLedger: [],
  auditLogs: [],
  menuItems: [],
  features: FEATURES,
  refundPolicy: DEFAULT_REFUND_POLICY,
  filters: {
    orderStatus: "all",
    paymentStatus: "all",
    tokenStatus: "all",
    invItemId: "all",
    invStaffUid: "all",
    invDate: "",
    auditActor: "all",
    reportFrom: "",
    reportTo: ""
  },
  _unsubs: [],

  async init() {
    const session = await protectRoute([ROLES.OWNER]);
    if (!session) return;
    this.session = session;

    const nameEl = document.getElementById("owner-name");
    if (nameEl) nameEl.textContent = session.name || "Owner";
    const avaEl = document.getElementById("owner-avatar");
    if (avaEl && session.name) avaEl.textContent = session.name.charAt(0).toUpperCase();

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

    await this.loadInitialData();
    this.startRealtimeListeners();
    await this.navigate("overview");
  },

  async loadInitialData() {
    const [restaurant, users, menuItems, features, refundPolicy] = await Promise.all([
      DB.getRestaurant(),
      DB.getAllUsers(),
      DB.getMenuItems(RESTAURANT_ID, true),
      DB.getFeatures(),
      DB.getRefundPolicy()
    ]);
    this.restaurant = restaurant;
    this.users = users;
    this.menuItems = menuItems;
    this.features = features;
    this.refundPolicy = refundPolicy;
  },

  startRealtimeListeners() {
    this.cleanup();
    this._unsubs.push(
      listenToRestaurant((rest) => {
        this.restaurant = rest;
        if (["overview", "menu"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToAllRestaurantMenuItems((items) => {
        this.menuItems = items;
        if (this.currentRoute === "menu") {
          this.refreshSilently();
        }
      }),
      listenToRestaurantOrders((orders) => {
        this.orders = orders;
        if (["overview", "orders", "reports"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToRestaurantPayments((payments) => {
        this.payments = payments;
        if (["overview", "payments", "reports"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToRestaurantTokens((tokens) => {
        this.tokens = tokens;
        if (["overview", "tokens"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToInventoryItems(RESTAURANT_ID, (items) => {
        this.inventoryItems = items;
        if (["overview", "inventory", "reports"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToInventoryLedger(RESTAURANT_ID, (entries) => {
        this.inventoryLedger = entries;
        if (this.currentRoute === "inventory") {
          this.refreshSilently();
        }
      }),
      listenToRestaurantAuditLogs((logs) => {
        this.auditLogs = logs;
        if (this.currentRoute === "audit") {
          this.refreshSilently();
        }
      })
    );
  },

  cleanup() {
    this._unsubs.forEach((u) => {
      if (typeof u === "function") u();
    });
    this._unsubs = [];
  },

  getCategories() {
    return normalizeCategories(this.restaurant?.categories);
  },

  getActiveMenuItems() {
    return this.menuItems
      .filter((i) => i.archived !== true)
      .sort((a, b) => {
        const sa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 0;
        const sb = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 0;
        if (sa !== sb) return sa - sb;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
  },

  getArchivedMenuItems() {
    return this.menuItems
      .filter((i) => i.archived === true)
      .sort((a, b) => String(b.archivedAt || b.updatedAt || "").localeCompare(String(a.archivedAt || a.updatedAt || "")));
  },

  _shouldSkipSilentRefresh() {
    const active = document.activeElement;
    if (active && (active.id === "owner-menu-search" || active.id === "new-category-name")) {
      return true;
    }
    return false;
  },

  async refreshSilently() {
    if (this._shouldSkipSilentRefresh()) return;
    const view = document.getElementById("owner-view");
    if (!view) return;
    try {
      view.innerHTML = await this.renderRouteHTML(this.currentRoute);
      initScrollReveal();
      if (this.currentRoute === "menu") {
        this.bindMenuSearch();
      }
    } catch (err) {
      console.warn("Owner silent refresh failed:", err.message);
    }
  },

  async navigate(route) {
    this.currentRoute = route;
    document.querySelectorAll("[data-route]").forEach((el) => {
      if (el.getAttribute("data-route") === route) el.classList.add("active");
      else el.classList.remove("active");
    });

    const view = document.getElementById("owner-view");
    view.innerHTML = `<div style="text-align:center; padding:100px;"><span class="loader-spinner" style="display:inline-block"></span></div>`;

    try {
      if (route === "accounts") this.users = await DB.getAllUsers();
      if (route === "menu") {
        const [rest, items] = await Promise.all([
          DB.getRestaurant(),
          DB.getMenuItems(RESTAURANT_ID, true)
        ]);
        this.restaurant = rest;
        this.menuItems = items;
      }
      if (route === "overview") this.restaurant = await DB.getRestaurant();

      view.innerHTML = await this.renderRouteHTML(route);
      initScrollReveal();
      if (route === "menu") {
        this.bindMenuSearch();
      }
    } catch (err) {
      console.error(err);
      view.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div><h3>Error loading view</h3><p>${escapeHTML(err.message)}</p></div>`;
    }
  },

  async renderRouteHTML(route) {
    switch (route) {
      case "overview":
        return this.renderOverview();
      case "orders":
        return this.renderOrders();
      case "payments":
        return this.renderPayments();
      case "tokens":
        return this.renderTokens();
      case "inventory":
        return this.renderInventory();
      case "menu":
        return this.renderMenu();
      case "accounts":
        return this.renderAccounts();
      case "audit":
        return this.renderAudit();
      case "reports":
        return this.renderReports();
      default:
        return this.renderOverview();
    }
  },

  computePaymentTotals(paymentsList) {
    const capturedStatuses = ["captured", "refunded", "partially_refunded"];
    const captured = paymentsList.filter((p) => capturedStatuses.includes(p.status));
    const grossPaise = captured.reduce((s, p) => {
      return s + (Number.isInteger(p.amountPaise) ? p.amountPaise : toPaise(p.amount));
    }, 0);
    const refundedPaise = captured.reduce((s, p) => s + toPaise(p.refundedAmount || 0), 0);
    const netPaise = grossPaise - refundedPaise;
    return {
      count: captured.length,
      grossPaise,
      refundedPaise,
      netPaise,
      grossCaptured: grossPaise / 100,
      totalRefunded: refundedPaise / 100,
      netRevenue: netPaise / 100
    };
  },

  // ─── OVERVIEW ─────────────────────────────────────────────────
  renderOverview() {
    const totals = this.computePaymentTotals(this.payments);
    const activeOrders = this.orders.filter((o) => ACTIVE_ORDER_STATUSES.includes(o.status)).length;
    const activeTokens = this.tokens.filter(
      (t) => t.status === TOKEN_STATUS.ACTIVE || t.status === TOKEN_STATUS.VERIFIED
    ).length;
    const exhaustedStock = this.inventoryItems.filter(
      (i) => i.status === INVENTORY_STATUS.EXHAUSTED
    ).length;
    const staffCount = this.users.filter((u) => u.role === ROLES.STAFF && u.vendorId === RESTAURANT_ID).length;
    const studentCount = this.users.filter(
      (u) => u.role === ROLES.STUDENT || u.role === ROLES.FACULTY
    ).length;
    const activeMenuCount = this.getActiveMenuItems().length;

    const rest = this.restaurant;
    const isOpen = rest?.isOpen === true;
    const policyRules = this.refundPolicy?.rules || DEFAULT_REFUND_POLICY.rules;

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">${escapeHTML(RESTAURANT_NAME)} Owner Console</h1>
          <p class="page-subtitle">Live monitoring for orders, payments, tokens, menu, inventory, and staff</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <button class="btn btn-primary btn-sm" onclick="OWNER_APP.navigate('menu')">🍔 Manage Menu (${activeMenuCount})</button>
          <button class="btn btn-accent btn-sm" onclick="OWNER_APP.openCreateStaffModal()">+ Create Staff</button>
          <button class="btn btn-outline btn-sm" onclick="OWNER_APP.navigate('reports')">📈 Reports &amp; CSV</button>
        </div>
      </div>

      ${
        this.refundPolicy?.unapprovedDefault
          ? `<div class="card mb-6" style="border-color:var(--warning); background:var(--warning-bg)" data-reveal>
               <div class="card-body" style="color:var(--warning); font-size:13px">
                 <strong>⚠️ ${escapeHTML(this.refundPolicy.notice || "UNAPPROVED DEFAULT: awaiting client policy")}</strong> —
                 Pending: ${Number(policyRules.pending ?? 100)}% · Accepted: ${Number(policyRules.accepted ?? 100)}% · Preparing: ${Number(policyRules.preparing ?? 50)}% · Ready/Verified/Completed: 0%
               </div>
             </div>`
          : ""
      }

      <div class="card mb-6" data-reveal>
        <div class="card-header">
          <h3 class="font-600">Restaurant Status</h3>
          <span class="text-xs text-muted">Toggle accepting orders remotely</span>
        </div>
        <div class="card-body">
          <div class="invoice-item" style="margin-bottom:0; flex-wrap:wrap; gap:12px">
            <div>
              <div class="font-700">${escapeHTML(rest?.name || RESTAURANT_NAME)}</div>
              <div class="text-xs text-muted">
                Active orders: ${activeOrders}
                ${rest?.reviewCount > 0 ? ` • Rating: ★ ${Number(rest.rating || 0).toFixed(1)} (${Number(rest.reviewCount)})` : ""}
                • Missed: ${Number(rest?.missedOrdersCount || 0)}
              </div>
            </div>
            <button id="owner-restaurant-toggle" class="btn ${isOpen ? "btn-success" : "btn-outline"}" onclick="OWNER_APP.toggleRestaurantOpen(${!isOpen})">
              ${isOpen ? "🟢 Open — Accepting Orders" : "🔴 Closed — Click to Open"}
            </button>
          </div>
        </div>
      </div>

      <div class="stats-grid mb-6" data-reveal>
        <div class="stat-card">
          <div class="stat-label">Net Revenue</div>
          <div class="stat-value text-success">${formatPaise(totals.netPaise)}</div>
          <div class="text-xs text-muted">Gross ${formatPaise(totals.grossPaise)} − Refunded ${formatPaise(totals.refundedPaise)}</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Active Orders</div>
          <div class="stat-value text-primary">${activeOrders}</div>
          <div class="text-xs text-muted">${this.orders.length} total orders</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Active Tokens</div>
          <div class="stat-value text-warning">${activeTokens}</div>
          <div class="text-xs text-muted">${this.tokens.length} total issued</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Exhausted Stock</div>
          <div class="stat-value text-error">${exhaustedStock}</div>
          <div class="text-xs text-muted">${this.inventoryItems.length} tracked materials</div>
        </div>
        <div class="stat-card">
          <div class="stat-label">Accounts</div>
          <div class="stat-value text-primary">${staffCount} / ${studentCount}</div>
          <div class="text-xs text-muted">Staff / Students &amp; Faculty</div>
        </div>
      </div>
    `;
  },

  async toggleRestaurantOpen(isOpen) {
    try {
      await callFunction("staffToggleVendorOpen", { vendorId: RESTAURANT_ID, isOpen });
      this.restaurant = await DB.getRestaurant();
      showToast(`${RESTAURANT_NAME} is now ${isOpen ? "Open" : "Closed"}.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to update restaurant status.", "error");
    }
  },

  // ─── LIVE ORDERS ──────────────────────────────────────────────
  renderOrders() {
    const filtered = this.orders.filter(
      (o) => this.filters.orderStatus === "all" || o.status === this.filters.orderStatus
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Live Orders &amp; Status</h1>
          <p class="page-subtitle">Monitor and manage orders for ${escapeHTML(RESTAURANT_NAME)}</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('orderStatus', this.value)">
            <option value="all" ${this.filters.orderStatus === "all" ? "selected" : ""}>All Statuses</option>
            ${Object.values(ORDER_STATUS)
              .map(
                (st) =>
                  `<option value="${st}" ${this.filters.orderStatus === st ? "selected" : ""}>${escapeHTML(capitalize(st.replace("_", " ")))}</option>`
              )
              .join("")}
          </select>
        </div>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Order</th>
                <th style="text-align:left">Customer</th>
                <th style="text-align:left">Items</th>
                <th>Total</th>
                <th>Status</th>
                <th>Token / Paper #</th>
                <th style="text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length
                  ? filtered
                      .map((o) => {
                        const canRefund =
                          o.paymentStatus === "paid" &&
                          o.status !== ORDER_STATUS.REFUNDED &&
                          o.status !== ORDER_STATUS.CANCELLED;
                        return `
                        <tr>
                          <td style="text-align:left">
                            <div class="font-700">${escapeHTML(o.orderId)}</div>
                            <div class="text-xs text-muted">${formatDateTime(o.createdAt)}</div>
                          </td>
                          <td style="text-align:left">
                            <div class="font-600">${escapeHTML(o.userName || o.userEmail || o.userId)}</div>
                          </td>
                          <td style="text-align:left; font-size:12px">${(o.items || []).map((i) => `${Number(i.qty)}x ${escapeHTML(i.name)}`).join(", ")}</td>
                          <td class="font-700">${formatPrice(o.totalAmount)}</td>
                          <td>${statusBadgeHTML(o.status)}</td>
                          <td class="text-xs">
                            ${o.pickupToken ? `Digital: <strong>#${escapeHTML(o.pickupToken)}</strong>` : "—"}
                            ${o.paperTokenNumber ? `<br/>Paper: <strong>#${escapeHTML(o.paperTokenNumber)}</strong>` : ""}
                          </td>
                          <td style="text-align:right">
                            ${
                              canRefund
                                ? `<button class="btn btn-danger btn-sm" onclick="OWNER_APP.openRefundModal('${escapeHTML(o.orderId)}')">Refund</button>`
                                : "—"
                            }
                          </td>
                        </tr>
                      `;
                      })
                      .join("")
                  : `<tr><td colspan="7" class="text-muted" style="padding:28px">No orders match the selected filter.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  // ─── PAYMENTS & REFUNDS ───────────────────────────────────────
  renderPayments() {
    const filtered = this.payments.filter(
      (p) => this.filters.paymentStatus === "all" || p.status === this.filters.paymentStatus
    );
    const totals = this.computePaymentTotals(filtered);

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Payments &amp; Refund History</h1>
          <p class="page-subtitle">Gross: ${formatPaise(totals.grossPaise)} • Refunded: ${formatPaise(totals.refundedPaise)} • Net: ${formatPaise(totals.netPaise)}</p>
        </div>
        <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('paymentStatus', this.value)">
          <option value="all" ${this.filters.paymentStatus === "all" ? "selected" : ""}>All Payment States</option>
          ${["captured", "refunded", "partially_refunded", "failed", "created"]
            .map(
              (st) =>
                `<option value="${st}" ${this.filters.paymentStatus === st ? "selected" : ""}>${escapeHTML(capitalize(st.replace("_", " ")))}</option>`
            )
            .join("")}
        </select>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Payment / Order</th>
                <th>Amount</th>
                <th>Refunded</th>
                <th>Status</th>
                <th style="text-align:left">Gateway / Transaction Ref</th>
                <th style="text-align:right">Action</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length
                  ? filtered
                      .map(
                        (p) => `
                      <tr>
                        <td style="text-align:left">
                          <div class="font-600">${escapeHTML(p.paymentId)}</div>
                          <div class="text-xs text-muted">${escapeHTML(p.orderId)} • ${formatDateTime(p.createdAt)}</div>
                        </td>
                        <td class="font-700">${formatPrice(p.amount)}</td>
                        <td class="${Number(p.refundedAmount || 0) > 0 ? "text-error font-600" : "text-muted"}">${formatPrice(p.refundedAmount || 0)}</td>
                        <td><span class="badge ${p.status === "captured" ? "badge-success" : p.status === "failed" ? "badge-error" : "badge-warning"}">${escapeHTML(p.status)}</span></td>
                        <td style="text-align:left; font-size:12px">
                          <div>RZP Order: <code>${escapeHTML(p.razorpayOrderId || "—")}</code></div>
                          <div>Txn Ref: <code>${escapeHTML(p.transactionRef || p.razorpayPaymentId || "—")}</code></div>
                          ${
                            Array.isArray(p.refunds) && p.refunds.length
                              ? p.refunds
                                  .map(
                                    (r) =>
                                      `<div class="text-xs text-muted">Refund ${formatPrice(r.amount)} (${escapeHTML(r.refundRef || "—")}) — ${escapeHTML(r.reason || "")}</div>`
                                  )
                                  .join("")
                              : ""
                          }
                        </td>
                        <td style="text-align:right">
                          ${
                            p.status === "captured"
                              ? `<button class="btn btn-danger btn-sm" onclick="OWNER_APP.openRefundModal('${escapeHTML(p.orderId)}')">Issue Refund</button>`
                              : "—"
                          }
                        </td>
                      </tr>
                    `
                      )
                      .join("")
                  : `<tr><td colspan="6" class="text-muted" style="padding:28px">No payment records found.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  openRefundModal(orderId) {
    const order = this.orders.find((o) => o.orderId === orderId);
    if (!order) return showToast("Order not found.", "error");
    const modalId = "owner-refund-modal";
    document.getElementById(modalId)?.remove();

    const policyPct = Number(this.refundPolicy?.rules?.[order.status] ?? 100);
    const bodyHtml = `
      <p class="text-sm text-muted mb-3">
        Order <strong>${escapeHTML(order.orderId)}</strong> (${escapeHTML(order.status)}) • Paid: <strong>${formatPrice(order.totalAmount)}</strong>
      </p>
      ${
        this.refundPolicy?.unapprovedDefault
          ? `<div class="badge badge-warning mb-3">${escapeHTML(this.refundPolicy.notice)}</div>`
          : ""
      }
      <div class="form-group mb-3">
        <label>Refund Percentage (%)</label>
        <input type="number" id="ref-pct" class="form-control" min="0" max="100" value="${policyPct}" />
      </div>
      <div class="form-group mb-4">
        <label>Refund Reason</label>
        <input type="text" id="ref-reason" class="form-control" placeholder="e.g. Customer complaint / item unavailable" required />
      </div>
      <button class="btn btn-danger btn-full" onclick="OWNER_APP.submitRefund('${escapeHTML(order.orderId)}', '${modalId}')">Confirm &amp; Issue Refund</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Issue Manual Refund", bodyHtml));
    openModal(modalId);
  },

  async submitRefund(orderId, modalId) {
    const overridePct = Number(document.getElementById("ref-pct").value);
    const reason = document.getElementById("ref-reason").value.trim();
    if (!Number.isFinite(overridePct) || overridePct < 0 || overridePct > 100) {
      return showToast("Enter a valid refund percentage (0-100).", "error");
    }
    if (!reason) return showToast("Enter a refund reason.", "error");

    try {
      const res = await callFunction("issueRefund", { orderId, overridePct, reason });
      closeModal(modalId);
      showToast(`Refund of ${formatPrice(res.refundAmount)} (${res.refundPct}%) processed.`, "success");
    } catch (err) {
      showToast(err.message || "Refund failed.", "error");
    }
  },

  // ─── TOKEN VERIFICATION RECORDS ───────────────────────────────
  renderTokens() {
    const filtered = this.tokens.filter(
      (t) => this.filters.tokenStatus === "all" || t.status === this.filters.tokenStatus
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Token Verification Records</h1>
          <p class="page-subtitle">Digital tokens, paper token numbers, verification timestamps, and invalidations</p>
        </div>
        <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('tokenStatus', this.value)">
          <option value="all" ${this.filters.tokenStatus === "all" ? "selected" : ""}>All Token States</option>
          ${Object.values(TOKEN_STATUS)
            .map(
              (st) =>
                `<option value="${st}" ${this.filters.tokenStatus === st ? "selected" : ""}>${escapeHTML(capitalize(st))}</option>`
            )
            .join("")}
        </select>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Token Code</th>
                <th>Order / Txn Ref</th>
                <th>Paper Token #</th>
                <th>Status</th>
                <th style="text-align:left">Verified By / Timestamps</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length
                  ? filtered
                      .map(
                        (t) => `
                      <tr>
                        <td style="text-align:left">
                          <div class="font-700" style="font-size:16px">#${escapeHTML(t.code)}</div>
                          <div class="text-xs text-muted">${escapeHTML(t.tokenId)}</div>
                        </td>
                        <td class="text-xs">
                          <div>${escapeHTML(t.orderId)}</div>
                          <code>${escapeHTML(t.transactionRef || "—")}</code>
                        </td>
                        <td class="font-700">${t.paperTokenNumber ? `#${escapeHTML(t.paperTokenNumber)}` : "—"}</td>
                        <td><span class="badge ${t.status === "active" ? "badge-success" : t.status === "verified" ? "badge-warning" : t.status === "used" ? "badge-primary" : "badge-error"}">${escapeHTML(t.status)}</span></td>
                        <td style="text-align:left; font-size:12px">
                          <div>Issued: ${formatDateTime(t.createdAt)}</div>
                          ${t.verifiedAt ? `<div>Verified: ${formatDateTime(t.verifiedAt)} (${escapeHTML(t.verifiedByName || t.verifiedBy || "")})</div>` : ""}
                          ${t.usedAt ? `<div>Completed: ${formatDateTime(t.usedAt)}</div>` : ""}
                          ${t.invalidatedReason ? `<div class="text-error">Invalidated: ${escapeHTML(t.invalidatedReason)}</div>` : ""}
                        </td>
                      </tr>
                    `
                      )
                      .join("")
                  : `<tr><td colspan="5" class="text-muted" style="padding:28px">No token records found.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  // ─── INVENTORY (REMOTE LIVE VIEW) ─────────────────────────────
  renderInventory() {
    const items = this.inventoryItems;
    const ledger = this.inventoryLedger.filter((e) => {
      if (this.filters.invItemId !== "all" && e.itemId !== this.filters.invItemId) return false;
      if (this.filters.invStaffUid !== "all" && e.staffUid !== this.filters.invStaffUid) return false;
      if (this.filters.invDate) {
        const ts = e.timestamp?.toDate ? e.timestamp.toDate() : new Date(e.createdAt || 0);
        const entryDate = Number.isNaN(ts.getTime()) ? "" : ts.toLocaleDateString("en-CA");
        if (entryDate !== this.filters.invDate) return false;
      }
      return true;
    });

    const lowStockItems =
      this.features?.lowStockAlerts === true
        ? items.filter(
            (i) =>
              i.lowStockThreshold !== null &&
              i.lowStockThreshold !== undefined &&
              Number(i.currentQty) <= Number(i.lowStockThreshold)
          )
        : [];

    const staffOptions = Array.from(
      new Map(this.inventoryLedger.map((e) => [e.staffUid, e.staffName || e.staffUid])).entries()
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Inventory Monitoring</h1>
          <p class="page-subtitle">Live stock receipts, consumption, remaining quantities, exhausted items, and immutable ledger</p>
        </div>
        <button class="btn btn-accent btn-sm" onclick="OWNER_APP.openReceiveStockModal()">+ Record Stock Received</button>
      </div>

      ${
        lowStockItems.length > 0
          ? `<div class="card mb-6" style="border-color:var(--warning); background:var(--warning-bg)" data-reveal>
               <div class="card-body" style="color:var(--warning)">
                 <strong>⚠️ Low Stock Alert:</strong> ${lowStockItems.map((i) => `${escapeHTML(i.name)} (${escapeHTML(formatBaseQty(i.currentQty, i.baseUnit))})`).join(", ")}
               </div>
             </div>`
          : ""
      }

      <div class="menu-table-wrapper mb-8" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Current Stock</h3>
          <span class="text-xs text-muted">${items.length} materials</span>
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
                <th>Last Updated By</th>
                <th style="text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                items.length
                  ? items
                      .map((i) => {
                        const isExhausted = i.status === INVENTORY_STATUS.EXHAUSTED;
                        const isZero = Number(i.currentQty) === 0;
                        const isLow =
                          this.features?.lowStockAlerts === true &&
                          i.lowStockThreshold !== null &&
                          i.lowStockThreshold !== undefined &&
                          Number(i.currentQty) <= Number(i.lowStockThreshold);
                        return `
                      <tr>
                        <td style="text-align:left" class="font-600">${escapeHTML(i.name)}</td>
                        <td>${escapeHTML(formatBaseQty(i.totalReceivedBase || 0, i.baseUnit))}</td>
                        <td>${escapeHTML(formatBaseQty(i.totalConsumedBase || 0, i.baseUnit))}</td>
                        <td class="font-700 ${isZero ? "text-error" : "text-primary"}">
                          ${escapeHTML(formatBaseQty(i.currentQty, i.baseUnit))}
                          ${
                            Number(i.netCorrectionBase || 0) !== 0
                              ? `<div class="text-xs text-muted">Adj: ${Number(i.netCorrectionBase) > 0 ? "+" : ""}${escapeHTML(formatBaseQty(i.netCorrectionBase, i.baseUnit))}</div>`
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
                        <td class="text-xs">${escapeHTML(i.lastUpdatedByName || "—")}<br/><span class="text-muted">${formatDateTime(i.updatedAt)}</span></td>
                        <td style="text-align:right">
                          <div class="flex justify-end gap-2 flex-wrap">
                            <button class="btn btn-outline btn-sm" onclick="OWNER_APP.openReceiveStockModal('${escapeHTML(i.itemId)}')">+ Receive</button>
                            ${
                              !isZero
                                ? `<button class="btn btn-primary btn-sm" onclick="OWNER_APP.openConsumeStockModal('${escapeHTML(i.itemId)}')">− Consume</button>`
                                : !isExhausted
                                ? `<button class="btn btn-danger btn-sm" onclick="OWNER_APP.markItemExhausted('${escapeHTML(i.itemId)}')">Mark Exhausted</button>`
                                : ""
                            }
                          </div>
                        </td>
                      </tr>
                    `;
                      })
                      .join("")
                  : `<tr><td colspan="7" class="text-muted" style="padding:28px">No inventory items recorded yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Inventory Ledger History</h3>
          <div class="flex gap-2 flex-wrap">
            <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('invItemId', this.value)">
              <option value="all">All Materials</option>
              ${this.inventoryItems.map((i) => `<option value="${escapeHTML(i.itemId)}" ${this.filters.invItemId === i.itemId ? "selected" : ""}>${escapeHTML(i.name)}</option>`).join("")}
            </select>
            <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('invStaffUid', this.value)">
              <option value="all">All Staff</option>
              ${staffOptions.map(([uid, name]) => `<option value="${escapeHTML(uid)}" ${this.filters.invStaffUid === uid ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}
            </select>
            <input type="date" class="form-control" style="width:auto; padding:6px 10px; font-size:13px" value="${escapeHTML(this.filters.invDate)}" onchange="OWNER_APP.setFilter('invDate', this.value)" />
          </div>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Timestamp</th>
                <th style="text-align:left">Material</th>
                <th>Type</th>
                <th>Qty</th>
                <th>Balance After</th>
                <th>Staff</th>
                <th style="text-align:left">Note / Trace</th>
                <th style="text-align:right">Correction</th>
              </tr>
            </thead>
            <tbody>
              ${
                ledger.length
                  ? ledger
                      .map((e) => {
                        const ts = e.timestamp?.toDate ? e.timestamp.toDate().toISOString() : e.createdAt;
                        return `
                        <tr>
                          <td style="text-align:left; font-size:12px">${formatDateTime(ts)}</td>
                          <td style="text-align:left" class="font-600">${escapeHTML(e.itemName)}</td>
                          <td><span class="badge badge-primary">${escapeHTML(capitalize(e.type))}</span></td>
                          <td>${e.type === "exhausted" ? "0" : `${Number(e.qty)} ${escapeHTML(e.unit)}`}</td>
                          <td class="font-600">${escapeHTML(formatBaseQty(e.balanceAfterBase, e.baseUnit))}</td>
                          <td class="text-xs">${escapeHTML(e.staffName || e.staffUid)}</td>
                          <td style="text-align:left; font-size:12px">
                            ${escapeHTML(e.note || "—")}
                            ${e.correctsEntryId ? `<div class="text-xs text-muted">Corrects: <code>${escapeHTML(e.correctsEntryId)}</code></div>` : ""}
                          </td>
                          <td style="text-align:right">
                            ${
                              e.type !== INVENTORY_LEDGER_TYPES.EXHAUSTED
                                ? `<button class="btn btn-ghost btn-sm" onclick="OWNER_APP.openCorrectionModal('${escapeHTML(e.entryId)}')">Correct</button>`
                                : "—"
                            }
                          </td>
                        </tr>
                      `;
                      })
                      .join("")
                  : `<tr><td colspan="8" class="text-muted" style="padding:28px">No ledger entries match filters.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  openReceiveStockModal(itemId = "") {
    const existing = itemId ? this.inventoryItems.find((i) => i.itemId === itemId) : null;
    const modalId = "owner-receive-stock-modal";
    document.getElementById(modalId)?.remove();
    const allowedUnits = existing
      ? Object.entries(INVENTORY_UNITS)
          .filter(([, spec]) => spec.baseUnit === existing.baseUnit)
          .map(([u]) => u)
      : Object.keys(INVENTORY_UNITS);
    const bodyHtml = `
      <div class="form-group mb-3">
        <label>Material Name</label>
        <input type="text" id="own-rec-name" class="form-control" value="${escapeHTML(existing?.name || "")}" ${existing ? "readonly" : ""} placeholder="e.g. Potato" />
      </div>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Quantity</label>
          <input type="number" step="any" min="0.001" id="own-rec-qty" class="form-control" placeholder="1" />
        </div>
        <div class="form-group mb-0">
          <label>Unit</label>
          <select id="own-rec-unit" class="form-control">
            ${allowedUnits.map((u) => `<option value="${u}">${u}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-group mb-4">
        <label>Note (optional)</label>
        <input type="text" id="own-rec-note" class="form-control" placeholder="Supplier / batch" />
      </div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitReceiveStock('${escapeHTML(itemId)}', '${modalId}')">Record Stock Received</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Record Incoming Stock", bodyHtml));
    openModal(modalId);
  },

  async submitReceiveStock(itemId, modalId) {
    const name = document.getElementById("own-rec-name").value.trim();
    const qty = Number(document.getElementById("own-rec-qty").value);
    const unit = document.getElementById("own-rec-unit").value;
    const note = document.getElementById("own-rec-note").value.trim();
    if ((!itemId && !name) || !Number.isFinite(qty) || qty <= 0) {
      return showToast("Enter material name and positive quantity.", "error");
    }
    try {
      await callFunction("recordStockReceived", {
        vendorId: RESTAURANT_ID,
        itemId: itemId || undefined,
        name: itemId ? undefined : name,
        qty,
        unit,
        note
      });
      closeModal(modalId);
      showToast("Stock receipt recorded.", "success");
    } catch (err) {
      showToast(err.message || "Failed to record stock.", "error");
    }
  },

  openConsumeStockModal(itemId) {
    const item = this.inventoryItems.find((i) => i.itemId === itemId);
    if (!item) return;
    const modalId = "owner-consume-stock-modal";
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
          <input type="number" step="any" min="0.001" id="own-con-qty" class="form-control" placeholder="250" />
        </div>
        <div class="form-group mb-0">
          <label>Unit</label>
          <select id="own-con-unit" class="form-control">
            ${allowedUnits.map((u) => `<option value="${u}">${u}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-group mb-4">
        <label>Note (optional)</label>
        <input type="text" id="own-con-note" class="form-control" placeholder="Prep batch" />
      </div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitConsumeStock('${escapeHTML(itemId)}', '${modalId}')">Record Consumption</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Record Stock Consumption", bodyHtml));
    openModal(modalId);
  },

  async submitConsumeStock(itemId, modalId) {
    const qty = Number(document.getElementById("own-con-qty").value);
    const unit = document.getElementById("own-con-unit").value;
    const note = document.getElementById("own-con-note").value.trim();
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
    if (!confirm(`Mark '${item.name}' as exhausted? All receipts and history will be preserved.`)) return;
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
    const modalId = "owner-correct-stock-modal";
    document.getElementById(modalId)?.remove();
    const allowedUnits = Object.entries(INVENTORY_UNITS)
      .filter(([, spec]) => spec.baseUnit === entry.baseUnit)
      .map(([u]) => u);
    const bodyHtml = `
      <p class="text-sm text-muted mb-3">
        Correcting entry <code>${escapeHTML(entry.entryId)}</code> for <strong>${escapeHTML(entry.itemName)}</strong>. Original entry is preserved permanently.
      </p>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Adjustment Delta (+ or −)</label>
          <input type="number" step="any" id="own-cor-delta" class="form-control" placeholder="-50 or +100" />
        </div>
        <div class="form-group mb-0">
          <label>Unit</label>
          <select id="own-cor-unit" class="form-control">
            ${allowedUnits.map((u) => `<option value="${u}">${u}</option>`).join("")}
          </select>
        </div>
      </div>
      <div class="form-group mb-4">
        <label>Mandatory Reason</label>
        <input type="text" id="own-cor-reason" class="form-control" placeholder="Explain why this correction is needed" required />
      </div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitCorrection('${escapeHTML(entry.itemId)}', '${escapeHTML(entry.entryId)}', '${modalId}')">Submit Traceable Correction</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Record Stock Correction", bodyHtml));
    openModal(modalId);
  },

  async submitCorrection(itemId, correctsEntryId, modalId) {
    const deltaQty = Number(document.getElementById("own-cor-delta").value);
    const unit = document.getElementById("own-cor-unit").value;
    const reason = document.getElementById("own-cor-reason").value.trim();
    if (!Number.isFinite(deltaQty) || deltaQty === 0) return showToast("Enter a non-zero delta.", "error");
    if (reason.length < 3) return showToast("Enter a correction reason (min 3 chars).", "error");
    try {
      const res = await callFunction("recordStockCorrection", { itemId, correctsEntryId, deltaQty, unit, reason });
      closeModal(modalId);
      const baseUnit = this.inventoryItems.find((i) => i.itemId === itemId)?.baseUnit || "";
      showToast(`Correction recorded. New balance: ${formatBaseQty(res.currentQty, baseUnit)}`, "success");
    } catch (err) {
      showToast(err.message || "Failed to record correction.", "error");
    }
  },

  // ─── MENU & CATEGORY MANAGER ──────────────────────────────────
  setMenuTab(tab) {
    this.menuTab = tab;
    this.refreshSilently();
  },

  renderMenu() {
    const activeItems = this.getActiveMenuItems();
    const archivedItems = this.getArchivedMenuItems();
    const categories = this.getCategories();

    let tabBody = "";
    if (this.menuTab === "categories") {
      tabBody = this.renderCategoriesTab(categories, activeItems, archivedItems);
    } else if (this.menuTab === "archived") {
      tabBody = this.renderArchivedTab(archivedItems);
    } else {
      tabBody = this.renderActiveMenuTab(categories, activeItems);
    }

    return `
      <div class="page-header flex justify-between items-center" style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">${escapeHTML(RESTAURANT_NAME)} Menu Manager</h1>
          <p class="page-subtitle">Owner control: items, pricing, categories, reorder, archive &amp; restore (all audit-logged)</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <button class="btn btn-outline btn-sm" onclick="OWNER_APP.setMenuTab('categories')">📂 Categories (${categories.length})</button>
          <button class="btn btn-accent btn-sm" onclick="OWNER_APP.openMenuItemModal()">+ Add Menu Item</button>
        </div>
      </div>

      <div class="order-filter-tabs mb-4" role="tablist">
        <button type="button" class="filter-tab ${this.menuTab === "active" ? "active" : ""}" onclick="OWNER_APP.setMenuTab('active')">
          Active Menu <span class="filter-tab-count">${activeItems.length}</span>
        </button>
        <button type="button" class="filter-tab ${this.menuTab === "categories" ? "active" : ""}" onclick="OWNER_APP.setMenuTab('categories')">
          Categories <span class="filter-tab-count">${categories.length}</span>
        </button>
        <button type="button" class="filter-tab ${this.menuTab === "archived" ? "active" : ""}" onclick="OWNER_APP.setMenuTab('archived')">
          Archived <span class="filter-tab-count">${archivedItems.length}</span>
        </button>
      </div>

      ${tabBody}
    `;
  },

  renderActiveMenuTab(categories, activeItems) {
    if (categories.length === 0 && activeItems.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-icon">🍽️</div>
          <h3>No categories or items yet</h3>
          <p>Start by creating a category, then add your menu items.</p>
          <button class="btn btn-primary mt-3" onclick="OWNER_APP.setMenuTab('categories')">Create First Category</button>
        </div>
      `;
    }

    const q = this.menuSearchQuery.trim().toLowerCase();
    const grouped = new Map();
    for (const item of activeItems) {
      const cat = String(item.category || "Uncategorized");
      if (!grouped.has(cat)) grouped.set(cat, []);
      grouped.get(cat).push(item);
    }
    const orderedCatNames = categories.map((c) => c.name);
    for (const cat of grouped.keys()) {
      if (!orderedCatNames.includes(cat)) orderedCatNames.push(cat);
    }

    const sectionsHtml = orderedCatNames
      .map((catName) => {
        const catItems = (grouped.get(catName) || []).filter((item) => {
          if (!q) return true;
          const hay = `${item.name || ""} ${item.description || ""} ${item.category || ""}`.toLowerCase();
          return hay.includes(q);
        });
        if (catItems.length === 0) return "";
        return `
          <div class="owner-menu-group mb-6">
            <div class="owner-menu-group-header">
              <h3 class="font-700">${escapeHTML(catName)}</h3>
              <span class="category-count">${catItems.length}</span>
            </div>
            <div class="owner-menu-list">
              ${catItems
                .map((item) => {
                  const globalIdx = activeItems.findIndex((x) => x.id === item.id);
                  const scheduleWindow = formatScheduleWindow(item.schedule);
                  const safeId = escapeHTML(item.id);
                  const thumb = item.photoUrl
                    ? `<img src="${escapeHTML(item.photoUrl)}" alt="${escapeHTML(item.name)}" class="owner-item-photo" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><span class="owner-item-emoji-fallback" style="display:none">${escapeHTML(item.emoji || "🍽️")}</span>`
                    : `<span>${escapeHTML(item.emoji || "🍽️")}</span>`;
                  return `
                    <div class="owner-menu-row" data-owner-item-id="${safeId}">
                      <div class="owner-menu-row-main">
                        <div class="item-emoji-box owner-item-media">${thumb}</div>
                        <div class="owner-menu-row-info">
                          <div class="owner-menu-row-title">
                            <span class="font-700">${escapeHTML(item.name)}</span>
                            ${item.isSpecial ? `<span class="badge" style="background:#FEF3C7;color:#92400E;font-size:10px">★ Special</span>` : ""}
                            ${scheduleWindow ? `<span class="badge" style="background:var(--info-bg);color:var(--info);font-size:10px">🕒 ${escapeHTML(scheduleWindow)}</span>` : ""}
                          </div>
                          ${item.description ? `<div class="text-xs text-muted owner-item-desc">${escapeHTML(item.description)}</div>` : ""}
                          <div class="owner-menu-row-meta">
                            <span class="font-700 text-primary">${formatPrice(item.price)}</span>
                            <span class="text-xs text-muted">⏱ ${Number(item.prepTime || 10)}m</span>
                            <button type="button" class="avail-toggle" data-state="${item.available === true}" onclick="OWNER_APP.toggleMenuAvail('${safeId}', ${!(item.available === true)})">
                              ${item.available === true ? "● Available" : "○ Sold Out"}
                            </button>
                          </div>
                        </div>
                      </div>
                      <div class="owner-menu-row-actions">
                        <button type="button" class="btn-icon-sm" title="Move up" aria-label="Move ${escapeHTML(item.name)} up" ${globalIdx <= 0 ? "disabled" : ""} onclick="OWNER_APP.moveMenuItem('${safeId}', -1)">↑</button>
                        <button type="button" class="btn-icon-sm" title="Move down" aria-label="Move ${escapeHTML(item.name)} down" ${globalIdx >= activeItems.length - 1 ? "disabled" : ""} onclick="OWNER_APP.moveMenuItem('${safeId}', 1)">↓</button>
                        <button type="button" class="btn btn-outline btn-sm" onclick="OWNER_APP.openMenuItemModal('${safeId}')">Edit</button>
                        <button type="button" class="btn btn-danger btn-sm" onclick="OWNER_APP.archiveMenuItem('${safeId}')">Archive</button>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="flex justify-between items-center mb-4 flex-wrap gap-2">
        <div class="search-bar" style="max-width:320px; width:100%">
          <span class="search-icon">🔍</span>
          <input type="text" id="owner-menu-search" placeholder="Search items..." value="${escapeHTML(this.menuSearchQuery)}" />
        </div>
        <span class="text-xs text-muted">Empty categories are hidden here. Use Categories tab to manage them.</span>
      </div>
      ${
        sectionsHtml ||
        `<div class="empty-state"><div class="empty-icon">🔍</div><h3>No matching items</h3><p>${activeItems.length === 0 ? "Add your first item to get started." : "Try a different search query."}</p></div>`
      }
    `;
  },

  renderCategoriesTab(categories, activeItems, archivedItems) {
    return `
      <div class="card mb-6">
        <div class="card-header"><h3 class="font-600">Add Category</h3></div>
        <div class="card-body">
          <form onsubmit="OWNER_APP.submitAddCategory(event)" class="flex gap-2 flex-wrap">
            <input type="text" id="new-category-name" class="form-control" style="flex:1; min-width:200px" maxlength="${MENU_LIMITS.MAX_CATEGORY_LEN}" placeholder="e.g. Snacks, Beverages, Meals" required />
            <button type="submit" class="btn btn-primary">+ Add Category</button>
          </form>
        </div>
      </div>

      <div class="menu-table-wrapper">
        <div class="table-controls">
          <h3 class="font-600">Ordered Categories (${categories.length})</h3>
          <span class="text-xs text-muted">Renaming updates all items in that category atomically</span>
        </div>
        <div class="owner-menu-list">
          ${
            categories.length
              ? categories
                  .map((c, idx) => {
                    const activeCount = activeItems.filter((i) => i.category === c.name).length;
                    const archivedCount = archivedItems.filter((i) => i.category === c.name).length;
                    const safeCatId = escapeHTML(c.id);
                    return `
                      <div class="owner-menu-row">
                        <div class="owner-menu-row-info">
                          <div class="font-700">${escapeHTML(c.name)}</div>
                          <div class="text-xs text-muted">${activeCount} active item${activeCount === 1 ? "" : "s"}${archivedCount > 0 ? ` • ${archivedCount} archived` : ""}${activeCount === 0 ? " • Hidden from students" : ""}</div>
                        </div>
                        <div class="owner-menu-row-actions">
                          <button type="button" class="btn-icon-sm" aria-label="Move category up" ${idx <= 0 ? "disabled" : ""} onclick="OWNER_APP.moveCategory('${safeCatId}', -1)">↑</button>
                          <button type="button" class="btn-icon-sm" aria-label="Move category down" ${idx >= categories.length - 1 ? "disabled" : ""} onclick="OWNER_APP.moveCategory('${safeCatId}', 1)">↓</button>
                          <button type="button" class="btn btn-outline btn-sm" onclick="OWNER_APP.openRenameCategoryModal('${safeCatId}')">Rename</button>
                          <button type="button" class="btn btn-danger btn-sm" ${activeCount > 0 ? "disabled title='Archive or move active items before removing'" : ""} onclick="OWNER_APP.removeCategory('${safeCatId}')">Remove</button>
                        </div>
                      </div>
                    `;
                  })
                  .join("")
              : `<div class="empty-state" style="padding:32px"><p>No categories created yet. Add one above before creating menu items.</p></div>`
          }
        </div>
      </div>
    `;
  },

  renderArchivedTab(archivedItems) {
    if (archivedItems.length === 0) {
      return `
        <div class="empty-state">
          <div class="empty-icon">🗄️</div>
          <h3>No archived items</h3>
          <p>Archived items are hidden from students while keeping past order history intact.</p>
        </div>
      `;
    }

    return `
      <div class="menu-table-wrapper">
        <div class="table-controls">
          <h3 class="font-600">Archived Items (${archivedItems.length})</h3>
          <span class="text-xs text-muted">Menu items are never hard-deleted. Restore anytime.</span>
        </div>
        <div class="owner-menu-list">
          ${archivedItems
            .map((item) => {
              const safeId = escapeHTML(item.id);
              return `
                <div class="owner-menu-row" style="opacity:0.85">
                  <div class="owner-menu-row-main">
                    <div class="item-emoji-box">${escapeHTML(item.emoji || "🍽️")}</div>
                    <div class="owner-menu-row-info">
                      <div class="font-700">${escapeHTML(item.name)}</div>
                      <div class="text-xs text-muted">
                        ${escapeHTML(item.category)} • ${formatPrice(item.price)}
                        ${item.archivedAt ? ` • Archived ${formatDateTime(item.archivedAt)}` : ""}
                      </div>
                    </div>
                  </div>
                  <div class="owner-menu-row-actions">
                    <button type="button" class="btn btn-success btn-sm" onclick="OWNER_APP.restoreMenuItem('${safeId}')">Restore</button>
                  </div>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>
    `;
  },

  bindMenuSearch() {
    const input = document.getElementById("owner-menu-search");
    if (!input) return;
    input.addEventListener("input", (e) => {
      this.menuSearchQuery = e.target.value;
      const view = document.getElementById("owner-view");
      if (!view) return;
      const caret = e.target.selectionStart;
      view.innerHTML = this.renderMenu();
      const nextInput = document.getElementById("owner-menu-search");
      if (nextInput) {
        nextInput.focus();
        try { nextInput.setSelectionRange(caret, caret); } catch (_) {}
        this.bindMenuSearch();
      }
    });
  },

  async toggleMenuAvail(itemId, available) {
    try {
      await callFunction("staffToggleMenuAvailability", { itemId, available });
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      showToast(`Item marked ${available ? "Available" : "Sold Out"}.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to update availability.", "error");
    }
  },

  async moveMenuItem(itemId, delta) {
    const active = this.getActiveMenuItems();
    const idx = active.findIndex((i) => i.id === itemId);
    const swapIdx = idx + delta;
    if (idx === -1 || swapIdx < 0 || swapIdx >= active.length) return;

    const orderedIds = active.map((i) => i.id);
    const tmp = orderedIds[idx];
    orderedIds[idx] = orderedIds[swapIdx];
    orderedIds[swapIdx] = tmp;

    try {
      await callFunction("reorderMenuItems", { orderedIds });
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      showToast("Menu order updated.", "success", 2000);
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to reorder menu.", "error");
    }
  },

  async archiveMenuItem(itemId) {
    const item = this.menuItems.find((i) => i.id === itemId);
    if (!item) return;
    if (!confirm(`Archive "${item.name}"? It will be hidden from students immediately, and past orders remain intact. You can restore it later.`)) {
      return;
    }
    try {
      await callFunction("archiveMenuItem", {
        itemId,
        expectedUpdatedAt: item.updatedAt || ""
      });
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      showToast(`"${item.name}" archived.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to archive item.", "error");
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      this.refreshSilently();
    }
  },

  async restoreMenuItem(itemId) {
    const item = this.menuItems.find((i) => i.id === itemId);
    if (!item) return;
    try {
      await callFunction("restoreMenuItem", {
        itemId,
        expectedUpdatedAt: item.updatedAt || ""
      });
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      showToast(`"${item.name}" restored.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to restore item.", "error");
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      this.refreshSilently();
    }
  },

  async submitAddCategory(e) {
    e.preventDefault();
    const input = document.getElementById("new-category-name");
    const name = input?.value.trim() || "";
    if (!name) return showToast("Enter a category name.", "error");
    try {
      const res = await callFunction("manageMenuCategory", { action: "add", name });
      this.restaurant = { ...(this.restaurant || {}), categories: res.categories };
      if (input) input.value = "";
      showToast(`Category "${name}" added.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to add category.", "error");
    }
  },

  openRenameCategoryModal(categoryId) {
    const cat = this.getCategories().find((c) => c.id === categoryId);
    if (!cat) return;
    const modalId = "owner-rename-cat-modal";
    document.getElementById(modalId)?.remove();
    const bodyHtml = `
      <p class="text-xs text-muted mb-3">Renaming updates every item in this category atomically and is audit-logged.</p>
      <div class="form-group mb-4">
        <label>New Category Name</label>
        <input type="text" id="own-cat-rename" class="form-control" maxlength="${MENU_LIMITS.MAX_CATEGORY_LEN}" value="${escapeHTML(cat.name)}" />
      </div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitRenameCategory('${escapeHTML(cat.id)}', '${modalId}')">Save Category Name</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Rename Category", bodyHtml));
    openModal(modalId);
  },

  async submitRenameCategory(categoryId, modalId) {
    const name = document.getElementById("own-cat-rename").value.trim();
    if (!name) return showToast("Enter a valid category name.", "error");
    try {
      const res = await callFunction("manageMenuCategory", { action: "rename", categoryId, name });
      this.restaurant = { ...(this.restaurant || {}), categories: res.categories };
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      closeModal(modalId);
      showToast(`Renamed to "${name}" (${res.updatedItems} item${res.updatedItems === 1 ? "" : "s"} updated).`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to rename category.", "error");
    }
  },

  async moveCategory(categoryId, delta) {
    const cats = this.getCategories();
    const idx = cats.findIndex((c) => c.id === categoryId);
    const swapIdx = idx + delta;
    if (idx === -1 || swapIdx < 0 || swapIdx >= cats.length) return;

    const orderedCategoryIds = cats.map((c) => c.id);
    const tmp = orderedCategoryIds[idx];
    orderedCategoryIds[idx] = orderedCategoryIds[swapIdx];
    orderedCategoryIds[swapIdx] = tmp;

    try {
      const res = await callFunction("manageMenuCategory", { action: "reorder", orderedCategoryIds });
      this.restaurant = { ...(this.restaurant || {}), categories: res.categories };
      showToast("Category order updated.", "success", 2000);
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to reorder categories.", "error");
    }
  },

  async removeCategory(categoryId) {
    const cat = this.getCategories().find((c) => c.id === categoryId);
    if (!cat) return;
    if (!confirm(`Remove empty category "${cat.name}"?`)) return;
    try {
      const res = await callFunction("manageMenuCategory", { action: "remove", categoryId });
      this.restaurant = { ...(this.restaurant || {}), categories: res.categories };
      showToast(`Category "${cat.name}" removed.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to remove category.", "error");
    }
  },

  openMenuItemModal(itemId = "") {
    const categories = this.getCategories();
    if (categories.length === 0) {
      showToast("Create a category first before adding menu items.", "warning");
      this.setMenuTab("categories");
      return;
    }

    const item = itemId ? this.menuItems.find((i) => i.id === itemId) : null;
    const isEdit = Boolean(item);
    const modalId = "owner-menu-item-modal";
    document.getElementById(modalId)?.remove();

    const sched = item?.schedule || { enabled: false, startTime: "", endTime: "" };
    this._modalPhotoRemoved = false;

    const bodyHtml = `
      <div class="form-group mb-3">
        <label>Item Name *</label>
        <input type="text" id="mi-name" class="form-control" maxlength="${MENU_LIMITS.MAX_NAME_LEN}" value="${escapeHTML(item?.name || "")}" placeholder="e.g. Veg Puff" required />
      </div>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Category *</label>
          <select id="mi-category" class="form-control">
            ${categories.map((c) => `<option value="${escapeHTML(c.name)}" ${item?.category === c.name ? "selected" : ""}>${escapeHTML(c.name)}</option>`).join("")}
          </select>
        </div>
        <div class="form-group mb-0">
          <label>Price (₹) *</label>
          <input type="number" step="0.01" min="0.01" max="${MENU_LIMITS.MAX_PRICE_INR}" id="mi-price" class="form-control" value="${item ? Number(item.price) : ""}" placeholder="e.g. 25.00" required />
        </div>
      </div>
      <div class="grid-2 mb-3">
        <div class="form-group mb-0">
          <label>Emoji (fallback)</label>
          <input type="text" id="mi-emoji" class="form-control" maxlength="${MENU_LIMITS.MAX_EMOJI_LEN}" value="${escapeHTML(item?.emoji || "🍽️")}" />
        </div>
        <div class="form-group mb-0">
          <label>Prep Time (min) *</label>
          <input type="number" min="1" max="${MENU_LIMITS.MAX_PREP_MIN}" step="1" id="mi-prep" class="form-control" value="${Number(item?.prepTime || 10)}" />
        </div>
      </div>
      <div class="form-group mb-3">
        <label>Description <span class="text-xs text-muted">(optional, max ${MENU_LIMITS.MAX_DESC_LEN} chars)</span></label>
        <textarea id="mi-desc" class="form-control" rows="2" maxlength="${MENU_LIMITS.MAX_DESC_LEN}" placeholder="Short description shown on the menu">${escapeHTML(item?.description || "")}</textarea>
      </div>
      <div class="form-group mb-3">
        <label>Item Photo <span class="text-xs text-muted">(optional, max 5 MB; emoji used if blank)</span></label>
        ${
          item?.photoUrl
            ? `<div id="mi-photo-current" class="flex items-center gap-3 mb-2">
                 <img src="${escapeHTML(item.photoUrl)}" alt="${escapeHTML(item.name)}" style="width:48px;height:48px;object-fit:cover;border-radius:6px;border:1px solid var(--border)" />
                 <button type="button" class="btn btn-ghost btn-sm" style="color:var(--error)" onclick="OWNER_APP._modalPhotoRemoved=true; document.getElementById('mi-photo-current').style.display='none';">Remove photo</button>
               </div>`
            : ""
        }
        <input type="file" id="mi-photo-file" class="form-control" accept="image/*" />
      </div>
      <div class="flex gap-4 flex-wrap mb-3">
        <label class="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" id="mi-available" ${!item || item.available === true ? "checked" : ""} /> Available for ordering
        </label>
        <label class="flex items-center gap-2 cursor-pointer">
          <input type="checkbox" id="mi-special" ${item?.isSpecial === true ? "checked" : ""} /> ★ Today's Special
        </label>
      </div>
      <div class="form-group mb-4" style="padding:12px; background:var(--surface); border-radius:var(--radius-sm); border:1px solid var(--border)">
        <label class="flex items-center gap-2 cursor-pointer font-600 mb-0">
          <input type="checkbox" id="mi-sched-enabled" ${sched.enabled === true ? "checked" : ""} onchange="document.getElementById('mi-sched-fields').style.display = this.checked ? 'grid' : 'none';" />
          Scheduled Availability (IST)
        </label>
        <div id="mi-sched-fields" class="grid-2 mt-3" style="display:${sched.enabled === true ? "grid" : "none"}">
          <div class="form-group mb-0">
            <label class="text-xs">Start Time (IST)</label>
            <input type="time" id="mi-sched-start" class="form-control" value="${escapeHTML(sched.startTime || "07:00")}" />
          </div>
          <div class="form-group mb-0">
            <label class="text-xs">End Time (IST)</label>
            <input type="time" id="mi-sched-end" class="form-control" value="${escapeHTML(sched.endTime || "11:30")}" />
          </div>
        </div>
      </div>
      <button type="button" id="mi-save-btn" class="btn btn-primary btn-full" onclick="OWNER_APP.submitMenuItemModal('${escapeHTML(itemId)}', '${modalId}')">
        ${isEdit ? "Save Changes" : "Add Item to Menu"}
      </button>
    `;

    document.body.insertAdjacentHTML(
      "beforeend",
      createModalHTML(modalId, isEdit ? "Edit Menu Item" : "Add Menu Item", bodyHtml)
    );
    openModal(modalId);
  },

  async submitMenuItemModal(itemId, modalId) {
    const existing = itemId ? this.menuItems.find((i) => i.id === itemId) : null;
    const isEdit = Boolean(existing);
    const btn = document.getElementById("mi-save-btn");

    const name = document.getElementById("mi-name").value.trim();
    const category = document.getElementById("mi-category").value;
    const price = Number(document.getElementById("mi-price").value);
    const emoji = document.getElementById("mi-emoji").value.trim() || "🍽️";
    const prepTime = Number(document.getElementById("mi-prep").value);
    const description = document.getElementById("mi-desc").value.trim();
    const available = document.getElementById("mi-available").checked;
    const isSpecial = document.getElementById("mi-special").checked;
    const schedEnabled = document.getElementById("mi-sched-enabled").checked;
    const schedule = schedEnabled
      ? {
          enabled: true,
          startTime: document.getElementById("mi-sched-start").value.trim(),
          endTime: document.getElementById("mi-sched-end").value.trim()
        }
      : { enabled: false, startTime: "", endTime: "" };
    const photoFile = document.getElementById("mi-photo-file")?.files?.[0] || null;

    if (!name || name.length > MENU_LIMITS.MAX_NAME_LEN) {
      return showToast(`Enter a name (1–${MENU_LIMITS.MAX_NAME_LEN} chars).`, "error");
    }
    if (!Number.isFinite(price) || price <= 0 || price > MENU_LIMITS.MAX_PRICE_INR) {
      return showToast(`Enter a valid price (₹0.01–₹${MENU_LIMITS.MAX_PRICE_INR}).`, "error");
    }
    if (!Number.isInteger(prepTime) || prepTime < 1 || prepTime > MENU_LIMITS.MAX_PREP_MIN) {
      return showToast(`Prep time must be an integer (1–${MENU_LIMITS.MAX_PREP_MIN} min).`, "error");
    }
    if (schedEnabled && (!schedule.startTime || !schedule.endTime || schedule.startTime === schedule.endTime)) {
      return showToast("Enter valid, distinct start and end times (IST).", "error");
    }

    if (btn) {
      btn.disabled = true;
      btn.textContent = "Saving...";
    }

    try {
      const payload = {
        name,
        category,
        price,
        emoji,
        prepTime,
        description,
        available,
        isSpecial,
        schedule
      };

      if (isEdit) {
        payload.itemId = existing.id;
        payload.expectedUpdatedAt = existing.updatedAt;
        if (photoFile) {
          const uploaded = await STORAGE.uploadMenuItemPhoto(existing.id, photoFile);
          payload.photoUrl = uploaded.photoUrl;
          payload.photoPath = uploaded.photoPath;
        } else if (this._modalPhotoRemoved) {
          payload.photoUrl = null;
          payload.photoPath = null;
        }
        await callFunction("staffUpsertMenuItem", payload);
        showToast("Menu item updated (audit-logged).", "success");
      } else {
        const created = await callFunction("staffUpsertMenuItem", payload);
        if (photoFile && created?.itemId) {
          try {
            const uploaded = await STORAGE.uploadMenuItemPhoto(created.itemId, photoFile);
            await callFunction("staffUpsertMenuItem", {
              itemId: created.itemId,
              name,
              category,
              price,
              emoji,
              prepTime,
              description,
              available,
              isSpecial,
              schedule,
              photoUrl: uploaded.photoUrl,
              photoPath: uploaded.photoPath,
              expectedUpdatedAt: created.updatedAt
            });
          } catch (uploadErr) {
            showToast(`Item created, but photo upload failed: ${uploadErr.message}`, "warning", 5000);
          }
        }
        showToast("Menu item added.", "success");
      }

      closeModal(modalId);
      this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to save menu item.", "error", 5000);
      if (err.message && err.message.toLowerCase().includes("changed by someone else")) {
        this.menuItems = await DB.getMenuItems(RESTAURANT_ID, true);
        closeModal(modalId);
        this.refreshSilently();
      } else if (btn) {
        btn.disabled = false;
        btn.textContent = isEdit ? "Save Changes" : "Add Item to Menu";
      }
    }
  },

  // ─── ACCOUNTS (STAFF & STUDENTS) ──────────────────────────────
  renderAccounts() {
    const staff = this.users.filter((u) => u.role === ROLES.STAFF);
    const students = this.users.filter(
      (u) => u.role === ROLES.STUDENT || u.role === ROLES.FACULTY
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Staff &amp; Customer Accounts</h1>
          <p class="page-subtitle">Provision staff logins for ${escapeHTML(RESTAURANT_NAME)}, manage permissions, and enable/disable accounts</p>
        </div>
        <button class="btn btn-accent" onclick="OWNER_APP.openCreateStaffModal()">+ Create Staff Account</button>
      </div>

      <div class="menu-table-wrapper mb-8" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">${escapeHTML(RESTAURANT_NAME)} Staff (${staff.length})</h3>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Staff Member</th>
                <th>Permissions</th>
                <th>Status</th>
                <th style="text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${
                staff.length
                  ? staff
                      .map((u) => {
                        const p = u.permissions || {};
                        const isLegacy = u.vendorId !== RESTAURANT_ID;
                        return `
                        <tr>
                          <td style="text-align:left">
                            <div class="font-600">${escapeHTML(u.name)}</div>
                            <div class="text-xs text-muted">${escapeHTML(u.email)}</div>
                            ${isLegacy ? `<span class="badge badge-warning mt-1" style="font-size:10px">Legacy binding — save permissions to rebind</span>` : ""}
                          </td>
                          <td class="text-xs">
                            ${p.orders ? '<span class="badge badge-success">Orders</span> ' : ""}
                            ${p.menu ? '<span class="badge badge-success">Menu</span> ' : ""}
                            ${p.inventory ? '<span class="badge badge-success">Inventory</span>' : ""}
                          </td>
                          <td><span class="badge ${u.disabled ? "badge-error" : "badge-success"}">${u.disabled ? "Disabled" : "Active"}</span></td>
                          <td style="text-align:right">
                            <div class="flex justify-end gap-2">
                              <button class="btn btn-outline btn-sm" onclick="OWNER_APP.openEditPermsModal('${escapeHTML(u.uid)}')">Permissions</button>
                              <button class="btn ${u.disabled ? "btn-success" : "btn-danger"} btn-sm" onclick="OWNER_APP.toggleUserDisabled('${escapeHTML(u.uid)}', ${!u.disabled})">
                                ${u.disabled ? "Enable" : "Disable"}
                              </button>
                            </div>
                          </td>
                        </tr>
                      `;
                      })
                      .join("")
                  : `<tr><td colspan="4" class="text-muted" style="padding:24px">No staff accounts created yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Students &amp; Faculty (${students.length})</h3>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">User</th>
                <th>Role</th>
                <th>Coins</th>
                <th>Status</th>
                <th style="text-align:right">Action</th>
              </tr>
            </thead>
            <tbody>
              ${
                students.length
                  ? students
                      .map(
                        (u) => `
                      <tr>
                        <td style="text-align:left">
                          <div class="font-600">${escapeHTML(u.name)}</div>
                          <div class="text-xs text-muted">${escapeHTML(u.email)}</div>
                        </td>
                        <td><span class="badge badge-primary">${escapeHTML(capitalize(u.role))}</span></td>
                        <td>🪙 ${Number(u.coins || 0)}</td>
                        <td><span class="badge ${u.disabled ? "badge-error" : "badge-success"}">${u.disabled ? "Disabled" : "Active"}</span></td>
                        <td style="text-align:right">
                          <button class="btn ${u.disabled ? "btn-success" : "btn-danger"} btn-sm" onclick="OWNER_APP.toggleUserDisabled('${escapeHTML(u.uid)}', ${!u.disabled})">
                            ${u.disabled ? "Enable" : "Disable"}
                          </button>
                        </td>
                      </tr>
                    `
                      )
                      .join("")
                  : `<tr><td colspan="5" class="text-muted" style="padding:24px">No student/faculty accounts registered yet.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  openCreateStaffModal() {
    const modalId = "create-staff-modal";
    document.getElementById(modalId)?.remove();
    const bodyHtml = `
      <div class="form-group mb-3"><label>Full Name</label><input type="text" id="st-name" class="form-control" placeholder="Counter Staff" /></div>
      <div class="form-group mb-3"><label>Email</label><input type="email" id="st-email" class="form-control" placeholder="staff@kuksi.app" /></div>
      <div class="form-group mb-3"><label>Password (min 8 chars, upper, digit, special)</label><input type="password" id="st-pass" class="form-control" /></div>
      <div class="form-group mb-4">
        <label>Permissions</label>
        <div class="flex gap-4 flex-wrap">
          <label class="flex items-center gap-2"><input type="checkbox" id="st-perm-orders" checked /> Orders &amp; Tokens</label>
          <label class="flex items-center gap-2"><input type="checkbox" id="st-perm-menu" checked /> Menu</label>
          <label class="flex items-center gap-2"><input type="checkbox" id="st-perm-inv" checked /> Inventory</label>
        </div>
      </div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitCreateStaff('${modalId}')">Create Staff Account</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Create Staff Account", bodyHtml));
    openModal(modalId);
  },

  async submitCreateStaff(modalId) {
    const name = document.getElementById("st-name").value.trim();
    const email = document.getElementById("st-email").value.trim();
    const password = document.getElementById("st-pass").value;
    const permissions = {
      orders: document.getElementById("st-perm-orders").checked,
      menu: document.getElementById("st-perm-menu").checked,
      inventory: document.getElementById("st-perm-inv").checked
    };
    try {
      await callFunction("createStaffAccount", {
        name,
        email,
        password,
        vendorId: RESTAURANT_ID,
        permissions
      });
      closeModal(modalId);
      this.users = await DB.getAllUsers();
      showToast("Staff account created.", "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to create staff account.", "error");
    }
  },

  openEditPermsModal(uid) {
    const u = this.users.find((x) => x.uid === uid);
    if (!u) return;
    const p = u.permissions || {};
    const modalId = "edit-perms-modal";
    document.getElementById(modalId)?.remove();
    const isLegacy = u.vendorId !== RESTAURANT_ID;
    const bodyHtml = `
      <p class="text-sm text-muted mb-3">${escapeHTML(u.name)} (${escapeHTML(u.email)})</p>
      ${isLegacy ? `<div class="badge badge-warning mb-3">Saving will rebind this account to ${escapeHTML(RESTAURANT_NAME)}.</div>` : ""}
      <div class="form-group mb-4">
        <label>Permissions</label>
        <div class="flex gap-4 flex-wrap">
          <label class="flex items-center gap-2"><input type="checkbox" id="ep-orders" ${p.orders ? "checked" : ""} /> Orders</label>
          <label class="flex items-center gap-2"><input type="checkbox" id="ep-menu" ${p.menu ? "checked" : ""} /> Menu</label>
          <label class="flex items-center gap-2"><input type="checkbox" id="ep-inv" ${p.inventory ? "checked" : ""} /> Inventory</label>
        </div>
      </div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitEditPerms('${escapeHTML(uid)}', '${modalId}')">Save Permissions</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Update Staff Permissions", bodyHtml));
    openModal(modalId);
  },

  async submitEditPerms(uid, modalId) {
    const permissions = {
      orders: document.getElementById("ep-orders").checked,
      menu: document.getElementById("ep-menu").checked,
      inventory: document.getElementById("ep-inv").checked
    };
    try {
      await callFunction("updateStaffPermissions", {
        uid,
        vendorId: RESTAURANT_ID,
        permissions
      });
      closeModal(modalId);
      this.users = await DB.getAllUsers();
      showToast("Staff permissions updated.", "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to update permissions.", "error");
    }
  },

  async toggleUserDisabled(uid, disabled) {
    const actionLabel = disabled ? "disable" : "enable";
    if (!confirm(`Are you sure you want to ${actionLabel} this account?`)) return;
    try {
      await callFunction("setUserDisabled", { uid, disabled, reason: `Owner ${actionLabel}d account` });
      this.users = await DB.getAllUsers();
      showToast(`Account ${disabled ? "disabled" : "enabled"}.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to update account status.", "error");
    }
  },

  // ─── STAFF ACTIVITY (AUDIT LOGS) ──────────────────────────────
  renderAudit() {
    const filtered = this.auditLogs.filter(
      (l) => this.filters.auditActor === "all" || l.actorUid === this.filters.auditActor
    );

    const actors = Array.from(
      new Map(this.auditLogs.map((l) => [l.actorUid, l.actorName || l.actorUid])).entries()
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Staff Activity &amp; Audit Logs</h1>
          <p class="page-subtitle">Immutable server-written trail of menu, price, category, token, refund, account, and inventory actions</p>
        </div>
        <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('auditActor', this.value)">
          <option value="all">All Actors</option>
          ${actors.map(([uid, name]) => `<option value="${escapeHTML(uid)}" ${this.filters.auditActor === uid ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}
        </select>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Timestamp</th>
                <th style="text-align:left">Actor</th>
                <th>Action</th>
                <th>Entity</th>
                <th style="text-align:left">Summary</th>
              </tr>
            </thead>
            <tbody>
              ${
                filtered.length
                  ? filtered
                      .map((l) => {
                        const ts = l.timestamp?.toDate ? l.timestamp.toDate().toISOString() : "";
                        return `
                        <tr>
                          <td style="text-align:left; font-size:12px">${formatDateTime(ts)}</td>
                          <td style="text-align:left">
                            <div class="font-600">${escapeHTML(l.actorName || l.actorUid)}</div>
                            <div class="text-xs text-muted">${escapeHTML(l.actorRole)}</div>
                          </td>
                          <td><span class="badge badge-primary">${escapeHTML(l.action)}</span></td>
                          <td class="text-xs">${escapeHTML(l.entity)} / <code>${escapeHTML(l.entityId)}</code></td>
                          <td style="text-align:left; font-size:11px">
                            ${l.before ? `<div>Before: <code>${escapeHTML(JSON.stringify(l.before))}</code></div>` : ""}
                            ${l.after ? `<div>After: <code>${escapeHTML(JSON.stringify(l.after))}</code></div>` : ""}
                          </td>
                        </tr>
                      `;
                      })
                      .join("")
                  : `<tr><td colspan="5" class="text-muted" style="padding:28px">No audit log entries match filters.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  // ─── OPERATIONAL REPORTS & CSV EXPORT ─────────────────────────
  getFilteredReportData() {
    const inRange = (iso) => {
      if (!iso) return true;
      const d = iso.slice(0, 10);
      if (this.filters.reportFrom && d < this.filters.reportFrom) return false;
      if (this.filters.reportTo && d > this.filters.reportTo) return false;
      return true;
    };

    const payments = this.payments.filter((p) => inRange(p.createdAt));
    const orders = this.orders.filter((o) => inRange(o.createdAt));
    const ledger = this.inventoryLedger.filter((e) => inRange(e.createdAt));
    return { payments, orders, ledger };
  },

  renderReports() {
    const { payments, orders } = this.getFilteredReportData();
    const totals = this.computePaymentTotals(payments);
    const completedCount = orders.filter((o) => o.status === ORDER_STATUS.COMPLETED).length;
    const cancelledCount = orders.filter(
      (o) => o.status === ORDER_STATUS.CANCELLED || o.status === ORDER_STATUS.REFUNDED
    ).length;
    const failedCount = orders.filter((o) => o.status === ORDER_STATUS.PAYMENT_FAILED).length;
    const allowCsv = (this.features?.reports?.exportFormats || ["csv"]).includes("csv");

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">${escapeHTML(RESTAURANT_NAME)} Reports</h1>
          <p class="page-subtitle">Totals reconciled directly from server payment records</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <input type="date" class="form-control" style="width:auto; padding:6px 10px; font-size:13px" value="${escapeHTML(this.filters.reportFrom)}" onchange="OWNER_APP.setFilter('reportFrom', this.value)" />
          <input type="date" class="form-control" style="width:auto; padding:6px 10px; font-size:13px" value="${escapeHTML(this.filters.reportTo)}" onchange="OWNER_APP.setFilter('reportTo', this.value)" />
        </div>
      </div>

      <div class="stats-grid mb-6" data-reveal>
        <div class="stat-card"><div class="stat-label">Gross Captured</div><div class="stat-value text-primary">${formatPaise(totals.grossPaise)}</div><div class="text-xs text-muted">${totals.count} captured payment${totals.count === 1 ? "" : "s"}</div></div>
        <div class="stat-card"><div class="stat-label">Total Refunded</div><div class="stat-value text-error">${formatPaise(totals.refundedPaise)}</div></div>
        <div class="stat-card"><div class="stat-label">Net Revenue</div><div class="stat-value text-success">${formatPaise(totals.netPaise)}</div></div>
        <div class="stat-card"><div class="stat-label">Completed / Cancelled / Failed</div><div class="stat-value">${completedCount} / ${cancelledCount} / ${failedCount}</div></div>
      </div>

      ${
        allowCsv
          ? `<div class="card mb-6" data-reveal>
               <div class="card-header"><h3 class="font-600">CSV Exports</h3></div>
               <div class="card-body flex gap-3 flex-wrap">
                 <button class="btn btn-primary btn-sm" onclick="OWNER_APP.exportCSV('payments')">⬇️ Export Payments &amp; Refunds CSV</button>
                 <button class="btn btn-outline btn-sm" onclick="OWNER_APP.exportCSV('orders')">⬇️ Export Orders CSV</button>
                 <button class="btn btn-outline btn-sm" onclick="OWNER_APP.exportCSV('inventory')">⬇️ Export Inventory Ledger CSV</button>
                 <button class="btn btn-ghost btn-sm" onclick="OWNER_APP.exportCSV('audit')">⬇️ Export Audit Logs CSV</button>
               </div>
             </div>`
          : ""
      }
    `;
  },

  exportCSV(kind) {
    const { payments, orders, ledger } = this.getFilteredReportData();
    if (kind === "payments") {
      downloadCSV(
        payments.map((p) => ({
          paymentId: p.paymentId,
          orderId: p.orderId,
          amount: p.amount,
          refundedAmount: p.refundedAmount || 0,
          status: p.status,
          transactionRef: p.transactionRef || "",
          createdAt: p.createdAt
        })),
        "kuksi-payments-report.csv"
      );
    } else if (kind === "orders") {
      downloadCSV(
        orders.map((o) => ({
          orderId: o.orderId,
          userId: o.userId,
          status: o.status,
          totalAmount: o.totalAmount,
          refundAmount: o.refundAmount || 0,
          pickupToken: o.pickupToken || "",
          paperTokenNumber: o.paperTokenNumber || "",
          transactionRef: o.transactionRef || "",
          createdAt: o.createdAt
        })),
        "kuksi-orders-report.csv"
      );
    } else if (kind === "inventory") {
      downloadCSV(
        ledger.map((e) => ({
          entryId: e.entryId,
          itemName: e.itemName,
          type: e.type,
          qty: e.qty,
          unit: e.unit,
          balanceAfterBase: e.balanceAfterBase,
          baseUnit: e.baseUnit,
          staffName: e.staffName,
          note: e.note || "",
          correctsEntryId: e.correctsEntryId || "",
          createdAt: e.createdAt
        })),
        "kuksi-inventory-ledger.csv"
      );
    } else if (kind === "audit") {
      downloadCSV(
        this.auditLogs.map((l) => ({
          actorUid: l.actorUid,
          actorRole: l.actorRole,
          action: l.action,
          entity: l.entity,
          entityId: l.entityId,
          before: JSON.stringify(l.before || null),
          after: JSON.stringify(l.after || null)
        })),
        "kuksi-audit-logs.csv"
      );
    }
  },

  setFilter(key, value) {
    this.filters[key] = value;
    this.refreshSilently();
  }
};

document.addEventListener("DOMContentLoaded", () => OWNER_APP.init());
