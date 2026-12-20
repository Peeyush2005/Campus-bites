// ============================================================
//  Kuksi — js/student.js
//  Single-restaurant Student & Faculty SPA:
//  - Menu-first home with live Firestore listeners (onSnapshot)
//  - Cart reconciliation for price/availability/archive/schedule changes
//  - Active QR tokens, live order tracking, history, reorder & profile
// ============================================================

const STUDENT_APP = {
  currentRoute: "home",
  viewContainer: null,
  historyFilter: "all",
  orders: [],
  tokens: [],
  restaurant: null,
  menuItems: [],
  menuSearchQuery: "",
  _menuLoadedOnce: false,
  _unsubOrders: null,
  _unsubTokens: null,
  _unsubRestaurant: null,
  _unsubMenu: null,
  _scheduleTimer: null,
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
    this.cleanupUserListeners();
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

  startMenuListeners() {
    this.stopMenuListeners();

    this._unsubRestaurant = listenToRestaurant((rest) => {
      this.restaurant = rest;
      const result = Cart.reconcileWithMenu(this.menuItems, this.restaurant);
      if (this.currentRoute === "home" || this.currentRoute === "menu") {
        this.refreshMenuViewSilently();
      }
      if (result.newlyUnavailable.length > 0 && this._menuLoadedOnce) {
        showToast(
          `Cart updated: ${result.newlyUnavailable.join(", ")} no longer available.`,
          "warning",
          4500
        );
      }
    });

    this._unsubMenu = listenToMenuItems((items) => {
      const wasLoaded = this._menuLoadedOnce;
      this.menuItems = items;
      this._menuLoadedOnce = true;

      const result = Cart.reconcileWithMenu(this.menuItems, this.restaurant);
      if (this.currentRoute === "home" || this.currentRoute === "menu") {
        this.refreshMenuViewSilently();
      }
      if (wasLoaded) {
        if (result.newlyUnavailable.length > 0) {
          showToast(
            `Cart updated: ${result.newlyUnavailable.join(", ")} is no longer available.`,
            "warning",
            4500
          );
        } else if (result.newlyPriceChanged.length > 0) {
          const p = result.newlyPriceChanged[0];
          showToast(
            `Price updated for ${p.name}: ${formatPaise(p.from)} → ${formatPaise(p.to)}. Confirm in cart.`,
            "warning",
            5000
          );
        }
      }
    });

    this._scheduleTimer = setInterval(() => {
      if (this.currentRoute !== "home" && this.currentRoute !== "menu") return;
      Cart.reconcileWithMenu(this.menuItems, this.restaurant);
      this.refreshMenuViewSilently();
    }, 30000);
  },

  stopMenuListeners() {
    if (typeof this._unsubRestaurant === "function") {
      this._unsubRestaurant();
      this._unsubRestaurant = null;
    }
    if (typeof this._unsubMenu === "function") {
      this._unsubMenu();
      this._unsubMenu = null;
    }
    if (this._scheduleTimer) {
      clearInterval(this._scheduleTimer);
      this._scheduleTimer = null;
    }
  },

  cleanupUserListeners() {
    if (typeof this._unsubOrders === "function") {
      this._unsubOrders();
      this._unsubOrders = null;
    }
    if (typeof this._unsubTokens === "function") {
      this._unsubTokens();
      this._unsubTokens = null;
    }
  },

  cleanupListeners() {
    this.cleanupUserListeners();
    this.stopMenuListeners();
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

  refreshMenuViewSilently() {
    if (!this.viewContainer || (this.currentRoute !== "home" && this.currentRoute !== "menu")) {
      return;
    }
    const headerSlot = document.getElementById("menu-header-slot");
    const bannerSlot = document.getElementById("menu-closed-banner-slot");
    const tabsSlot = document.getElementById("menu-tabs-slot");
    const listsSlot = document.getElementById("menu-lists");

    if (!headerSlot || !bannerSlot || !tabsSlot || !listsSlot) {
      this.viewContainer.innerHTML = this.renderMenuShell();
      this.bindMenuSearch();
      initScrollReveal();
      return;
    }

    const parts = this.buildMenuSectionsHTML();
    headerSlot.innerHTML = this.buildRestaurantHeaderHTML();
    bannerSlot.innerHTML = this.buildClosedBannerHTML();
    tabsSlot.innerHTML = parts.tabsHTML;
    listsSlot.innerHTML = parts.listsHTML;
    this.applyMenuSearchFilter(this.menuSearchQuery);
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

  async navigate(route) {
    const isMenuRoute = route === "home" || route === "menu";
    this.currentRoute = isMenuRoute ? "home" : route;

    // Unsubscribe from menu listeners when leaving menu route
    if (!isMenuRoute) {
      this.stopMenuListeners();
    }

    document.querySelectorAll("[data-route]").forEach((el) => {
      if (el.getAttribute("data-route") === this.currentRoute) el.classList.add("active");
      else el.classList.remove("active");
    });

    this.viewContainer.innerHTML = `<div style="text-align:center; padding:100px; opacity:0.5"><span class="loader-spinner" style="display:inline-block"></span></div>`;

    let html = "";
    try {
      switch (this.currentRoute) {
        case "home":
          html = await this.renderMenuPage();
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
          html = await this.renderMenuPage();
          break;
      }
      this.viewContainer.innerHTML = html;
      initScrollReveal();

      if (this.currentRoute === "home") {
        this.bindMenuSearch();
        this.applyMenuSearchFilter(this.menuSearchQuery);
        this.startMenuListeners();
      }
      if (this.currentRoute === "profile") this.bindProfileTabs();
      if (this.currentRoute === "orders" || this.currentRoute === "tokens") {
        await this.renderQRCodes();
      }
    } catch (e) {
      console.error(e);
      this.viewContainer.innerHTML = `<div class="empty-state"><div class="empty-icon">⚠️</div><h3>Oops!</h3><p>Could not load the page. Please try again.</p></div>`;
    }
  },

  async renderPage() {
    await this.navigate(this.currentRoute);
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

  // ─── MENU (Home) View ────────────────────────────────────────
  async renderMenuPage() {
    const [restaurant, items] = await Promise.all([
      DB.getRestaurant(),
      DB.getMenuItems(RESTAURANT_ID)
    ]);
    this.restaurant = restaurant;
    this.menuItems = items;
    this._menuLoadedOnce = true;

    Cart.reconcileWithMenu(this.menuItems, this.restaurant);
    return this.renderMenuShell();
  },

  buildRestaurantHeaderHTML() {
    const r = this.restaurant;
    const name = r?.name || RESTAURANT_NAME;
    const isClosed = !r || r.isOpen !== true;
    const metaParts = [];

    if (r?.reviewCount > 0 && Number(r?.rating) > 0) {
      metaParts.push(`<span class="restaurant-meta-pill">★ ${Number(r.rating).toFixed(1)} (${Number(r.reviewCount)})</span>`);
    }
    if (Number(r?.prepTimeMin) > 0) {
      metaParts.push(`<span class="restaurant-meta-pill">⏱ ~${Number(r.prepTimeMin)} min</span>`);
    }
    if (r?.hours && String(r.hours).trim()) {
      metaParts.push(`<span class="restaurant-meta-pill">🕒 ${escapeHTML(r.hours)}</span>`);
    }
    if (r?.address && String(r.address).trim()) {
      metaParts.push(`<span class="restaurant-meta-pill">📍 ${escapeHTML(r.address)}</span>`);
    }
    if (r?.phone && String(r.phone).trim()) {
      metaParts.push(`<span class="restaurant-meta-pill">📞 ${escapeHTML(r.phone)}</span>`);
    }

    const logoHtml =
      r?.logo && String(r.logo).trim()
        ? `<img src="${escapeHTML(r.logo)}" alt="${escapeHTML(name)}" class="restaurant-logo-img" onerror="this.style.display='none';" />`
        : `<span class="restaurant-wordmark-mark" aria-hidden="true">${escapeHTML(r?.emoji || "🍽️")}</span>`;

    return `
      <div class="restaurant-hero-identity">
        <div class="restaurant-logo-box">${logoHtml}</div>
        <div style="min-width:0">
          <div class="restaurant-title-row">
            <h1 class="page-title" style="margin-bottom:0">${escapeHTML(name)}</h1>
            <span class="badge ${isClosed ? "badge-error" : "badge-success"}" id="restaurant-status-badge">${isClosed ? "CLOSED" : "OPEN"}</span>
          </div>
          ${metaParts.length > 0 ? `<div class="restaurant-meta-row">${metaParts.join("")}</div>` : `<p class="page-subtitle" style="margin-top:4px">Freshly prepared to order</p>`}
        </div>
      </div>
    `;
  },

  buildClosedBannerHTML() {
    if (!this.restaurant || this.restaurant.isOpen !== true) {
      const reason = this.restaurant?.closedReason
        ? ` ${escapeHTML(this.restaurant.closedReason)}`
        : "";
      const reopen = this.restaurant?.reopenTime
        ? ` Reopens at ${escapeHTML(this.restaurant.reopenTime)}.`
        : "";
      return `
        <div class="closed-state-banner" id="restaurant-closed-banner" role="alert">
          <div>
            <strong>${escapeHTML(this.restaurant?.name || RESTAURANT_NAME)} is currently closed.</strong>
            <p style="font-size:13px; margin-top:4px">You can browse the menu, but ordering is disabled right now.${reason}${reopen}</p>
          </div>
        </div>
      `;
    }
    return "";
  },

  buildMenuItemCardHTML(item, isClosed) {
    const withinSchedule = isMenuItemWithinSchedule(item);
    const isSoldOut = item.available !== true;
    const canOrder = !isClosed && !isSoldOut && withinSchedule;
    const scheduleWindow = formatScheduleWindow(item.schedule);
    const safeId = escapeHTML(item.id);
    const searchText = escapeHTML(`${item.name || ""} ${item.description || ""} ${item.category || ""}`.toLowerCase());

    const mediaHtml = item.photoUrl
      ? `<img src="${escapeHTML(item.photoUrl)}" alt="${escapeHTML(item.name)}" class="menu-item-photo" loading="lazy" onerror="this.style.display='none'; if(this.nextElementSibling) this.nextElementSibling.style.display='flex';" /><div class="menu-item-emoji-inner" style="display:none">${escapeHTML(item.emoji || "🍽️")}</div>`
      : `<div class="menu-item-emoji-inner">${escapeHTML(item.emoji || "🍽️")}</div>`;

    const badges = [];
    if (item.isSpecial === true) {
      badges.push(`<span class="badge menu-badge-special">★ Today's Special</span>`);
    }
    if (scheduleWindow) {
      badges.push(`<span class="badge menu-badge-schedule">🕒 ${escapeHTML(scheduleWindow)}</span>`);
    }
    if (Number(item.prepTime) > 0) {
      badges.push(`<span class="menu-prep-time">⏱ ${Number(item.prepTime)}m</span>`);
    }

    let actionHtml = "";
    if (isClosed) {
      actionHtml = `<span class="badge badge-error menu-action-badge">Closed</span>`;
    } else if (isSoldOut) {
      actionHtml = `<span class="badge badge-error menu-action-badge">Sold Out</span>`;
    } else if (!withinSchedule) {
      actionHtml = `<span class="badge menu-badge-offhours menu-action-badge">Off Hours</span>`;
    } else {
      actionHtml = `<button class="qty-btn menu-add-btn" aria-label="Add ${escapeHTML(item.name)} to cart" data-add-item-id="${safeId}" onclick="STUDENT_APP.addItemToCart('${safeId}')">+</button>`;
    }

    return `
      <div class="menu-item-card ${!canOrder ? "unavailable" : ""}" data-search-item data-search-text="${searchText}" data-item-id="${safeId}">
        ${!isClosed && isSoldOut ? `<div class="oos-badge">Sold Out</div>` : ""}
        <div class="menu-item-media">${mediaHtml}</div>
        <div class="menu-item-info">
          <h4 class="menu-item-name">${escapeHTML(item.name)}</h4>
          ${item.description ? `<p class="menu-item-desc">${escapeHTML(item.description)}</p>` : ""}
          ${badges.length > 0 ? `<div class="menu-item-badges">${badges.join("")}</div>` : ""}
          <div class="menu-item-price">${formatPrice(item.price)}</div>
        </div>
        <div class="menu-item-action">${actionHtml}</div>
      </div>
    `;
  },

  buildMenuSectionsHTML() {
    const isClosed = !this.restaurant || this.restaurant.isOpen !== true;
    const items = Array.isArray(this.menuItems) ? this.menuItems : [];

    if (items.length === 0) {
      return {
        tabsHTML: "",
        listsHTML: `
          <div class="empty-state">
            <div class="empty-icon">🍽️</div>
            <h3>Menu is being updated</h3>
            <p>Check back shortly for today's offerings from ${escapeHTML(RESTAURANT_NAME)}.</p>
          </div>
        `
      };
    }

    const menuMap = new Map();
    for (const item of items) {
      const catName = String(item.category || "Menu").trim() || "Menu";
      if (!menuMap.has(catName)) menuMap.set(catName, []);
      menuMap.get(catName).push(item);
    }

    const orderedCategories = normalizeCategories(this.restaurant?.categories).map((c) => c.name);
    for (const catName of menuMap.keys()) {
      if (!orderedCategories.includes(catName)) orderedCategories.push(catName);
    }
    const visibleCategories = orderedCategories.filter((c) => (menuMap.get(c) || []).length > 0);
    const specials = items.filter((i) => i.isSpecial === true);

    const tabs = [];
    if (specials.length > 0) {
      tabs.push({ id: "specials", label: "★ Specials" });
    }
    visibleCategories.forEach((cat, idx) => {
      tabs.push({ id: `cat-${idx}-${cat.replace(/[^a-zA-Z0-9]/g, "")}`, label: cat });
    });

    const tabsHTML = tabs
      .map(
        (t, i) => `
          <button type="button" class="tab-btn ${i === 0 ? "active" : ""}" onclick="STUDENT_APP.scrollToCategory(this, '${escapeHTML(t.id)}')">${escapeHTML(t.label)}</button>
        `
      )
      .join("");

    let listsHTML = "";
    if (specials.length > 0) {
      listsHTML += `
        <div class="category-section" id="specials">
          <h3 class="category-title"><span>★ Today's Specials</span> <span class="category-count">${specials.length}</span></h3>
          <div class="menu-grid">
            ${specials.map((item) => this.buildMenuItemCardHTML(item, isClosed)).join("")}
          </div>
        </div>
      `;
    }

    visibleCategories.forEach((cat, idx) => {
      const catItems = menuMap.get(cat) || [];
      const secId = `cat-${idx}-${cat.replace(/[^a-zA-Z0-9]/g, "")}`;
      listsHTML += `
        <div class="category-section" id="${escapeHTML(secId)}">
          <h3 class="category-title"><span>${escapeHTML(cat)}</span> <span class="category-count">${catItems.length}</span></h3>
          <div class="menu-grid">
            ${catItems.map((item) => this.buildMenuItemCardHTML(item, isClosed)).join("")}
          </div>
        </div>
      `;
    });

    listsHTML += `
      <div class="empty-state" id="menu-no-results" style="display:none">
        <div class="empty-icon">🔍</div>
        <h3>No matching items</h3>
        <p>Try a different search term.</p>
      </div>
    `;

    return { tabsHTML, listsHTML };
  },

  renderMenuShell() {
    const parts = this.buildMenuSectionsHTML();
    return `
      <div class="page-header menu-page-header">
        <div id="menu-header-slot">${this.buildRestaurantHeaderHTML()}</div>
        <div class="search-bar menu-search-bar">
          <span class="search-icon">🔍</span>
          <input type="text" id="menu-search" placeholder="Search menu..." value="${escapeHTML(this.menuSearchQuery)}" aria-label="Search menu" />
        </div>
      </div>

      <div id="menu-closed-banner-slot">${this.buildClosedBannerHTML()}</div>

      <div class="category-tabs" id="menu-tabs-slot">${parts.tabsHTML}</div>

      <div id="menu-lists">${parts.listsHTML}</div>
    `;
  },

  scrollToCategory(btn, sectionId) {
    document.querySelectorAll("#menu-tabs-slot .tab-btn").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    document.getElementById(sectionId)?.scrollIntoView({ behavior: "smooth", block: "start" });
  },

  addItemToCart(itemId) {
    const item = this.menuItems.find((i) => i.id === itemId);
    if (!item) {
      showToast("This item is no longer available.", "error");
      return;
    }
    Cart.add(item, 1);
  },

  bindMenuSearch() {
    const input = document.getElementById("menu-search");
    if (!input) return;
    input.addEventListener("input", (e) => {
      this.menuSearchQuery = e.target.value;
      this.applyMenuSearchFilter(this.menuSearchQuery);
    });
  },

  applyMenuSearchFilter(query) {
    const txt = String(query || "").trim().toLowerCase();
    let totalVisible = 0;

    document.querySelectorAll("#menu-lists [data-search-item]").forEach((el) => {
      const hay = el.getAttribute("data-search-text") || el.textContent.toLowerCase();
      const match = !txt || hay.includes(txt);
      el.style.display = match ? "" : "none";
      if (match) totalVisible++;
    });

    document.querySelectorAll("#menu-lists .category-section").forEach((sec) => {
      const hasVisible = Array.from(sec.querySelectorAll("[data-search-item]")).some(
        (el) => el.style.display !== "none"
      );
      sec.style.display = hasVisible ? "" : "none";
    });

    const emptyEl = document.getElementById("menu-no-results");
    if (emptyEl) {
      emptyEl.style.display = txt && totalVisible === 0 ? "" : "none";
    }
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
        o._qWait = await QueueManager.getWaitTimeStr(o._qPos);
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
          <button class="btn btn-primary mt-3" onclick="STUDENT_APP.navigate('home')">Browse Menu</button>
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
              <div class="history-title">${escapeHTML(o.vendorName || RESTAURANT_NAME)}</div>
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
              ? `<div style="font-size:12px; color:var(--info); margin-bottom:8px">Refunded: ${formatPrice(o.refundAmount)} (${Number(o.refundPct || 0)}%)${o.refundRef ? ` • Ref: <code>${escapeHTML(o.refundRef)}</code>` : ""}</div>`
              : ""
          }

          <div class="history-footer">
            <div class="history-total">${formatPrice(o.totalAmount)}</div>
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
                ? `<button class="btn btn-accent btn-sm" onclick="Reviews.openReviewModal('${escapeHTML(o.id)}')">⭐ Rate &amp; Review</button>`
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
    const [rest, menuItems] = await Promise.all([
      DB.getRestaurant(),
      DB.getMenuItems(RESTAURANT_ID)
    ]);
    if (!rest || rest.isOpen !== true) {
      return showToast(`${RESTAURANT_NAME} is currently closed. Cannot reorder right now.`, "error");
    }

    const menuById = new Map(menuItems.map((m) => [m.id, m]));
    const availableItems = [];
    const skippedNames = [];
    let hasPriceDiff = false;

    for (const item of o.items || []) {
      const fresh = menuById.get(item.id);
      if (fresh && fresh.available === true && isMenuItemWithinSchedule(fresh)) {
        const oldPaise = toPaise(item.price);
        if (oldPaise > 0 && oldPaise !== toPaise(fresh.price)) hasPriceDiff = true;
        availableItems.push({ fresh, qty: item.qty, oldPaise });
      } else {
        skippedNames.push(item.name);
      }
    }

    if (availableItems.length === 0) {
      return showToast("None of the items from this order are currently available.", "error");
    }

    Cart.clear();
    Cart.restaurantOpen = rest.isOpen === true;
    Cart.restaurantName = rest.name || RESTAURANT_NAME;

    for (const entry of availableItems) {
      await Cart.add(entry.fresh, entry.qty, {
        previousPricePaise: entry.oldPaise > 0 ? entry.oldPaise : null,
        silent: true,
        autoOpen: false
      });
    }

    if (skippedNames.length > 0 && hasPriceDiff) {
      showToast(
        `Skipped unavailable items (${skippedNames.join(", ")}). Some prices changed — confirm in cart.`,
        "warning",
        5000
      );
    } else if (skippedNames.length > 0) {
      showToast(`Skipped unavailable items: ${skippedNames.join(", ")}`, "warning", 4500);
    } else if (hasPriceDiff) {
      showToast("Items added at current prices. Please confirm the updated total in cart.", "warning", 4500);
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
            <h4>${escapeHTML(o.vendorName || RESTAURANT_NAME)}</h4>
            <p>${formatDate(o.createdAt)} • ${formatPrice(o.totalAmount)} • ${escapeHTML(o.orderId)}</p>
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
