// ============================================================
//  Kuksi — js/demo-backend.js
//  CLIENT DEMO / SIMULATION MODE (Vercel static hosting)
//  In-browser localStorage + BroadcastChannel backend that replaces
//  Firebase Auth, Firestore, Storage, and Cloud Functions for demos.
//  Zero real payments, zero external API calls, clearly labelled SAMPLE data.
// ============================================================

const DEMO_MODE = true;
const DEMO_STORE_KEY = "kuksi_demo_state_v1";
const DEMO_AUTH_KEY = "kuksi_demo_auth_uid";
const DEMO_CHANNEL_NAME = "kuksi_demo_sync_v1";

// Shared runtime constants (normally from js/config.js)
const SESSION_KEY = "cb_session";
const CART_KEY = "cb_cart";
const NOTIF_PREFIX = "cb_notifications_";
const AUTO_CANCEL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COIN_RATE = 10;
const BIRTHDAY_REWARD = 50;
const FUNCTIONS_REGION = "asia-south1";
const RAZORPAY_KEY_ID = "demo_mode_disabled";
const firebaseConfig = { projectId: "kuksi-demo" };
let db = null;
let auth = null;
let storage = null;
let functions = null;

function _demoId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
}

function _demoNow() {
  return new Date().toISOString();
}

function _demoDeepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function _createDefaultDemoState() {
  const now = _demoNow();
  const earlier = new Date(Date.now() - 45 * 60 * 1000).toISOString();
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  return {
    config: {
      app: {
        allowedDomains: DEFAULT_ALLOWED_DOMAINS
      },
      features: { ...FEATURES },
      refundPolicy: { ...DEFAULT_REFUND_POLICY }
    },
    vendors: {
      kuksi: {
        vendorId: RESTAURANT_ID,
        name: RESTAURANT_NAME,
        type: "Restaurant",
        emoji: "🍽️",
        isOpen: true,
        reopenTime: null,
        closedReason: null,
        rating: 4.7,
        reviewCount: 2,
        cancellationRate: 0,
        orderCount: 2,
        missedOrdersCount: 0,
        prepTimeMin: 10,
        categories: [
          { id: "cat_snacks", name: "SAMPLE – Snacks" },
          { id: "cat_meals", name: "SAMPLE – Quick Meals" },
          { id: "cat_bevs", name: "SAMPLE – Beverages" }
        ],
        lastUpdated: now
      }
    },
    users: {
      demo_owner: {
        uid: "demo_owner",
        email: "owner@kuksi.app",
        name: "Kuksi Owner (Demo)",
        phone: "",
        role: ROLES.OWNER,
        vendorId: RESTAURANT_ID,
        permissions: { orders: true, menu: true, inventory: true },
        coins: 0,
        disabled: false,
        createdAt: yesterday,
        _demoPassword: "Owner@1234"
      },
      demo_staff: {
        uid: "demo_staff",
        email: "staff@kuksi.app",
        name: "Counter Staff (Demo)",
        phone: "",
        role: ROLES.STAFF,
        vendorId: RESTAURANT_ID,
        permissions: { orders: true, menu: true, inventory: true },
        coins: 0,
        disabled: false,
        createdAt: yesterday,
        _demoPassword: "Staff@1234"
      },
      demo_student: {
        uid: "demo_student",
        email: "student@s.amity.edu",
        name: "Aarav (Demo Student)",
        phone: "9876543210",
        role: ROLES.STUDENT,
        vendorId: null,
        permissions: null,
        coins: 15,
        coinHistory: [{ amount: 15, desc: "Order ORD-DEMO-1001", date: yesterday }],
        disabled: false,
        createdAt: yesterday,
        _demoPassword: "Student@1234"
      },
      demo_faculty: {
        uid: "demo_faculty",
        email: "faculty@blr.amity.edu",
        name: "Dr. Meera (Demo Faculty)",
        phone: "9876500000",
        role: ROLES.FACULTY,
        vendorId: null,
        permissions: null,
        coins: 0,
        disabled: false,
        createdAt: yesterday,
        _demoPassword: "Faculty@1234"
      }
    },
    menuItems: {
      item_puff: {
        id: "item_puff",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Veg Puff",
        category: "SAMPLE – Snacks",
        price: 19.99,
        emoji: "🥐",
        prepTime: 6,
        available: true,
        archived: false,
        sortOrder: 0,
        description: "SAMPLE – Flaky baked puff pastry (demo item, decimal price test).",
        photoUrl: null,
        photoPath: null,
        isSpecial: true,
        schedule: { enabled: false, startTime: "", endTime: "" },
        orderCount: 12,
        avgRating: 4.8,
        createdAt: yesterday,
        updatedAt: now
      },
      item_samosa: {
        id: "item_samosa",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Punjabi Samosa (2 pcs)",
        category: "SAMPLE – Snacks",
        price: 30,
        emoji: "🥟",
        prepTime: 5,
        available: true,
        archived: false,
        sortOrder: 1,
        description: "SAMPLE – Crispy spiced potato filling with chutney.",
        photoUrl: null,
        photoPath: null,
        isSpecial: false,
        schedule: { enabled: false, startTime: "", endTime: "" },
        orderCount: 18,
        avgRating: 4.6,
        createdAt: yesterday,
        updatedAt: now
      },
      item_dosa: {
        id: "item_dosa",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Masala Dosa",
        category: "SAMPLE – Quick Meals",
        price: 65,
        emoji: "🥞",
        prepTime: 12,
        available: true,
        archived: false,
        sortOrder: 2,
        description: "SAMPLE – Served hot with sambar and coconut chutney.",
        photoUrl: null,
        photoPath: null,
        isSpecial: true,
        schedule: { enabled: false, startTime: "", endTime: "" },
        orderCount: 9,
        avgRating: 4.7,
        createdAt: yesterday,
        updatedAt: now
      },
      item_poha: {
        id: "item_poha",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Morning Poha",
        category: "SAMPLE – Quick Meals",
        price: 40,
        emoji: "🍲",
        prepTime: 8,
        available: true,
        archived: false,
        sortOrder: 3,
        description: "SAMPLE – Breakfast window example (07:00–11:30 IST).",
        photoUrl: null,
        photoPath: null,
        isSpecial: false,
        schedule: { enabled: true, startTime: "07:00", endTime: "11:30" },
        orderCount: 4,
        avgRating: 4.5,
        createdAt: yesterday,
        updatedAt: now
      },
      item_chai: {
        id: "item_chai",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Masala Chai",
        category: "SAMPLE – Beverages",
        price: 20,
        emoji: "☕",
        prepTime: 4,
        available: true,
        archived: false,
        sortOrder: 4,
        description: "SAMPLE – Freshly brewed cardamom & ginger tea.",
        photoUrl: null,
        photoPath: null,
        isSpecial: false,
        schedule: { enabled: false, startTime: "", endTime: "" },
        orderCount: 25,
        avgRating: 4.9,
        createdAt: yesterday,
        updatedAt: now
      },
      item_coffee: {
        id: "item_coffee",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Cold Coffee",
        category: "SAMPLE – Beverages",
        price: 45,
        emoji: "🧋",
        prepTime: 5,
        available: false,
        archived: false,
        sortOrder: 5,
        description: "SAMPLE – Temporarily marked sold out for demo.",
        photoUrl: null,
        photoPath: null,
        isSpecial: false,
        schedule: { enabled: false, startTime: "", endTime: "" },
        orderCount: 11,
        avgRating: 4.4,
        createdAt: yesterday,
        updatedAt: now
      },
      item_archived: {
        id: "item_archived",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Seasonal Mango Shake",
        category: "SAMPLE – Beverages",
        price: 60,
        emoji: "🥭",
        prepTime: 6,
        available: false,
        archived: true,
        archivedAt: yesterday,
        archivedBy: "demo_owner",
        sortOrder: 6,
        description: "SAMPLE – Archived example (hidden from students, restorable by owner).",
        photoUrl: null,
        photoPath: null,
        isSpecial: false,
        schedule: { enabled: false, startTime: "", endTime: "" },
        orderCount: 3,
        avgRating: 4.5,
        createdAt: yesterday,
        updatedAt: yesterday
      }
    },
    orders: {
      "ORD-DEMO-1001": {
        id: "ORD-DEMO-1001",
        orderId: "ORD-DEMO-1001",
        paymentId: "PAY-DEMO-1001",
        razorpayOrderId: "order_demo_1001",
        razorpayPaymentId: "pay_demo_1001",
        transactionRef: "pay_demo_1001",
        userId: "demo_student",
        userName: "Aarav (Demo Student)",
        userEmail: "student@s.amity.edu",
        vendorId: RESTAURANT_ID,
        vendorName: RESTAURANT_NAME,
        items: [
          { id: "item_puff", name: "SAMPLE – Veg Puff", price: 19.99, pricePaise: 1999, qty: 2, emoji: "🥐" },
          { id: "item_chai", name: "SAMPLE – Masala Chai", price: 20, pricePaise: 2000, qty: 1, emoji: "☕" }
        ],
        amountPaise: 5998,
        totalAmount: 59.98,
        currency: "INR",
        status: ORDER_STATUS.COMPLETED,
        paymentStatus: "paid",
        timeSlot: "1:00 PM",
        tokenId: "TOK-DEMO-1001",
        pickupToken: "482910",
        paperTokenNumber: 1,
        coinsEarned: 5,
        queueNumber: 1,
        statusHistory: [
          { status: ORDER_STATUS.AWAITING_PAYMENT, time: yesterday, by: "demo_student" },
          { status: ORDER_STATUS.PENDING, time: yesterday, by: "demo_gateway" },
          { status: ORDER_STATUS.ACCEPTED, time: yesterday, by: "demo_staff" },
          { status: ORDER_STATUS.PREPARING, time: yesterday, by: "demo_staff" },
          { status: ORDER_STATUS.READY, time: yesterday, by: "demo_staff" },
          { status: ORDER_STATUS.VERIFIED, time: yesterday, by: "demo_staff" },
          { status: ORDER_STATUS.COMPLETED, time: yesterday, by: "demo_staff" }
        ],
        createdAt: yesterday,
        updatedAt: yesterday
      },
      "ORD-DEMO-1002": {
        id: "ORD-DEMO-1002",
        orderId: "ORD-DEMO-1002",
        paymentId: "PAY-DEMO-1002",
        razorpayOrderId: "order_demo_1002",
        razorpayPaymentId: "pay_demo_1002",
        transactionRef: "pay_demo_1002",
        userId: "demo_student",
        userName: "Aarav (Demo Student)",
        userEmail: "student@s.amity.edu",
        vendorId: RESTAURANT_ID,
        vendorName: RESTAURANT_NAME,
        items: [
          { id: "item_dosa", name: "SAMPLE – Masala Dosa", price: 65, pricePaise: 6500, qty: 1, emoji: "🥞" }
        ],
        amountPaise: 6500,
        totalAmount: 65,
        currency: "INR",
        status: ORDER_STATUS.READY,
        paymentStatus: "paid",
        timeSlot: "ASAP (Next Slot)",
        tokenId: "TOK-DEMO-1002",
        pickupToken: "739204",
        qrPayload: JSON.stringify({
          v: 1,
          orderId: "ORD-DEMO-1002",
          tokenId: "TOK-DEMO-1002",
          code: "739204",
          vendorId: RESTAURANT_ID
        }),
        paperTokenNumber: null,
        coinsEarned: 6,
        queueNumber: 1,
        statusHistory: [
          { status: ORDER_STATUS.AWAITING_PAYMENT, time: earlier, by: "demo_student" },
          { status: ORDER_STATUS.PENDING, time: earlier, by: "demo_gateway" },
          { status: ORDER_STATUS.ACCEPTED, time: earlier, by: "demo_staff" },
          { status: ORDER_STATUS.PREPARING, time: earlier, by: "demo_staff" },
          { status: ORDER_STATUS.READY, time: earlier, by: "demo_staff" }
        ],
        createdAt: earlier,
        updatedAt: earlier
      }
    },
    payments: {
      "PAY-DEMO-1001": {
        id: "PAY-DEMO-1001",
        paymentId: "PAY-DEMO-1001",
        orderId: "ORD-DEMO-1001",
        userId: "demo_student",
        vendorId: RESTAURANT_ID,
        amount: 59.98,
        amountPaise: 5998,
        refundedAmount: 0,
        currency: "INR",
        status: "captured",
        razorpayOrderId: "order_demo_1001",
        razorpayPaymentId: "pay_demo_1001",
        transactionRef: "pay_demo_1001",
        refunds: [],
        createdAt: yesterday,
        updatedAt: yesterday
      },
      "PAY-DEMO-1002": {
        id: "PAY-DEMO-1002",
        paymentId: "PAY-DEMO-1002",
        orderId: "ORD-DEMO-1002",
        userId: "demo_student",
        vendorId: RESTAURANT_ID,
        amount: 65,
        amountPaise: 6500,
        refundedAmount: 0,
        currency: "INR",
        status: "captured",
        razorpayOrderId: "order_demo_1002",
        razorpayPaymentId: "pay_demo_1002",
        transactionRef: "pay_demo_1002",
        refunds: [],
        createdAt: earlier,
        updatedAt: earlier
      }
    },
    tokens: {
      "TOK-DEMO-1001": {
        id: "TOK-DEMO-1001",
        tokenId: "TOK-DEMO-1001",
        orderId: "ORD-DEMO-1001",
        paymentId: "PAY-DEMO-1001",
        transactionRef: "pay_demo_1001",
        userId: "demo_student",
        vendorId: RESTAURANT_ID,
        code: "482910",
        qrPayload: JSON.stringify({ v: 1, orderId: "ORD-DEMO-1001", tokenId: "TOK-DEMO-1001", code: "482910", vendorId: RESTAURANT_ID }),
        status: TOKEN_STATUS.USED,
        paperTokenNumber: 1,
        createdAt: yesterday,
        verifiedAt: yesterday,
        verifiedBy: "demo_staff",
        verifiedByName: "Counter Staff (Demo)",
        usedAt: yesterday
      },
      "TOK-DEMO-1002": {
        id: "TOK-DEMO-1002",
        tokenId: "TOK-DEMO-1002",
        orderId: "ORD-DEMO-1002",
        paymentId: "PAY-DEMO-1002",
        transactionRef: "pay_demo_1002",
        userId: "demo_student",
        vendorId: RESTAURANT_ID,
        code: "739204",
        qrPayload: JSON.stringify({ v: 1, orderId: "ORD-DEMO-1002", tokenId: "TOK-DEMO-1002", code: "739204", vendorId: RESTAURANT_ID }),
        status: TOKEN_STATUS.ACTIVE,
        paperTokenNumber: null,
        createdAt: earlier,
        verifiedAt: null,
        verifiedBy: null,
        usedAt: null
      }
    },
    inventoryItems: {
      inv_potato: {
        id: "inv_potato",
        itemId: "inv_potato",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Potatoes",
        baseUnit: "g",
        currentQty: 750,
        totalReceivedBase: 1000,
        totalConsumedBase: 250,
        netCorrectionBase: 0,
        status: INVENTORY_STATUS.ACTIVE,
        lowStockThreshold: 300,
        lastUpdatedBy: "demo_staff",
        lastUpdatedByName: "Counter Staff (Demo)",
        updatedAt: earlier
      },
      inv_milk: {
        id: "inv_milk",
        itemId: "inv_milk",
        vendorId: RESTAURANT_ID,
        name: "SAMPLE – Milk",
        baseUnit: "ml",
        currentQty: 2000,
        totalReceivedBase: 2500,
        totalConsumedBase: 500,
        netCorrectionBase: 0,
        status: INVENTORY_STATUS.ACTIVE,
        lowStockThreshold: 500,
        lastUpdatedBy: "demo_staff",
        lastUpdatedByName: "Counter Staff (Demo)",
        updatedAt: earlier
      }
    },
    inventoryLedger: [
      {
        id: "led_demo_1",
        entryId: "led_demo_1",
        vendorId: RESTAURANT_ID,
        itemId: "inv_potato",
        itemName: "SAMPLE – Potatoes",
        type: INVENTORY_LEDGER_TYPES.RECEIVED,
        qty: 1,
        unit: "kg",
        baseUnit: "g",
        deltaBase: 1000,
        balanceAfterBase: 1000,
        staffUid: "demo_staff",
        staffName: "Counter Staff (Demo)",
        note: "SAMPLE – Morning delivery",
        createdAt: yesterday
      },
      {
        id: "led_demo_2",
        entryId: "led_demo_2",
        vendorId: RESTAURANT_ID,
        itemId: "inv_potato",
        itemName: "SAMPLE – Potatoes",
        type: INVENTORY_LEDGER_TYPES.CONSUMED,
        qty: 250,
        unit: "g",
        baseUnit: "g",
        deltaBase: -250,
        balanceAfterBase: 750,
        staffUid: "demo_staff",
        staffName: "Counter Staff (Demo)",
        note: "SAMPLE – Samosa prep batch",
        createdAt: earlier
      },
      {
        id: "led_demo_3",
        entryId: "led_demo_3",
        vendorId: RESTAURANT_ID,
        itemId: "inv_milk",
        itemName: "SAMPLE – Milk",
        type: INVENTORY_LEDGER_TYPES.RECEIVED,
        qty: 2.5,
        unit: "L",
        baseUnit: "ml",
        deltaBase: 2500,
        balanceAfterBase: 2500,
        staffUid: "demo_staff",
        staffName: "Counter Staff (Demo)",
        note: "SAMPLE – Initial stock",
        createdAt: yesterday
      },
      {
        id: "led_demo_4",
        entryId: "led_demo_4",
        vendorId: RESTAURANT_ID,
        itemId: "inv_milk",
        itemName: "SAMPLE – Milk",
        type: INVENTORY_LEDGER_TYPES.CONSUMED,
        qty: 500,
        unit: "ml",
        baseUnit: "ml",
        deltaBase: -500,
        balanceAfterBase: 2000,
        staffUid: "demo_staff",
        staffName: "Counter Staff (Demo)",
        note: "SAMPLE – Chai batch",
        createdAt: earlier
      }
    ],
    reviews: [
      {
        id: "rev_demo_1",
        userId: "demo_student",
        userName: "Aarav (Demo Student)",
        vendorId: RESTAURANT_ID,
        orderId: "ORD-DEMO-1001",
        rating: 4.7,
        metrics: { food: 5, speed: 5, value: 4 },
        comment: "SAMPLE – Hot puff and super fast token pickup!",
        verified: true,
        createdAt: yesterday
      }
    ],
    notifications: [
      {
        id: "notif_demo_1",
        userId: "demo_student",
        type: "success",
        icon: "🛍️",
        message: "Demo order ORD-DEMO-1002 is READY! Show token #739204 at the counter.",
        read: false,
        relatedOrderId: "ORD-DEMO-1002",
        createdAt: earlier
      }
    ],
    auditLogs: [
      {
        id: "aud_demo_1",
        actorUid: "demo_owner",
        actorRole: ROLES.OWNER,
        actorName: "Kuksi Owner (Demo)",
        vendorId: RESTAURANT_ID,
        action: "demo.initialized",
        entity: "vendors",
        entityId: RESTAURANT_ID,
        before: null,
        after: { note: "Sample demo state loaded" },
        timestamp: { _iso: now, toDate: () => new Date(now) }
      }
    ],
    reports: [],
    dailyCounters: {
      [new Date().toISOString().slice(0, 10)]: 1
    }
  };
}

// ─── Store & Cross-Tab BroadcastChannel ────────────────────────
const DemoBackend = {
  _listeners: new Set(),
  _channel: null,

  init() {
    if (!localStorage.getItem(DEMO_STORE_KEY)) {
      this._writeRaw(_createDefaultDemoState(), false);
    }
    if (typeof BroadcastChannel !== "undefined" && !this._channel) {
      this._channel = new BroadcastChannel(DEMO_CHANNEL_NAME);
      this._channel.onmessage = () => this._notify();
    }
    window.addEventListener("storage", (e) => {
      if (e.key === DEMO_STORE_KEY) this._notify();
    });
  },

  _read() {
    try {
      const raw = localStorage.getItem(DEMO_STORE_KEY);
      if (!raw) {
        const fresh = _createDefaultDemoState();
        this._writeRaw(fresh, false);
        return fresh;
      }
      const parsed = JSON.parse(raw);
      // Restore Timestamp-like helper for auditLogs / inventoryLedger
      (parsed.auditLogs || []).forEach((l) => {
        const iso = l.timestamp?._iso || l.createdAt || new Date().toISOString();
        l.timestamp = { _iso: iso, toDate: () => new Date(iso) };
      });
      return parsed;
    } catch (_) {
      const fresh = _createDefaultDemoState();
      this._writeRaw(fresh, false);
      return fresh;
    }
  },

  _writeRaw(state, broadcast = true) {
    localStorage.setItem(DEMO_STORE_KEY, JSON.stringify(state));
    this._notify();
    if (broadcast && this._channel) {
      try { this._channel.postMessage({ ts: Date.now() }); } catch (_) {}
    }
  },

  _mutate(fn) {
    const state = this._read();
    const res = fn(state);
    this._writeRaw(state, true);
    return res;
  },

  subscribe(cb) {
    this._listeners.add(cb);
    try { cb(this._read()); } catch (e) { console.warn(e); }
    return () => this._listeners.delete(cb);
  },

  _notify() {
    const state = this._read();
    this._listeners.forEach((cb) => {
      try { cb(state); } catch (e) { console.warn(e); }
    });
  },

  reset() {
    const fresh = _createDefaultDemoState();
    sessionStorage.removeItem(CART_KEY);
    this._writeRaw(fresh, true);
    if (typeof showToast === "function") {
      showToast("Demo data reset to defaults.", "success", 2500);
    }
    setTimeout(() => window.location.reload(), 300);
  },

  _audit(state, actor, action, entity, entityId, before, after) {
    const now = _demoNow();
    state.auditLogs.unshift({
      id: _demoId("AUD"),
      actorUid: actor?.uid || "system",
      actorRole: actor?.role || "system",
      actorName: actor?.name || "System",
      vendorId: RESTAURANT_ID,
      action,
      entity,
      entityId,
      before: before || null,
      after: after || null,
      createdAt: now,
      timestamp: { _iso: now, toDate: () => new Date(now) }
    });
    if (state.auditLogs.length > 200) state.auditLogs.length = 200;
  },

  _makeUserObject(u) {
    if (!u) return null;
    return {
      uid: u.uid,
      email: u.email,
      displayName: u.name,
      phoneNumber: u.phone || "",
      getIdTokenResult: async () => ({
        claims: {
          role: u.role,
          vendorId: u.vendorId || null,
          permissions: u.permissions || null,
          disabled: Boolean(u.disabled)
        }
      }),
      delete: async () => {}
    };
  },

  getCurrentUserData() {
    const uid = localStorage.getItem(DEMO_AUTH_KEY);
    if (!uid) return null;
    const state = this._read();
    return state.users[uid] || null;
  },

  async quickLogin(role) {
    const map = {
      student: { uid: "demo_student", href: "student.html" },
      faculty: { uid: "demo_faculty", href: "faculty.html" },
      staff: { uid: "demo_staff", href: "admin.html" },
      owner: { uid: "demo_owner", href: "owner.html" }
    };
    const target = map[role];
    if (!target) return;
    const state = this._read();
    const u = state.users[target.uid];
    if (!u || u.disabled) {
      showToast("Demo account disabled. Click Reset Demo to restore.", "error");
      return;
    }
    localStorage.setItem(DEMO_AUTH_KEY, u.uid);
    saveSession({
      userId: u.uid,
      email: u.email,
      role: u.role,
      vendorId: u.vendorId || null,
      permissions: u.permissions || null,
      name: u.name
    }, true);
    window.location.href = target.href;
  },

  getPublicMenuPreview() {
    const state = this._read();
    const v = state.vendors.kuksi;
    const nowDate = new Date();
    const items = Object.values(state.menuItems)
      .filter((i) => i.vendorId === RESTAURANT_ID && i.archived !== true && i.available === true)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      .filter((i) => isMenuItemWithinSchedule(i, nowDate))
      .slice(0, 12);
    return {
      restaurant: {
        name: v?.name || RESTAURANT_NAME,
        isOpen: Boolean(v?.isOpen),
        categories: normalizeCategories(v?.categories)
      },
      items
    };
  },

  _err(code, message, details = null) {
    const err = new Error(message);
    err.code = code;
    err.details = details;
    return err;
  },

  // ─── Simulated Cloud Functions ──────────────────────────────
  async call(name, data = {}) {
    await new Promise((r) => setTimeout(r, 80));
    const current = this.getCurrentUserData();

    const requireUser = () => {
      if (!current || current.disabled) throw this._err("unauthenticated", "Please sign in.");
      return current;
    };
    const requireOwner = () => {
      const u = requireUser();
      if (u.role !== ROLES.OWNER) throw this._err("permission-denied", "Owner access required.");
      return u;
    };
    const requireStaffPerm = (perm) => {
      const u = requireUser();
      if (u.role === ROLES.OWNER) return u;
      if (u.role === ROLES.STAFF && u.vendorId === RESTAURANT_ID && u.permissions?.[perm]) return u;
      throw this._err("permission-denied", `Missing '${perm}' permission.`);
    };

    switch (name) {
      case "completeRegistration": {
        const u = requireUser();
        return { profile: _demoDeepClone(u) };
      }

      case "createStaffAccount": {
        const actor = requireOwner();
        const email = String(data.email || "").trim().toLowerCase();
        const name = String(data.name || "").trim();
        const password = String(data.password || "");
        if (!email || !name || password.length < 8) {
          throw this._err("invalid-argument", "Name, email, and 8+ char password are required.");
        }
        return this._mutate((state) => {
          if (Object.values(state.users).some((x) => x.email === email)) {
            throw this._err("already-exists", "Email already exists.");
          }
          const uid = _demoId("STAFF");
          state.users[uid] = {
            uid,
            email,
            name,
            phone: "",
            role: ROLES.STAFF,
            vendorId: RESTAURANT_ID,
            permissions: {
              orders: Boolean(data.permissions?.orders),
              menu: Boolean(data.permissions?.menu),
              inventory: Boolean(data.permissions?.inventory)
            },
            coins: 0,
            disabled: false,
            createdAt: _demoNow(),
            _demoPassword: password
          };
          this._audit(state, actor, "staff.created", "users", uid, null, { email, vendorId: RESTAURANT_ID });
          return { uid, role: ROLES.STAFF, vendorId: RESTAURANT_ID };
        });
      }

      case "updateStaffPermissions": {
        const actor = requireOwner();
        return this._mutate((state) => {
          const target = state.users[data.uid];
          if (!target) throw this._err("not-found", "Staff account not found.");
          const before = { permissions: target.permissions, vendorId: target.vendorId };
          target.vendorId = RESTAURANT_ID;
          target.permissions = {
            orders: Boolean(data.permissions?.orders),
            menu: Boolean(data.permissions?.menu),
            inventory: Boolean(data.permissions?.inventory)
          };
          this._audit(state, actor, "staff.permissions_updated", "users", target.uid, before, { permissions: target.permissions, vendorId: RESTAURANT_ID });
          return { ok: true };
        });
      }

      case "setUserDisabled": {
        const actor = requireOwner();
        return this._mutate((state) => {
          const target = state.users[data.uid];
          if (!target) throw this._err("not-found", "User not found.");
          target.disabled = Boolean(data.disabled);
          this._audit(state, actor, "user.disabled_toggled", "users", target.uid, null, { disabled: target.disabled });
          return { uid: target.uid, disabled: target.disabled };
        });
      }

      case "staffToggleVendorOpen": {
        const actor = requireStaffPerm("orders");
        const isOpen = Boolean(data.isOpen);
        return this._mutate((state) => {
          const v = state.vendors.kuksi;
          const before = { isOpen: v.isOpen };
          v.isOpen = isOpen;
          v.lastUpdated = _demoNow();
          this._audit(state, actor, "restaurant.status_toggled", "vendors", RESTAURANT_ID, before, { isOpen });
          return { vendorId: RESTAURANT_ID, isOpen };
        });
      }

      case "staffToggleMenuAvailability": {
        const actor = requireStaffPerm("menu");
        return this._mutate((state) => {
          const item = state.menuItems[data.itemId];
          if (!item) throw this._err("not-found", "Menu item not found.");
          if (item.archived) throw this._err("failed-precondition", "Restore archived item first.");
          const prev = item.available;
          item.available = Boolean(data.available);
          item.updatedAt = _demoNow();
          this._audit(state, actor, "menu.availability_toggled", "menuItems", item.id, { available: prev }, { available: item.available });
          return { itemId: item.id, available: item.available, updatedAt: item.updatedAt };
        });
      }

      case "staffUpsertMenuItem": {
        const actor = requireStaffPerm("menu");
        const name = String(data.name || "").trim();
        const category = String(data.category || "").trim();
        if (!name || name.length > MENU_LIMITS.MAX_NAME_LEN) {
          throw this._err("invalid-argument", `Item name must be 1–${MENU_LIMITS.MAX_NAME_LEN} chars.`);
        }
        const priceNum = data.price !== undefined && data.price !== null && data.price !== "" ? Number(data.price) : null;
        if (priceNum !== null && (!Number.isFinite(priceNum) || priceNum <= 0 || priceNum > MENU_LIMITS.MAX_PRICE_INR)) {
          throw this._err("invalid-argument", "Enter a valid positive price.");
        }
        const prepTime = Number(data.prepTime ?? 10);
        if (!Number.isInteger(prepTime) || prepTime < 1 || prepTime > MENU_LIMITS.MAX_PREP_MIN) {
          throw this._err("invalid-argument", "prepTime must be a positive integer.");
        }

        return this._mutate((state) => {
          const cats = normalizeCategories(state.vendors.kuksi.categories);
          const matchedCat = cats.find((c) => c.name.toLowerCase() === category.toLowerCase() || c.id === category);
          if (!matchedCat) throw this._err("invalid-argument", `Category '${category}' does not exist.`);
          const now = _demoNow();

          if (data.itemId) {
            const item = state.menuItems[data.itemId];
            if (!item) throw this._err("not-found", "Menu item not found.");
            if (item.archived) throw this._err("failed-precondition", "Archived items cannot be edited.");
            if (data.expectedUpdatedAt && item.updatedAt !== data.expectedUpdatedAt) {
              throw this._err("failed-precondition", "This item was changed by someone else, reload.");
            }
            const priceChanged = priceNum !== null && Math.round(priceNum * 100) !== Math.round(Number(item.price) * 100);
            if (priceChanged && actor.role !== ROLES.OWNER) {
              throw this._err("permission-denied", "Price edits are owner-only.");
            }
            const dup = Object.values(state.menuItems).find(
              (m) => m.id !== item.id && !m.archived && m.category === matchedCat.name && m.name.toLowerCase() === name.toLowerCase()
            );
            if (dup) throw this._err("already-exists", `Item '${name}' already exists in '${matchedCat.name}'.`);

            const before = { name: item.name, price: item.price, category: item.category, available: item.available };
            item.name = name;
            item.category = matchedCat.name;
            if (priceChanged) item.price = Math.round(priceNum * 100) / 100;
            item.emoji = String(data.emoji || item.emoji || "🍽️").trim().slice(0, MENU_LIMITS.MAX_EMOJI_LEN);
            item.prepTime = prepTime;
            if (typeof data.available === "boolean") item.available = data.available;
            if (Object.prototype.hasOwnProperty.call(data, "description")) item.description = String(data.description || "").trim().slice(0, MENU_LIMITS.MAX_DESC_LEN);
            if (Object.prototype.hasOwnProperty.call(data, "isSpecial")) item.isSpecial = Boolean(data.isSpecial);
            if (Object.prototype.hasOwnProperty.call(data, "photoUrl")) item.photoUrl = data.photoUrl || null;
            if (Object.prototype.hasOwnProperty.call(data, "photoPath")) item.photoPath = data.photoPath || null;
            if (Object.prototype.hasOwnProperty.call(data, "schedule")) item.schedule = data.schedule || { enabled: false, startTime: "", endTime: "" };
            item.updatedAt = now;
            this._audit(state, actor, priceChanged ? "menu.price_updated" : "menu.item_updated", "menuItems", item.id, before, { name: item.name, price: item.price, category: item.category, available: item.available });
            return { itemId: item.id, ..._demoDeepClone(item) };
          }

          if (priceNum === null) throw this._err("invalid-argument", "Price is required.");
          const dup = Object.values(state.menuItems).find(
            (m) => !m.archived && m.category === matchedCat.name && m.name.toLowerCase() === name.toLowerCase()
          );
          if (dup) throw this._err("already-exists", `Item '${name}' already exists in '${matchedCat.name}'.`);
          const newId = _demoId("item");
          const maxSort = Object.values(state.menuItems).reduce((mx, m) => Math.max(mx, Number(m.sortOrder ?? 0)), -1);
          const item = {
            id: newId,
            vendorId: RESTAURANT_ID,
            name,
            category: matchedCat.name,
            price: Math.round(priceNum * 100) / 100,
            emoji: String(data.emoji || "🍽️").trim().slice(0, MENU_LIMITS.MAX_EMOJI_LEN),
            prepTime,
            available: typeof data.available === "boolean" ? data.available : true,
            archived: false,
            sortOrder: maxSort + 1,
            description: String(data.description || "").trim().slice(0, MENU_LIMITS.MAX_DESC_LEN),
            photoUrl: data.photoUrl || null,
            photoPath: data.photoPath || null,
            isSpecial: Boolean(data.isSpecial),
            schedule: data.schedule || { enabled: false, startTime: "", endTime: "" },
            orderCount: 0,
            avgRating: 0,
            createdAt: now,
            updatedAt: now
          };
          state.menuItems[newId] = item;
          this._audit(state, actor, "menu.item_created", "menuItems", newId, null, { name: item.name, price: item.price, category: item.category });
          return { itemId: newId, ..._demoDeepClone(item) };
        });
      }

      case "archiveMenuItem": {
        const actor = requireOwner();
        return this._mutate((state) => {
          const item = state.menuItems[data.itemId];
          if (!item) throw this._err("not-found", "Menu item not found.");
          if (data.expectedUpdatedAt && item.updatedAt !== data.expectedUpdatedAt) {
            throw this._err("failed-precondition", "This item was changed by someone else, reload.");
          }
          const now = _demoNow();
          item.archived = true;
          item.available = false;
          item.archivedAt = now;
          item.archivedBy = actor.uid;
          item.updatedAt = now;
          this._audit(state, actor, "menu.item_archived", "menuItems", item.id, { archived: false }, { archived: true });
          return { itemId: item.id, archived: true, updatedAt: now };
        });
      }

      case "restoreMenuItem": {
        const actor = requireOwner();
        return this._mutate((state) => {
          const item = state.menuItems[data.itemId];
          if (!item) throw this._err("not-found", "Menu item not found.");
          const cats = normalizeCategories(state.vendors.kuksi.categories);
          if (!cats.some((c) => c.name === item.category)) {
            throw this._err("failed-precondition", `Category '${item.category}' no longer exists.`);
          }
          const now = _demoNow();
          item.archived = false;
          item.restoredAt = now;
          item.restoredBy = actor.uid;
          item.updatedAt = now;
          this._audit(state, actor, "menu.item_restored", "menuItems", item.id, { archived: true }, { archived: false });
          return { itemId: item.id, archived: false, updatedAt: now };
        });
      }

      case "reorderMenuItems": {
        const actor = requireOwner();
        const ids = Array.isArray(data.orderedIds) ? data.orderedIds : [];
        return this._mutate((state) => {
          const now = _demoNow();
          ids.forEach((id, idx) => {
            if (state.menuItems[id]) {
              state.menuItems[id].sortOrder = idx;
              state.menuItems[id].updatedAt = now;
            }
          });
          this._audit(state, actor, "menu.reordered", "menuItems", RESTAURANT_ID, null, { count: ids.length });
          return { updated: ids.length };
        });
      }

      case "manageMenuCategory": {
        const actor = requireOwner();
        return this._mutate((state) => {
          const cats = normalizeCategories(state.vendors.kuksi.categories);
          const now = _demoNow();
          if (data.action === "add") {
            const name = String(data.name || "").trim();
            if (!name) throw this._err("invalid-argument", "Category name is required.");
            if (cats.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
              throw this._err("already-exists", `Category '${name}' already exists.`);
            }
            const next = [...cats, { id: _demoId("cat"), name }];
            state.vendors.kuksi.categories = next;
            this._audit(state, actor, "menu.category_added", "vendors", RESTAURANT_ID, { categories: cats }, { categories: next });
            return { categories: next };
          }
          if (data.action === "rename") {
            const idx = cats.findIndex((c) => c.id === data.categoryId);
            if (idx === -1) throw this._err("not-found", "Category not found.");
            const name = String(data.name || "").trim();
            if (!name) throw this._err("invalid-argument", "New category name required.");
            if (cats.some((c) => c.id !== data.categoryId && c.name.toLowerCase() === name.toLowerCase())) {
              throw this._err("already-exists", `Category '${name}' already exists.`);
            }
            const oldName = cats[idx].name;
            const next = cats.map((c) => (c.id === data.categoryId ? { ...c, name } : c));
            state.vendors.kuksi.categories = next;
            let updatedItems = 0;
            Object.values(state.menuItems).forEach((m) => {
              if (m.category === oldName) { m.category = name; m.updatedAt = now; updatedItems++; }
            });
            this._audit(state, actor, "menu.category_renamed", "vendors", RESTAURANT_ID, { name: oldName }, { name, updatedItems });
            return { categories: next, updatedItems };
          }
          if (data.action === "reorder") {
            const byId = new Map(cats.map((c) => [c.id, c]));
            const next = (data.orderedCategoryIds || []).map((id) => byId.get(id)).filter(Boolean);
            state.vendors.kuksi.categories = next;
            this._audit(state, actor, "menu.category_reordered", "vendors", RESTAURANT_ID, { categories: cats }, { categories: next });
            return { categories: next };
          }
          if (data.action === "remove") {
            const target = cats.find((c) => c.id === data.categoryId);
            if (!target) throw this._err("not-found", "Category not found.");
            const hasActive = Object.values(state.menuItems).some((m) => !m.archived && m.category === target.name);
            if (hasActive) throw this._err("failed-precondition", "Cannot remove category with active items.");
            const next = cats.filter((c) => c.id !== data.categoryId);
            state.vendors.kuksi.categories = next;
            this._audit(state, actor, "menu.category_removed", "vendors", RESTAURANT_ID, { category: target }, { categories: next });
            return { categories: next };
          }
          throw this._err("invalid-argument", "Invalid category action.");
        });
      }

      case "createPaymentOrder": {
        const actor = requireUser();
        return this._mutate((state) => {
          const rest = state.vendors.kuksi;
          if (!rest?.isOpen) throw this._err("failed-precondition", `${RESTAURANT_NAME} is currently closed.`);
          const rawItems = Array.isArray(data.items) ? data.items : [];
          if (!rawItems.length) throw this._err("invalid-argument", "Cart is empty.");

          const verifiedItems = [];
          const changedItems = [];
          let totalPaise = 0;
          const nowDate = new Date();

          for (const entry of rawItems) {
            const item = state.menuItems[entry.id];
            if (!item || item.archived) {
              changedItems.push({ id: entry.id, name: entry.id, reason: "archived", available: false, archived: true, currentPricePaise: null });
              continue;
            }
            const pricePaise = Math.round(Number(item.price) * 100);
            if (!item.available) {
              changedItems.push({ id: item.id, name: item.name, reason: "unavailable", available: false, archived: false, currentPricePaise: pricePaise });
              continue;
            }
            if (!isMenuItemWithinSchedule(item, nowDate)) {
              changedItems.push({ id: item.id, name: item.name, reason: "outside_schedule", available: false, archived: false, schedule: item.schedule, currentPricePaise: pricePaise });
              continue;
            }
            if (Number.isInteger(entry.expectedPricePaise) && entry.expectedPricePaise !== pricePaise) {
              changedItems.push({ id: item.id, name: item.name, reason: "price_changed", available: true, archived: false, expectedPricePaise: entry.expectedPricePaise, currentPricePaise: pricePaise });
            }
            const qty = Math.min(50, Math.max(1, Number(entry.qty) || 1));
            totalPaise += pricePaise * qty;
            verifiedItems.push({ id: item.id, name: item.name, price: item.price, pricePaise, qty, emoji: item.emoji || "🍽️" });
          }

          if (changedItems.length > 0 || (Number.isInteger(data.expectedTotalPaise) && data.expectedTotalPaise !== totalPaise)) {
            throw this._err("failed-precondition", "Menu items or prices have changed. Please review your cart.", {
              code: "MENU_CHANGED",
              changedItems,
              serverTotalPaise: totalPaise,
              serverTotal: totalPaise / 100
            });
          }

          const orderId = _demoId("ORD-DEMO");
          const paymentId = _demoId("PAY-DEMO");
          const razorpayOrderId = _demoId("order_demo");
          const now = _demoNow();

          state.orders[orderId] = {
            id: orderId,
            orderId,
            paymentId,
            razorpayOrderId,
            userId: actor.uid,
            userName: actor.name,
            userEmail: actor.email,
            vendorId: RESTAURANT_ID,
            vendorName: RESTAURANT_NAME,
            items: verifiedItems,
            amountPaise: totalPaise,
            totalAmount: totalPaise / 100,
            currency: "INR",
            status: ORDER_STATUS.AWAITING_PAYMENT,
            paymentStatus: "unpaid",
            timeSlot: data.timeSlot || "ASAP (Next Slot)",
            statusHistory: [{ status: ORDER_STATUS.AWAITING_PAYMENT, time: now, by: actor.uid }],
            createdAt: now,
            updatedAt: now
          };

          state.payments[paymentId] = {
            id: paymentId,
            paymentId,
            orderId,
            userId: actor.uid,
            vendorId: RESTAURANT_ID,
            amount: totalPaise / 100,
            amountPaise: totalPaise,
            refundedAmount: 0,
            currency: "INR",
            status: "created",
            razorpayOrderId,
            refunds: [],
            createdAt: now,
            updatedAt: now
          };

          return {
            emulatorMode: true,
            orderId,
            paymentId,
            razorpayOrderId,
            amountPaise: totalPaise,
            amount: totalPaise / 100,
            currency: "INR"
          };
        });
      }

      case "emulatorCompleteTestPayment": {
        const actor = requireUser();
        return this._mutate((state) => {
          const order = state.orders[data.orderId];
          if (!order) throw this._err("not-found", "Order not found.");
          if (order.status !== ORDER_STATUS.AWAITING_PAYMENT && order.tokenId) {
            return { status: order.status, tokenId: order.tokenId, tokenCode: order.pickupToken };
          }
          const pay = state.payments[order.paymentId];
          const now = _demoNow();
          const code = String(Math.floor(100000 + Math.random() * 900000));
          const tokenId = _demoId("TOK-DEMO");
          const txRef = _demoId("pay_demo");
          const qrPayload = JSON.stringify({ v: 1, orderId: order.orderId, tokenId, code, vendorId: RESTAURANT_ID });

          pay.status = "captured";
          pay.razorpayPaymentId = txRef;
          pay.transactionRef = txRef;
          pay.updatedAt = now;

          const activeCount = Object.values(state.orders).filter((o) =>
            [ORDER_STATUS.PENDING, ORDER_STATUS.ACCEPTED, ORDER_STATUS.PREPARING].includes(o.status)
          ).length;

          order.status = ORDER_STATUS.PENDING;
          order.paymentStatus = "paid";
          order.razorpayPaymentId = txRef;
          order.transactionRef = txRef;
          order.tokenId = tokenId;
          order.pickupToken = code;
          order.qrPayload = qrPayload;
          order.queueNumber = activeCount + 1;
          order.coinsEarned = Math.floor(order.totalAmount / COIN_RATE);
          order.autoCancelAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
          order.statusHistory.push({ status: ORDER_STATUS.PENDING, time: now, by: "demo_gateway" });
          order.updatedAt = now;

          state.tokens[tokenId] = {
            id: tokenId,
            tokenId,
            orderId: order.orderId,
            paymentId: order.paymentId,
            transactionRef: txRef,
            userId: order.userId,
            vendorId: RESTAURANT_ID,
            code,
            qrPayload,
            status: TOKEN_STATUS.ACTIVE,
            paperTokenNumber: null,
            createdAt: now
          };

          if (order.coinsEarned > 0 && state.users[order.userId]) {
            state.users[order.userId].coins = Number(state.users[order.userId].coins || 0) + order.coinsEarned;
          }

          state.notifications.unshift({
            id: _demoId("NOTIF"),
            userId: order.userId,
            type: "success",
            icon: "🎫",
            message: `Demo payment confirmed for ${order.orderId}! Token #${code} issued.`,
            read: false,
            relatedOrderId: order.orderId,
            createdAt: now
          });

          this._audit(state, actor, "payment.confirmed", "orders", order.orderId, { status: ORDER_STATUS.AWAITING_PAYMENT }, { status: ORDER_STATUS.PENDING, tokenId });
          return { orderId: order.orderId, status: order.status, tokenId, tokenCode: code, qrPayload, transactionRef: txRef };
        });
      }

      case "markPaymentFailed": {
        return this._mutate((state) => {
          const order = state.orders[data.orderId];
          if (!order) return { ok: true };
          const now = _demoNow();
          order.status = ORDER_STATUS.PAYMENT_FAILED;
          order.updatedAt = now;
          if (state.payments[order.paymentId]) {
            state.payments[order.paymentId].status = "failed";
            state.payments[order.paymentId].updatedAt = now;
          }
          return { ok: true };
        });
      }

      case "cancelOrder":
      case "issueRefund": {
        const actor = requireUser();
        const isManualRefund = name === "issueRefund";
        if (isManualRefund && actor.role !== ROLES.OWNER) {
          throw this._err("permission-denied", "Only owner can issue manual refunds.");
        }
        return this._mutate((state) => {
          const order = state.orders[data.orderId];
          if (!order) throw this._err("not-found", "Order not found.");
          const policyPct = isManualRefund
            ? Number(data.overridePct ?? 100)
            : Number(state.config.refundPolicy.rules[order.status] ?? 0);
          const refundPaise = Math.round((Number(order.amountPaise || toPaise(order.totalAmount)) * policyPct) / 100);
          const refundAmount = refundPaise / 100;
          const now = _demoNow();
          const refundRef = refundAmount > 0 ? _demoId("rfnd_demo") : null;

          order.status = isManualRefund ? ORDER_STATUS.REFUNDED : ORDER_STATUS.CANCELLED;
          order.refundAmount = refundAmount;
          order.refundPct = policyPct;
          order.refundRef = refundRef;
          order.updatedAt = now;
          order.statusHistory.push({ status: order.status, time: now, by: actor.uid });

          const pay = state.payments[order.paymentId];
          if (pay && refundAmount > 0) {
            pay.refundedAmount = Number(pay.refundedAmount || 0) + refundAmount;
            pay.status = pay.refundedAmount >= pay.amount ? "refunded" : "partially_refunded";
            pay.refunds = pay.refunds || [];
            pay.refunds.push({ amount: refundAmount, refundRef, reason: data.reason || "Cancelled", createdAt: now });
            pay.updatedAt = now;
          }

          if (order.tokenId && state.tokens[order.tokenId]) {
            state.tokens[order.tokenId].status = TOKEN_STATUS.INVALIDATED;
            state.tokens[order.tokenId].invalidatedAt = now;
            state.tokens[order.tokenId].invalidatedReason = data.reason || "Order cancelled/refunded";
          }

          this._audit(state, actor, isManualRefund ? "payment.refunded" : "order.cancelled", "orders", order.orderId, null, { status: order.status, refundAmount, policyPct });
          return { orderId: order.orderId, status: order.status, refundAmount, refundPct: policyPct, refundRef };
        });
      }

      case "staffUpdateOrderStatus": {
        const actor = requireStaffPerm("orders");
        return this._mutate((state) => {
          const order = state.orders[data.orderId];
          if (!order) throw this._err("not-found", "Order not found.");
          const now = _demoNow();
          const prev = order.status;
          order.status = data.newStatus;
          order.updatedAt = now;
          order.statusHistory.push({ status: data.newStatus, time: now, by: actor.uid });

          if (data.newStatus === ORDER_STATUS.CANCELLED && order.paymentStatus === "paid") {
            const refundAmt = order.totalAmount;
            order.refundAmount = refundAmt;
            order.refundPct = 100;
            order.refundRef = _demoId("rfnd_demo");
            const pay = state.payments[order.paymentId];
            if (pay) {
              pay.refundedAmount = pay.amount;
              pay.status = "refunded";
              pay.refunds = [...(pay.refunds || []), { amount: refundAmt, refundRef: order.refundRef, reason: data.reason || "Rejected by staff", createdAt: now }];
            }
            if (order.tokenId && state.tokens[order.tokenId]) {
              state.tokens[order.tokenId].status = TOKEN_STATUS.INVALIDATED;
              state.tokens[order.tokenId].invalidatedReason = "Rejected by staff";
            }
          }

          state.notifications.unshift({
            id: _demoId("NOTIF"),
            userId: order.userId,
            type: "info",
            icon: "📦",
            message: `Order ${order.orderId} is now ${data.newStatus.toUpperCase()}.`,
            read: false,
            relatedOrderId: order.orderId,
            createdAt: now
          });
          this._audit(state, actor, "order.status_updated", "orders", order.orderId, { status: prev }, { status: data.newStatus });
          return { orderId: order.orderId, status: order.status };
        });
      }

      case "verifyCollectionToken": {
        const actor = requireStaffPerm("orders");
        return this._mutate((state) => {
          let code = String(data.code || "").trim();
          if (!code && data.scannedPayload) {
            try {
              const parsed = JSON.parse(data.scannedPayload);
              code = String(parsed.code || "").trim();
            } catch (_) {
              throw this._err("invalid-argument", "Invalid QR payload.");
            }
          }
          const tok = Object.values(state.tokens).find((t) => t.code === code);
          if (!tok) throw this._err("not-found", "Token code not found.");
          if (tok.status !== TOKEN_STATUS.ACTIVE) throw this._err("failed-precondition", `Token is already '${tok.status}'.`);
          const order = state.orders[tok.orderId];
          if (!order || order.status !== ORDER_STATUS.READY) {
            throw this._err("failed-precondition", `Order must be 'ready' before verification (currently '${order?.status}').`);
          }
          const dayKey = new Date().toISOString().slice(0, 10);
          const nextNum = Number(state.dailyCounters[dayKey] || 0) + 1;
          state.dailyCounters[dayKey] = nextNum;
          const now = _demoNow();

          tok.status = TOKEN_STATUS.VERIFIED;
          tok.paperTokenNumber = nextNum;
          tok.verifiedAt = now;
          tok.verifiedBy = actor.uid;
          tok.verifiedByName = actor.name;

          order.status = ORDER_STATUS.VERIFIED;
          order.paperTokenNumber = nextNum;
          order.updatedAt = now;
          order.statusHistory.push({ status: ORDER_STATUS.VERIFIED, time: now, by: actor.uid });

          this._audit(state, actor, "token.verified", "tokens", tok.tokenId, { status: TOKEN_STATUS.ACTIVE }, { status: TOKEN_STATUS.VERIFIED, paperTokenNumber: nextNum });
          return {
            orderId: order.orderId,
            tokenId: tok.tokenId,
            paperTokenNumber: nextNum,
            vendorName: RESTAURANT_NAME,
            userName: order.userName,
            items: order.items,
            totalAmount: order.totalAmount
          };
        });
      }

      case "completeOrder": {
        const actor = requireStaffPerm("orders");
        return this._mutate((state) => {
          const order = state.orders[data.orderId];
          if (!order) throw this._err("not-found", "Order not found.");
          const now = _demoNow();
          order.status = ORDER_STATUS.COMPLETED;
          order.updatedAt = now;
          order.statusHistory.push({ status: ORDER_STATUS.COMPLETED, time: now, by: actor.uid });
          if (order.tokenId && state.tokens[order.tokenId]) {
            state.tokens[order.tokenId].status = TOKEN_STATUS.USED;
            state.tokens[order.tokenId].usedAt = now;
          }
          this._audit(state, actor, "order.completed", "orders", order.orderId, { status: ORDER_STATUS.VERIFIED }, { status: ORDER_STATUS.COMPLETED });
          return { orderId: order.orderId, status: ORDER_STATUS.COMPLETED };
        });
      }

      case "recordStockReceived": {
        const actor = requireStaffPerm("inventory");
        const spec = INVENTORY_UNITS[data.unit];
        if (!spec) throw this._err("invalid-argument", "Invalid unit.");
        const deltaBase = Math.round(Number(data.qty) * spec.factor);
        if (deltaBase <= 0) throw this._err("invalid-argument", "Quantity must be positive.");
        return this._mutate((state) => {
          const now = _demoNow();
          let item = data.itemId ? state.inventoryItems[data.itemId] : null;
          if (!item) {
            const id = _demoId("inv");
            item = {
              id, itemId: id, vendorId: RESTAURANT_ID, name: String(data.name || "").trim(),
              baseUnit: spec.baseUnit, currentQty: 0, totalReceivedBase: 0, totalConsumedBase: 0,
              netCorrectionBase: 0, status: INVENTORY_STATUS.ACTIVE,
              lowStockThreshold: data.lowStockThreshold ?? null,
              lastUpdatedBy: actor.uid, lastUpdatedByName: actor.name, updatedAt: now
            };
            state.inventoryItems[id] = item;
          }
          item.currentQty += deltaBase;
          item.totalReceivedBase += deltaBase;
          item.status = INVENTORY_STATUS.ACTIVE;
          item.lastUpdatedBy = actor.uid;
          item.lastUpdatedByName = actor.name;
          item.updatedAt = now;
          const entryId = _demoId("led");
          state.inventoryLedger.unshift({
            id: entryId, entryId, vendorId: RESTAURANT_ID, itemId: item.itemId, itemName: item.name,
            type: INVENTORY_LEDGER_TYPES.RECEIVED, qty: Number(data.qty), unit: data.unit, baseUnit: item.baseUnit,
            deltaBase, balanceAfterBase: item.currentQty, staffUid: actor.uid, staffName: actor.name,
            note: data.note || "", createdAt: now
          });
          return _demoDeepClone(item);
        });
      }

      case "recordStockConsumed": {
        const actor = requireStaffPerm("inventory");
        const spec = INVENTORY_UNITS[data.unit];
        const qtyBase = Math.round(Number(data.qty) * spec.factor);
        return this._mutate((state) => {
          const item = state.inventoryItems[data.itemId];
          if (!item) throw this._err("not-found", "Inventory item not found.");
          if (qtyBase <= 0 || qtyBase > item.currentQty) throw this._err("failed-precondition", "Insufficient stock remaining.");
          const now = _demoNow();
          item.currentQty -= qtyBase;
          item.totalConsumedBase += qtyBase;
          item.lastUpdatedBy = actor.uid;
          item.lastUpdatedByName = actor.name;
          item.updatedAt = now;
          const entryId = _demoId("led");
          state.inventoryLedger.unshift({
            id: entryId, entryId, vendorId: RESTAURANT_ID, itemId: item.itemId, itemName: item.name,
            type: INVENTORY_LEDGER_TYPES.CONSUMED, qty: Number(data.qty), unit: data.unit, baseUnit: item.baseUnit,
            deltaBase: -qtyBase, balanceAfterBase: item.currentQty, staffUid: actor.uid, staffName: actor.name,
            note: data.note || "", createdAt: now
          });
          return _demoDeepClone(item);
        });
      }

      case "markStockExhausted": {
        const actor = requireStaffPerm("inventory");
        return this._mutate((state) => {
          const item = state.inventoryItems[data.itemId];
          if (!item) throw this._err("not-found", "Inventory item not found.");
          if (item.currentQty !== 0) throw this._err("failed-precondition", "Remaining quantity must be zero first.");
          const now = _demoNow();
          item.status = INVENTORY_STATUS.EXHAUSTED;
          item.updatedAt = now;
          const entryId = _demoId("led");
          state.inventoryLedger.unshift({
            id: entryId, entryId, vendorId: RESTAURANT_ID, itemId: item.itemId, itemName: item.name,
            type: INVENTORY_LEDGER_TYPES.EXHAUSTED, qty: 0, unit: item.baseUnit, baseUnit: item.baseUnit,
            deltaBase: 0, balanceAfterBase: 0, staffUid: actor.uid, staffName: actor.name,
            note: "Marked exhausted", createdAt: now
          });
          return _demoDeepClone(item);
        });
      }

      case "recordStockCorrection": {
        const actor = requireStaffPerm("inventory");
        const spec = INVENTORY_UNITS[data.unit];
        const deltaBase = Math.round(Number(data.deltaQty) * spec.factor);
        return this._mutate((state) => {
          const item = state.inventoryItems[data.itemId];
          if (!item) throw this._err("not-found", "Inventory item not found.");
          if (item.currentQty + deltaBase < 0) throw this._err("failed-precondition", "Correction cannot make balance negative.");
          const now = _demoNow();
          item.currentQty += deltaBase;
          item.netCorrectionBase = Number(item.netCorrectionBase || 0) + deltaBase;
          item.status = item.currentQty > 0 ? INVENTORY_STATUS.ACTIVE : item.status;
          item.updatedAt = now;
          const entryId = _demoId("led");
          state.inventoryLedger.unshift({
            id: entryId, entryId, vendorId: RESTAURANT_ID, itemId: item.itemId, itemName: item.name,
            type: INVENTORY_LEDGER_TYPES.CORRECTION, qty: Number(data.deltaQty), unit: data.unit, baseUnit: item.baseUnit,
            deltaBase, balanceAfterBase: item.currentQty, staffUid: actor.uid, staffName: actor.name,
            correctsEntryId: data.correctsEntryId, note: data.reason || "", createdAt: now
          });
          return _demoDeepClone(item);
        });
      }

      default:
        throw this._err("unimplemented", `Demo backend does not implement '${name}'.`);
    }
  }
};

// ─── Global Adapters (replacing js/config.js in demo mode) ────
DemoBackend.init();

function isEmulatorEnvironment() { return true; }
function initFirebase() {}
function callFunction(name, data = {}) { return DemoBackend.call(name, data); }

const AUTH = {
  async signUp(email, password) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    return DemoBackend._mutate((state) => {
      if (Object.values(state.users).some((u) => u.email === cleanEmail)) {
        throw DemoBackend._err("auth/email-already-in-use", "An account with this email already exists.");
      }
      const role = cleanEmail.endsWith("@blr.amity.edu") ? ROLES.FACULTY : ROLES.STUDENT;
      const uid = _demoId("USR");
      const userObj = {
        uid,
        email: cleanEmail,
        name: cleanEmail.split("@")[0],
        phone: "",
        role,
        vendorId: null,
        permissions: null,
        coins: 0,
        disabled: false,
        createdAt: _demoNow(),
        _demoPassword: password
      };
      state.users[uid] = userObj;
      localStorage.setItem(DEMO_AUTH_KEY, uid);
      return { user: DemoBackend._makeUserObject(userObj) };
    });
  },

  async signIn(email, password) {
    const cleanEmail = String(email || "").trim().toLowerCase();
    const state = DemoBackend._read();
    const found = Object.values(state.users).find((u) => u.email === cleanEmail);
    if (!found || (found._demoPassword && found._demoPassword !== password)) {
      throw DemoBackend._err("auth/invalid-credential", "Invalid email or password. Use the one-click demo buttons below.");
    }
    localStorage.setItem(DEMO_AUTH_KEY, found.uid);
    return { user: DemoBackend._makeUserObject(found) };
  },

  async signOut() {
    localStorage.removeItem(DEMO_AUTH_KEY);
  },

  currentUser() {
    return DemoBackend._makeUserObject(DemoBackend.getCurrentUserData());
  },

  async waitForAuthReady() {
    return DemoBackend._makeUserObject(DemoBackend.getCurrentUserData());
  }
};

window.handleGoogleAuth = async (portalRole) => {
  showToast("Google Sign-In is disabled in demo mode. Signing into demo account...", "info", 2000);
  setTimeout(() => DemoBackend.quickLogin(portalRole === ROLES.FACULTY ? "faculty" : "student"), 400);
};

const DB = {
  async getUser(uid) {
    return _demoDeepClone(DemoBackend._read().users[uid] || null);
  },
  async updateUserProfile(uid, data) {
    return DemoBackend._mutate((state) => {
      const u = state.users[uid];
      if (!u) return;
      if (typeof data.name === "string") u.name = data.name.trim();
      if (typeof data.phone === "string") u.phone = data.phone.trim();
      if (typeof data.dob === "string") u.dob = data.dob;
      if (typeof data.gender === "string") u.gender = data.gender;
      u.updatedAt = _demoNow();
    });
  },
  async getVendors() { return [_demoDeepClone(DemoBackend._read().vendors.kuksi)]; },
  async getRestaurant() { return _demoDeepClone(DemoBackend._read().vendors.kuksi); },
  async getVendor() { return _demoDeepClone(DemoBackend._read().vendors.kuksi); },
  async getMenuItems(_vendorId = RESTAURANT_ID, includeArchived = false) {
    return Object.values(DemoBackend._read().menuItems)
      .filter((i) => includeArchived || i.archived !== true)
      .sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0))
      .map(_demoDeepClone);
  },
  async getAllMenuItems() {
    return this.getMenuItems(RESTAURANT_ID, true);
  },
  async getOrder(orderId) { return _demoDeepClone(DemoBackend._read().orders[orderId] || null); },
  async getUserOrders(userId) {
    return Object.values(DemoBackend._read().orders)
      .filter((o) => o.userId === userId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(_demoDeepClone);
  },
  async getVendorOrders() {
    return Object.values(DemoBackend._read().orders)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(_demoDeepClone);
  },
  async addReview(review) {
    return DemoBackend._mutate((state) => {
      const id = _demoId("rev");
      state.reviews.unshift({ id, ...review });
      const avg = state.reviews.reduce((s, r) => s + Number(r.rating || 0), 0) / state.reviews.length;
      state.vendors.kuksi.rating = Number(avg.toFixed(1));
      state.vendors.kuksi.reviewCount = state.reviews.length;
      return id;
    });
  },
  async getVendorReviews() { return _demoDeepClone(DemoBackend._read().reviews); },
  async getUserNotifications(userId) {
    return DemoBackend._read().notifications.filter((n) => n.userId === userId).slice(0, 30);
  },
  async markNotificationRead(notifId) {
    return DemoBackend._mutate((state) => {
      const n = state.notifications.find((x) => x.id === notifId);
      if (n) n.read = true;
    });
  },
  async markNotificationsRead(userId) {
    return DemoBackend._mutate((state) => {
      state.notifications.forEach((n) => { if (n.userId === userId) n.read = true; });
    });
  },
  async addReport(report) {
    return DemoBackend._mutate((state) => { state.reports.push(report); });
  },
  async getConfig(docId) { return _demoDeepClone(DemoBackend._read().config[docId] || null); },
  async getFeatures() { return _demoDeepClone(DemoBackend._read().config.features || FEATURES); },
  async getRefundPolicy() { return _demoDeepClone(DemoBackend._read().config.refundPolicy || DEFAULT_REFUND_POLICY); },
  async getUserTokens(userId) {
    return Object.values(DemoBackend._read().tokens)
      .filter((t) => t.userId === userId)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(_demoDeepClone);
  },
  async getInventoryItems() {
    return Object.values(DemoBackend._read().inventoryItems)
      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
      .map(_demoDeepClone);
  },
  async getInventoryLedger() {
    return _demoDeepClone(DemoBackend._read().inventoryLedger);
  },
  async getAllUsers() { return Object.values(DemoBackend._read().users).map(_demoDeepClone); },
  async getAllOrders() { return this.getVendorOrders(); },
  async getAllPayments() {
    return Object.values(DemoBackend._read().payments)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(_demoDeepClone);
  },
  async getAllTokens() {
    return Object.values(DemoBackend._read().tokens)
      .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
      .map(_demoDeepClone);
  },
  async getAuditLogs() { return DemoBackend._read().auditLogs; }
};

const STORAGE = {
  async uploadInvoice() { return ""; },
  async uploadMenuItemPhoto(itemId, file) {
    if (!file || !file.type || !file.type.startsWith("image/")) {
      throw new Error("Please select an image file.");
    }
    if (file.size > 1.5 * 1024 * 1024) {
      throw new Error("In demo mode, please use an image under 1.5 MB (browser storage limit).");
    }
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve({
        photoUrl: String(reader.result),
        photoPath: `menuItems/${itemId}/${Date.now()}_${file.name}`
      });
      reader.onerror = () => reject(new Error("Could not read image file."));
      reader.readAsDataURL(file);
    });
  }
};

// Real-time listeners (live cross-tab sync via BroadcastChannel + storage events)
function listenToOrder(orderId, cb) { return DemoBackend.subscribe((s) => { if (s.orders[orderId]) cb(_demoDeepClone(s.orders[orderId])); }); }
function listenToRestaurant(cb) { return DemoBackend.subscribe((s) => cb(_demoDeepClone(s.vendors.kuksi))); }
function listenToMenuItems(cb) {
  return DemoBackend.subscribe((s) => {
    const items = Object.values(s.menuItems).filter((i) => i.archived !== true).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    cb(_demoDeepClone(items));
  });
}
function listenToAllRestaurantMenuItems(cb) {
  return DemoBackend.subscribe((s) => {
    const items = Object.values(s.menuItems).sort((a, b) => Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
    cb(_demoDeepClone(items));
  });
}
function listenToUserOrders(userId, cb) {
  return DemoBackend.subscribe((s) => {
    const list = Object.values(s.orders).filter((o) => o.userId === userId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    cb(_demoDeepClone(list));
  });
}
function listenToUserTokens(userId, cb) {
  return DemoBackend.subscribe((s) => {
    const list = Object.values(s.tokens).filter((t) => t.userId === userId).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    cb(_demoDeepClone(list));
  });
}
function listenToVendorOrders(_v, cb) {
  return DemoBackend.subscribe((s) => {
    const list = Object.values(s.orders).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    cb(_demoDeepClone(list));
  });
}
function listenToRestaurantOrders(cb) { return listenToVendorOrders(RESTAURANT_ID, cb); }
function listenToRestaurantPayments(cb) {
  return DemoBackend.subscribe((s) => {
    const list = Object.values(s.payments).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    cb(_demoDeepClone(list));
  });
}
function listenToRestaurantTokens(cb) {
  return DemoBackend.subscribe((s) => {
    const list = Object.values(s.tokens).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    cb(_demoDeepClone(list));
  });
}
function listenToRestaurantAuditLogs(cb) { return DemoBackend.subscribe((s) => cb(s.auditLogs)); }
function listenToInventoryItems(_v, cb) {
  return DemoBackend.subscribe((s) => {
    cb(_demoDeepClone(Object.values(s.inventoryItems).sort((a, b) => String(a.name).localeCompare(String(b.name)))));
  });
}
function listenToInventoryLedger(_v, cb) { return DemoBackend.subscribe((s) => cb(_demoDeepClone(s.inventoryLedger))); }
function listenToAllOrders(cb) { return listenToRestaurantOrders(cb); }
function listenToAllPayments(cb) { return listenToRestaurantPayments(cb); }
function listenToAllTokens(cb) { return listenToRestaurantTokens(cb); }
function listenToAuditLogs(cb) { return listenToRestaurantAuditLogs(cb); }

// ─── Persistent Demo Mode Banner & Quick Role Switcher ─────────
function mountDemoBanner() {
  if (document.getElementById("demo-mode-bar")) return;
  const bar = document.createElement("div");
  bar.id = "demo-mode-bar";
  bar.style.cssText = [
    "background:#1E293B",
    "color:#F8FAFC",
    "font-size:12px",
    "padding:6px 12px",
    "display:flex",
    "align-items:center",
    "justify-content:space-between",
    "gap:8px",
    "flex-wrap:wrap",
    "position:relative",
    "z-index:1200",
    "border-bottom:2px solid #F4C430"
  ].join(";");
  bar.innerHTML = `
    <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
      <span style="background:#F4C430;color:#0B3C6D;font-weight:800;padding:1px 6px;border-radius:4px;font-size:10px;letter-spacing:.04em">DEMO</span>
      <span>Interactive simulation in this browser — sample data, no real payments.</span>
    </div>
    <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
      <button type="button" onclick="window.location.href='index.html'" style="background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;padding:2px 8px;border-radius:4px;font-size:11px;cursor:pointer">Home</button>
      <button type="button" onclick="DemoBackend.quickLogin('student')" style="background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;padding:2px 8px;border-radius:4px;font-size:11px;cursor:pointer">Student</button>
      <button type="button" onclick="DemoBackend.quickLogin('staff')" style="background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;padding:2px 8px;border-radius:4px;font-size:11px;cursor:pointer">Staff</button>
      <button type="button" onclick="DemoBackend.quickLogin('owner')" style="background:transparent;border:1px solid rgba(255,255,255,.3);color:#fff;padding:2px 8px;border-radius:4px;font-size:11px;cursor:pointer">Owner</button>
      <button type="button" onclick="DemoBackend.reset()" style="background:#EF4444;border:none;color:#fff;padding:2px 8px;border-radius:4px;font-size:11px;font-weight:600;cursor:pointer">Reset Demo</button>
    </div>
  `;
  document.body.prepend(bar);
}

document.addEventListener("DOMContentLoaded", mountDemoBanner);
