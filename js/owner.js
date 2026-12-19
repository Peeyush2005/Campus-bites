// ============================================================
//  Kuksi / CampusBites — js/owner.js
//  Owner / Administrator Remote Dashboard:
//   - Multi-vendor live orders, payments/refunds, token records
//   - Remote live inventory & append-only ledger monitoring
//   - Staff & student account management (create, permissions, disable)
//   - Menu & owner-only pricing management
//   - Staff activity audit logs & CSV operational reports
// ============================================================

const OWNER_APP = {
  currentRoute: "overview",
  session: null,
  vendors: [],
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
    vendorId: "all",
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
    const [vendors, users, menuItems, features, refundPolicy] = await Promise.all([
      DB.getVendors(),
      DB.getAllUsers(),
      DB.getAllMenuItems(),
      DB.getFeatures(),
      DB.getRefundPolicy()
    ]);
    this.vendors = vendors;
    this.users = users;
    this.menuItems = menuItems;
    this.features = features;
    this.refundPolicy = refundPolicy;
  },

  startRealtimeListeners() {
    this.cleanup();
    this._unsubs.push(
      listenToAllOrders((orders) => {
        this.orders = orders;
        if (["overview", "orders", "reports"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToAllPayments((payments) => {
        this.payments = payments;
        if (["overview", "payments", "reports"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToAllTokens((tokens) => {
        this.tokens = tokens;
        if (["overview", "tokens"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToInventoryItems(null, (items) => {
        this.inventoryItems = items;
        if (["overview", "inventory", "reports"].includes(this.currentRoute)) {
          this.refreshSilently();
        }
      }),
      listenToInventoryLedger(null, (entries) => {
        this.inventoryLedger = entries;
        if (this.currentRoute === "inventory") {
          this.refreshSilently();
        }
      }),
      listenToAuditLogs((logs) => {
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

  vendorName(vendorId) {
    return this.vendors.find((v) => v.vendorId === vendorId)?.name || vendorId || "—";
  },

  vendorFilterOptions(selected) {
    return `
      <option value="all" ${selected === "all" ? "selected" : ""}>All Vendors</option>
      ${this.vendors
        .map(
          (v) =>
            `<option value="${escapeHTML(v.vendorId)}" ${selected === v.vendorId ? "selected" : ""}>${escapeHTML(v.name)}</option>`
        )
        .join("")}
    `;
  },

  async refreshSilently() {
    const view = document.getElementById("owner-view");
    if (!view) return;
    try {
      view.innerHTML = await this.renderRouteHTML(this.currentRoute);
      initScrollReveal();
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
      if (route === "menu") this.menuItems = await DB.getAllMenuItems();
      if (route === "overview") this.vendors = await DB.getVendors();

      view.innerHTML = await this.renderRouteHTML(route);
      initScrollReveal();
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
    const grossCaptured = captured.reduce((s, p) => s + Number(p.amount || 0), 0);
    const totalRefunded = captured.reduce((s, p) => s + Number(p.refundedAmount || 0), 0);
    return {
      count: captured.length,
      grossCaptured,
      totalRefunded,
      netRevenue: grossCaptured - totalRefunded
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
    const staffCount = this.users.filter((u) => u.role === ROLES.STAFF).length;
    const studentCount = this.users.filter(
      (u) => u.role === ROLES.STUDENT || u.role === ROLES.FACULTY
    ).length;

    const policyRules = this.refundPolicy?.rules || DEFAULT_REFUND_POLICY.rules;

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Owner Command Center</h1>
          <p class="page-subtitle">Remote live monitoring across all outlets, payments, tokens, inventory, and staff</p>
        </div>
        <div class="flex gap-2 flex-wrap">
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

      <div class="stats-grid mb-6" data-reveal>
        <div class="stat-card">
          <div class="stat-label">Net Revenue</div>
          <div class="stat-value text-success">₹${totals.netRevenue}</div>
          <div class="text-xs text-muted">Gross ₹${totals.grossCaptured} − Refunded ₹${totals.totalRefunded}</div>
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

      <div class="card mb-6" data-reveal>
        <div class="card-header">
          <h3 class="font-600">Outlets Status</h3>
          <span class="text-xs text-muted">Toggle open/closed remotely</span>
        </div>
        <div class="card-body">
          <div class="grid-2">
            ${this.vendors
              .map((v) => {
                const vActive = this.orders.filter(
                  (o) => o.vendorId === v.vendorId && ACTIVE_ORDER_STATUSES.includes(o.status)
                ).length;
                return `
                <div class="invoice-item" style="margin-bottom:0">
                  <div>
                    <div class="font-700">${escapeHTML(v.emoji || "🏪")} ${escapeHTML(v.name)}</div>
                    <div class="text-xs text-muted">Active orders: ${vActive} • Rating: ⭐ ${Number(v.rating || 0).toFixed(1)} • Missed: ${Number(v.missedOrdersCount || 0)}</div>
                  </div>
                  <button class="btn btn-sm ${v.isOpen ? "btn-success" : "btn-outline"}" onclick="OWNER_APP.toggleVendorOpen('${escapeHTML(v.vendorId)}', ${!v.isOpen})">
                    ${v.isOpen ? "🟢 Open" : "🔴 Closed"}
                  </button>
                </div>
              `;
              })
              .join("")}
          </div>
        </div>
      </div>
    `;
  },

  async toggleVendorOpen(vendorId, isOpen) {
    try {
      await callFunction("staffToggleVendorOpen", { vendorId, isOpen });
      this.vendors = await DB.getVendors();
      showToast(`Vendor ${isOpen ? "opened" : "closed"}.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to toggle vendor.", "error");
    }
  },

  // ─── LIVE ORDERS ──────────────────────────────────────────────
  renderOrders() {
    const filtered = this.orders.filter((o) => {
      if (this.filters.vendorId !== "all" && o.vendorId !== this.filters.vendorId) return false;
      if (this.filters.orderStatus !== "all" && o.status !== this.filters.orderStatus) return false;
      return true;
    });

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Live Orders &amp; Status</h1>
          <p class="page-subtitle">Monitor and manage orders across all outlets</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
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
                <th style="text-align:left">Outlet &amp; Student</th>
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
                            <div class="font-600">${escapeHTML(o.vendorName || this.vendorName(o.vendorId))}</div>
                            <div class="text-xs text-muted">${escapeHTML(o.userName || o.userEmail || o.userId)}</div>
                          </td>
                          <td style="text-align:left; font-size:12px">${(o.items || []).map((i) => `${Number(i.qty)}x ${escapeHTML(i.name)}`).join(", ")}</td>
                          <td class="font-700">₹${Number(o.totalAmount)}</td>
                          <td>${statusBadgeHTML(o.status)}</td>
                          <td class="text-xs">
                            ${o.pickupToken ? `Digital: <strong>#${escapeHTML(o.pickupToken)}</strong>` : "—"}
                            ${o.paperTokenNumber ? `<br/>Paper: <strong>#${escapeHTML(o.paperTokenNumber)}</strong>` : ""}
                          </td>
                          <td style="text-align:right">
                            <div class="flex justify-end gap-2 flex-wrap">
                              ${
                                canRefund
                                  ? `<button class="btn btn-danger btn-sm" onclick="OWNER_APP.openRefundModal('${escapeHTML(o.orderId)}')">Refund</button>`
                                  : "—"
                              }
                            </div>
                          </td>
                        </tr>
                      `;
                      })
                      .join("")
                  : `<tr><td colspan="7" class="text-muted" style="padding:28px">No orders match the selected filters.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  // ─── PAYMENTS & REFUNDS ───────────────────────────────────────
  renderPayments() {
    const filtered = this.payments.filter((p) => {
      if (this.filters.vendorId !== "all" && p.vendorId !== this.filters.vendorId) return false;
      if (this.filters.paymentStatus !== "all" && p.status !== this.filters.paymentStatus) return false;
      return true;
    });
    const totals = this.computePaymentTotals(filtered);

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Payments &amp; Refund History</h1>
          <p class="page-subtitle">Gross: ₹${totals.grossCaptured} • Refunded: ₹${totals.totalRefunded} • Net: ₹${totals.netRevenue}</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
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
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Payment / Order</th>
                <th>Outlet</th>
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
                        <td>${escapeHTML(this.vendorName(p.vendorId))}</td>
                        <td class="font-700">₹${Number(p.amount)}</td>
                        <td class="${Number(p.refundedAmount || 0) > 0 ? "text-error font-600" : "text-muted"}">₹${Number(p.refundedAmount || 0)}</td>
                        <td><span class="badge ${p.status === "captured" ? "badge-success" : p.status === "failed" ? "badge-error" : "badge-warning"}">${escapeHTML(p.status)}</span></td>
                        <td style="text-align:left; font-size:12px">
                          <div>RZP Order: <code>${escapeHTML(p.razorpayOrderId || "—")}</code></div>
                          <div>Txn Ref: <code>${escapeHTML(p.transactionRef || p.razorpayPaymentId || "—")}</code></div>
                          ${
                            Array.isArray(p.refunds) && p.refunds.length
                              ? p.refunds
                                  .map(
                                    (r) =>
                                      `<div class="text-xs text-muted">Refund ₹${Number(r.amount)} (${escapeHTML(r.refundRef || "—")}) — ${escapeHTML(r.reason || "")}</div>`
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
                  : `<tr><td colspan="7" class="text-muted" style="padding:28px">No payment records found.</td></tr>`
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
        Order <strong>${escapeHTML(order.orderId)}</strong> (${escapeHTML(order.status)}) • Paid: <strong>₹${Number(order.totalAmount)}</strong>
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
      showToast(`Refund of ₹${res.refundAmount} (${res.refundPct}%) processed.`, "success");
    } catch (err) {
      showToast(err.message || "Refund failed.", "error");
    }
  },

  // ─── TOKEN VERIFICATION RECORDS ───────────────────────────────
  renderTokens() {
    const filtered = this.tokens.filter((t) => {
      if (this.filters.vendorId !== "all" && t.vendorId !== this.filters.vendorId) return false;
      if (this.filters.tokenStatus !== "all" && t.status !== this.filters.tokenStatus) return false;
      return true;
    });

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Token Verification Records</h1>
          <p class="page-subtitle">Digital tokens, paper token numbers, verification timestamps, and invalidations</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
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
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Token Code</th>
                <th>Order / Txn Ref</th>
                <th>Outlet</th>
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
                        <td>${escapeHTML(this.vendorName(t.vendorId))}</td>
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
                  : `<tr><td colspan="6" class="text-muted" style="padding:28px">No token records found.</td></tr>`
              }
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  // ─── INVENTORY (REMOTE LIVE VIEW) ─────────────────────────────
  renderInventory() {
    const items = this.inventoryItems.filter(
      (i) => this.filters.vendorId === "all" || i.vendorId === this.filters.vendorId
    );
    const ledger = this.inventoryLedger.filter((e) => {
      if (this.filters.vendorId !== "all" && e.vendorId !== this.filters.vendorId) return false;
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
          <h1 class="page-title">Remote Inventory Monitoring</h1>
          <p class="page-subtitle">Live stock receipts, consumption, remaining quantities, exhausted items, and immutable history</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
          <button class="btn btn-accent btn-sm" onclick="OWNER_APP.openReceiveStockModal()">+ Record Stock Received</button>
        </div>
      </div>

      ${
        lowStockItems.length > 0
          ? `<div class="card mb-6" style="border-color:var(--warning); background:var(--warning-bg)" data-reveal>
               <div class="card-body" style="color:var(--warning)">
                 <strong>⚠️ Low Stock Alert:</strong> ${lowStockItems.map((i) => `${escapeHTML(i.name)} (${escapeHTML(this.vendorName(i.vendorId))}: ${escapeHTML(formatBaseQty(i.currentQty, i.baseUnit))})`).join(", ")}
               </div>
             </div>`
          : ""
      }

      <div class="menu-table-wrapper mb-8" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Current Stock Across Outlets</h3>
          <span class="text-xs text-muted">${items.length} materials</span>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Material</th>
                <th>Outlet</th>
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
                        <td>${escapeHTML(this.vendorName(i.vendorId))}</td>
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
                  : `<tr><td colspan="8" class="text-muted" style="padding:28px">No inventory items recorded yet.</td></tr>`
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
                <th>Outlet</th>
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
                          <td class="text-xs">${escapeHTML(this.vendorName(e.vendorId))}</td>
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
                  : `<tr><td colspan="9" class="text-muted" style="padding:28px">No ledger entries match filters.</td></tr>`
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
        <label>Outlet</label>
        <select id="own-rec-vendor" class="form-control" ${existing ? "disabled" : ""}>
          ${this.vendors.map((v) => `<option value="${escapeHTML(v.vendorId)}" ${existing?.vendorId === v.vendorId ? "selected" : ""}>${escapeHTML(v.name)}</option>`).join("")}
        </select>
      </div>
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
    const vendorId = document.getElementById("own-rec-vendor").value;
    const name = document.getElementById("own-rec-name").value.trim();
    const qty = Number(document.getElementById("own-rec-qty").value);
    const unit = document.getElementById("own-rec-unit").value;
    const note = document.getElementById("own-rec-note").value.trim();
    if ((!itemId && !name) || !Number.isFinite(qty) || qty <= 0) {
      return showToast("Enter material name and positive quantity.", "error");
    }
    try {
      await callFunction("recordStockReceived", {
        vendorId,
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
        Material: <strong>${escapeHTML(item.name)}</strong> (${escapeHTML(this.vendorName(item.vendorId))}) • Available: <strong>${escapeHTML(formatBaseQty(item.currentQty, item.baseUnit))}</strong>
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

  // ─── MENUS & PRICING ──────────────────────────────────────────
  renderMenu() {
    const items = this.menuItems.filter(
      (i) => this.filters.vendorId === "all" || i.vendorId === this.filters.vendorId
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Menus &amp; Pricing</h1>
          <p class="page-subtitle">Owner-only price edits and availability controls (all changes audit-logged)</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
          <button class="btn btn-accent btn-sm" onclick="OWNER_APP.openAddMenuModal()">+ Add Menu Item</button>
        </div>
      </div>

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Item</th>
                <th>Outlet</th>
                <th>Category</th>
                <th>Price</th>
                <th>Availability</th>
                <th style="text-align:right">Actions</th>
              </tr>
            </thead>
            <tbody>
              ${items
                .map(
                  (i) => `
                <tr>
                  <td style="text-align:left" class="font-600">${escapeHTML(i.emoji || "🍽️")} ${escapeHTML(i.name)}</td>
                  <td class="text-xs">${escapeHTML(this.vendorName(i.vendorId))}</td>
                  <td>${escapeHTML(i.category)}</td>
                  <td class="font-700 text-primary">₹${Number(i.price)}</td>
                  <td>
                    <button class="avail-toggle" data-state="${i.available}" onclick="OWNER_APP.toggleMenuAvail('${escapeHTML(i.id)}', ${!i.available})">
                      ${i.available ? "● Available" : "○ Sold Out"}
                    </button>
                  </td>
                  <td style="text-align:right">
                    <div class="flex justify-end gap-2">
                      <button class="btn btn-outline btn-sm" onclick="OWNER_APP.openEditMenuModal('${escapeHTML(i.id)}')">Edit / Price</button>
                      <button class="btn btn-danger btn-sm" onclick="OWNER_APP.deleteMenuItem('${escapeHTML(i.id)}')">Delete</button>
                    </div>
                  </td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  async toggleMenuAvail(itemId, available) {
    try {
      await callFunction("staffToggleMenuAvailability", { itemId, available });
      this.menuItems = await DB.getAllMenuItems();
      showToast(`Item marked ${available ? "Available" : "Sold Out"}.`, "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to update availability.", "error");
    }
  },

  openAddMenuModal() {
    const modalId = "owner-add-menu-modal";
    document.getElementById(modalId)?.remove();
    const bodyHtml = `
      <div class="form-group mb-3">
        <label>Outlet</label>
        <select id="own-menu-vendor" class="form-control">
          ${this.vendors.map((v) => `<option value="${escapeHTML(v.vendorId)}">${escapeHTML(v.name)}</option>`).join("")}
        </select>
      </div>
      <div class="form-group mb-3"><label>Item Name</label><input type="text" id="own-menu-name" class="form-control" /></div>
      <div class="form-group mb-3"><label>Category</label><input type="text" id="own-menu-cat" class="form-control" /></div>
      <div class="form-group mb-3"><label>Price (₹)</label><input type="number" id="own-menu-price" class="form-control" /></div>
      <div class="form-group mb-4"><label>Emoji</label><input type="text" id="own-menu-emoji" class="form-control" value="🍽️" /></div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitAddMenu('${modalId}')">Add Item</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Add Menu Item", bodyHtml));
    openModal(modalId);
  },

  async submitAddMenu(modalId) {
    const vendorId = document.getElementById("own-menu-vendor").value;
    const name = document.getElementById("own-menu-name").value.trim();
    const category = document.getElementById("own-menu-cat").value.trim();
    const price = Number(document.getElementById("own-menu-price").value);
    const emoji = document.getElementById("own-menu-emoji").value.trim() || "🍽️";
    if (!name || !category || !Number.isFinite(price) || price <= 0) {
      return showToast("Fill name, category, and positive price.", "error");
    }
    try {
      await callFunction("staffUpsertMenuItem", { vendorId, name, category, price, emoji, available: true });
      closeModal(modalId);
      this.menuItems = await DB.getAllMenuItems();
      showToast("Menu item added.", "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to add item.", "error");
    }
  },

  openEditMenuModal(itemId) {
    const item = this.menuItems.find((i) => i.id === itemId);
    if (!item) return;
    const modalId = "owner-edit-menu-modal";
    document.getElementById(modalId)?.remove();
    const bodyHtml = `
      <div class="form-group mb-3"><label>Item Name</label><input type="text" id="own-ed-name" class="form-control" value="${escapeHTML(item.name)}" /></div>
      <div class="form-group mb-3"><label>Category</label><input type="text" id="own-ed-cat" class="form-control" value="${escapeHTML(item.category)}" /></div>
      <div class="form-group mb-3"><label>Price (₹)</label><input type="number" id="own-ed-price" class="form-control" value="${Number(item.price)}" /></div>
      <div class="form-group mb-4"><label>Emoji</label><input type="text" id="own-ed-emoji" class="form-control" value="${escapeHTML(item.emoji || "🍽️")}" /></div>
      <button class="btn btn-primary btn-full" onclick="OWNER_APP.submitEditMenu('${escapeHTML(item.id)}', '${modalId}', ${Boolean(item.available)})">Save Changes</button>
    `;
    document.body.insertAdjacentHTML("beforeend", createModalHTML(modalId, "Edit Menu Item & Price", bodyHtml));
    openModal(modalId);
  },

  async submitEditMenu(itemId, modalId, available) {
    const name = document.getElementById("own-ed-name").value.trim();
    const category = document.getElementById("own-ed-cat").value.trim();
    const price = Number(document.getElementById("own-ed-price").value);
    const emoji = document.getElementById("own-ed-emoji").value.trim() || "🍽️";
    if (!name || !category || !Number.isFinite(price) || price <= 0) {
      return showToast("Fill valid name, category, and price.", "error");
    }
    try {
      await callFunction("staffUpsertMenuItem", { itemId, name, category, price, emoji, available });
      closeModal(modalId);
      this.menuItems = await DB.getAllMenuItems();
      showToast("Menu item updated (audit-logged).", "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to update item.", "error");
    }
  },

  async deleteMenuItem(itemId) {
    if (!confirm("Delete this menu item permanently?")) return;
    try {
      await callFunction("staffDeleteMenuItem", { itemId });
      this.menuItems = await DB.getAllMenuItems();
      showToast("Menu item deleted.", "success");
      this.refreshSilently();
    } catch (err) {
      showToast(err.message || "Failed to delete item.", "error");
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
          <h1 class="page-title">Staff &amp; Student Accounts</h1>
          <p class="page-subtitle">Provision staff logins, manage permissions, and enable/disable accounts</p>
        </div>
        <button class="btn btn-accent" onclick="OWNER_APP.openCreateStaffModal()">+ Create Staff Account</button>
      </div>

      <div class="menu-table-wrapper mb-8" data-reveal>
        <div class="table-controls">
          <h3 class="font-600">Canteen Staff (${staff.length})</h3>
        </div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Staff Member</th>
                <th>Outlet</th>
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
                        return `
                        <tr>
                          <td style="text-align:left">
                            <div class="font-600">${escapeHTML(u.name)}</div>
                            <div class="text-xs text-muted">${escapeHTML(u.email)}</div>
                          </td>
                          <td>${escapeHTML(this.vendorName(u.vendorId))}</td>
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
                  : `<tr><td colspan="5" class="text-muted" style="padding:24px">No staff accounts created yet.</td></tr>`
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
      <div class="form-group mb-3">
        <label>Assigned Outlet</label>
        <select id="st-vendor" class="form-control">
          ${this.vendors.map((v) => `<option value="${escapeHTML(v.vendorId)}">${escapeHTML(v.name)}</option>`).join("")}
        </select>
      </div>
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
    const vendorId = document.getElementById("st-vendor").value;
    const permissions = {
      orders: document.getElementById("st-perm-orders").checked,
      menu: document.getElementById("st-perm-menu").checked,
      inventory: document.getElementById("st-perm-inv").checked
    };
    try {
      await callFunction("createStaffAccount", { name, email, password, vendorId, permissions });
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
    const bodyHtml = `
      <p class="text-sm text-muted mb-3">${escapeHTML(u.name)} (${escapeHTML(u.email)})</p>
      <div class="form-group mb-3">
        <label>Assigned Outlet</label>
        <select id="ep-vendor" class="form-control">
          ${this.vendors.map((v) => `<option value="${escapeHTML(v.vendorId)}" ${v.vendorId === u.vendorId ? "selected" : ""}>${escapeHTML(v.name)}</option>`).join("")}
        </select>
      </div>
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
    const vendorId = document.getElementById("ep-vendor").value;
    const permissions = {
      orders: document.getElementById("ep-orders").checked,
      menu: document.getElementById("ep-menu").checked,
      inventory: document.getElementById("ep-inv").checked
    };
    try {
      await callFunction("updateStaffPermissions", { uid, vendorId, permissions });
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
    const filtered = this.auditLogs.filter((l) => {
      if (this.filters.vendorId !== "all" && l.vendorId !== this.filters.vendorId) return false;
      if (this.filters.auditActor !== "all" && l.actorUid !== this.filters.auditActor) return false;
      return true;
    });

    const actors = Array.from(
      new Map(this.auditLogs.map((l) => [l.actorUid, l.actorName || l.actorUid])).entries()
    );

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Staff Activity &amp; Audit Logs</h1>
          <p class="page-subtitle">Immutable server-written trail of menu, price, token, refund, account, and inventory actions</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('auditActor', this.value)">
            <option value="all">All Actors</option>
            ${actors.map(([uid, name]) => `<option value="${escapeHTML(uid)}" ${this.filters.auditActor === uid ? "selected" : ""}>${escapeHTML(name)}</option>`).join("")}
          </select>
        </div>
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
                <th>Outlet</th>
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
                          <td class="text-xs">${escapeHTML(this.vendorName(l.vendorId))}</td>
                          <td style="text-align:left; font-size:11px">
                            ${l.before ? `<div>Before: <code>${escapeHTML(JSON.stringify(l.before))}</code></div>` : ""}
                            ${l.after ? `<div>After: <code>${escapeHTML(JSON.stringify(l.after))}</code></div>` : ""}
                          </td>
                        </tr>
                      `;
                      })
                      .join("")
                  : `<tr><td colspan="6" class="text-muted" style="padding:28px">No audit log entries match filters.</td></tr>`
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

    const payments = this.payments.filter(
      (p) =>
        (this.filters.vendorId === "all" || p.vendorId === this.filters.vendorId) &&
        inRange(p.createdAt)
    );
    const orders = this.orders.filter(
      (o) =>
        (this.filters.vendorId === "all" || o.vendorId === this.filters.vendorId) &&
        inRange(o.createdAt)
    );
    const ledger = this.inventoryLedger.filter(
      (e) =>
        (this.filters.vendorId === "all" || e.vendorId === this.filters.vendorId) &&
        inRange(e.createdAt)
    );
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

    const vendorRows = this.vendors
      .filter((v) => this.filters.vendorId === "all" || v.vendorId === this.filters.vendorId)
      .map((v) => {
        const vp = payments.filter((p) => p.vendorId === v.vendorId);
        const vt = this.computePaymentTotals(vp);
        const vo = orders.filter((o) => o.vendorId === v.vendorId);
        return {
          vendorName: v.name,
          orders: vo.length,
          completed: vo.filter((o) => o.status === ORDER_STATUS.COMPLETED).length,
          gross: vt.grossCaptured,
          refunded: vt.totalRefunded,
          net: vt.netRevenue
        };
      });

    return `
      <div class="page-header flex justify-between items-center" data-reveal style="flex-wrap:wrap; gap:12px">
        <div>
          <h1 class="page-title">Operational Reports</h1>
          <p class="page-subtitle">Reconciled directly from server payment &amp; order records</p>
        </div>
        <div class="flex gap-2 flex-wrap">
          <select class="form-control" style="width:auto; padding:6px 10px; font-size:13px" onchange="OWNER_APP.setFilter('vendorId', this.value)">
            ${this.vendorFilterOptions(this.filters.vendorId)}
          </select>
          <input type="date" class="form-control" style="width:auto; padding:6px 10px; font-size:13px" value="${escapeHTML(this.filters.reportFrom)}" onchange="OWNER_APP.setFilter('reportFrom', this.value)" />
          <input type="date" class="form-control" style="width:auto; padding:6px 10px; font-size:13px" value="${escapeHTML(this.filters.reportTo)}" onchange="OWNER_APP.setFilter('reportTo', this.value)" />
        </div>
      </div>

      <div class="stats-grid mb-6" data-reveal>
        <div class="stat-card"><div class="stat-label">Gross Captured</div><div class="stat-value text-primary">₹${totals.grossCaptured}</div></div>
        <div class="stat-card"><div class="stat-label">Total Refunded</div><div class="stat-value text-error">₹${totals.totalRefunded}</div></div>
        <div class="stat-card"><div class="stat-label">Net Revenue</div><div class="stat-value text-success">₹${totals.netRevenue}</div></div>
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

      <div class="menu-table-wrapper" data-reveal>
        <div class="table-controls"><h3 class="font-600">Outlet Revenue Breakdown</h3></div>
        <div class="table-responsive">
          <table class="admin-table">
            <thead>
              <tr>
                <th style="text-align:left">Outlet</th>
                <th>Total Orders</th>
                <th>Completed</th>
                <th>Gross Captured</th>
                <th>Refunded</th>
                <th>Net Revenue</th>
              </tr>
            </thead>
            <tbody>
              ${vendorRows
                .map(
                  (r) => `
                <tr>
                  <td style="text-align:left" class="font-600">${escapeHTML(r.vendorName)}</td>
                  <td>${r.orders}</td>
                  <td>${r.completed}</td>
                  <td>₹${r.gross}</td>
                  <td class="text-error">₹${r.refunded}</td>
                  <td class="font-700 text-success">₹${r.net}</td>
                </tr>
              `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;
  },

  exportCSV(kind) {
    const { payments, orders, ledger } = this.getFilteredReportData();
    if (kind === "payments") {
      downloadCSV(
        payments.map((p) => ({
          paymentId: p.paymentId,
          orderId: p.orderId,
          vendorId: p.vendorId,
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
          vendorId: o.vendorId,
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
          vendorId: e.vendorId,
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
          vendorId: l.vendorId || "",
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
