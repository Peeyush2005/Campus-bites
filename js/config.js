// ============================================================
//  Kuksi / CampusBites — js/config.js
//  Firebase initialization, Emulator wiring, DB/Auth/Functions adapters.
//  No localStorage mock fallbacks; no client-side seeding.
// ============================================================

const firebaseConfig = {
  apiKey: "AIzaSyBJa2k9gBnwpsAE7PNCYnUaa9o-MWkhLbc",
  authDomain: "campus-bites-492e5.firebaseapp.com",
  projectId: "campus-bites-492e5",
  storageBucket: "campus-bites-492e5.firebasestorage.app",
  messagingSenderId: "434027620768",
  appId: "1:434027620768:web:7496b5ff42c9fee9385cc5"
};

// Public Razorpay Key ID only (secret & webhook secret live exclusively in Firebase Secrets)
const RAZORPAY_KEY_ID = "rzp_test_SbFlBM1N5cbjEn";

// App runtime constants (APP_NAME, ROLES, ORDER_STATUS, FEATURES live in js/constants.js)
const SESSION_KEY = "cb_session";
const CART_KEY = "cb_cart";
const NOTIF_PREFIX = "cb_notifications_";
const AUTO_CANCEL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COIN_RATE = 10;
const BIRTHDAY_REWARD = 50;
const FUNCTIONS_REGION = "asia-south1";

let db = null;
let auth = null;
let storage = null;
let functions = null;
let _firebaseInitialized = false;

function isEmulatorEnvironment() {
  if (typeof window === "undefined") return false;
  const params = new URLSearchParams(window.location.search);
  if (params.get("prod") === "1") return false;
  const host = window.location.hostname;
  return host === "localhost" || host === "127.0.0.1";
}

function initFirebase() {
  if (_firebaseInitialized) return;
  if (typeof firebase === "undefined") {
    console.error(`[${APP_NAME}] Firebase SDK not loaded.`);
    return;
  }
  try {
    if (!firebase.apps.length) {
      firebase.initializeApp(firebaseConfig);
    }
    db = firebase.firestore();
    auth = firebase.auth();
    storage = typeof firebase.storage === "function" ? firebase.storage() : null;
    functions = typeof firebase.app().functions === "function"
      ? firebase.app().functions(FUNCTIONS_REGION)
      : null;

    if (isEmulatorEnvironment()) {
      auth.useEmulator("http://127.0.0.1:9099");
      db.useEmulator("127.0.0.1", 8080);
      if (functions) {
        functions.useEmulator("127.0.0.1", 5001);
      }
      if (storage && typeof storage.useEmulator === "function") {
        storage.useEmulator("127.0.0.1", 9199);
      }
      console.log(`[${APP_NAME}] Connected to Firebase Emulator Suite`);
    } else {
      console.log(`[${APP_NAME}] Firebase connected`);
    }
    _firebaseInitialized = true;
  } catch (e) {
    console.error(`[${APP_NAME}] Firebase init failed:`, e.message);
  }
}

async function callFunction(name, data = {}) {
  initFirebase();
  if (!functions) {
    throw new Error("Cloud Functions SDK is not loaded.");
  }
  try {
    const fn = functions.httpsCallable(name);
    const result = await fn(data);
    return result.data;
  } catch (err) {
    const message = err?.message || "Server request failed.";
    const wrapped = new Error(message);
    wrapped.code = err?.code || "internal";
    wrapped.details = err?.details || null;
    throw wrapped;
  }
}

// ─── Firestore Read & Allowed-Write Adapter ────────────────────
const DB = {
  async getUser(uid) {
    initFirebase();
    const snap = await db.collection("users").doc(uid).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  },

  async updateUserProfile(uid, data) {
    initFirebase();
    const allowed = {};
    if (typeof data.name === "string") allowed.name = data.name.trim();
    if (typeof data.phone === "string") allowed.phone = data.phone.trim();
    if (typeof data.dob === "string") allowed.dob = data.dob;
    if (typeof data.gender === "string") allowed.gender = data.gender;
    allowed.updatedAt = new Date().toISOString();
    return db.collection("users").doc(uid).update(allowed);
  },

  async getVendors() {
    initFirebase();
    const snap = await db.collection("vendors").get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getRestaurant() {
    return this.getVendor(RESTAURANT_ID);
  },

  async getVendor(vendorId = RESTAURANT_ID) {
    initFirebase();
    const snap = await db.collection("vendors").doc(vendorId || RESTAURANT_ID).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  },

  async getMenuItems(vendorId = RESTAURANT_ID, includeArchived = false) {
    initFirebase();
    let q = db.collection("menuItems")
      .where("vendorId", "==", vendorId || RESTAURANT_ID);
    if (!includeArchived) {
      q = q.where("archived", "==", false);
    }
    const snap = await q.get();
    const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    items.sort((a, b) => {
      const sa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 0;
      const sb = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 0;
      if (sa !== sb) return sa - sb;
      return String(a.name || "").localeCompare(String(b.name || ""));
    });
    return items;
  },

  async getAllMenuItems() {
    initFirebase();
    const snap = await db.collection("menuItems").get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getOrder(orderId) {
    initFirebase();
    const snap = await db.collection("orders").doc(orderId).get();
    return snap.exists ? { id: snap.id, ...snap.data() } : null;
  },

  async getUserOrders(userId) {
    initFirebase();
    const snap = await db.collection("orders")
      .where("userId", "==", userId)
      .orderBy("createdAt", "desc")
      .get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getVendorOrders(vendorId) {
    initFirebase();
    const snap = await db.collection("orders")
      .where("vendorId", "==", vendorId)
      .orderBy("createdAt", "desc")
      .get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async addReview(review) {
    initFirebase();
    const ref = await db.collection("reviews").add(review);
    return ref.id;
  },

  async getVendorReviews(vendorId) {
    initFirebase();
    const snap = await db.collection("reviews")
      .where("vendorId", "==", vendorId)
      .orderBy("createdAt", "desc")
      .get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getUserNotifications(userId) {
    initFirebase();
    const snap = await db.collection("notifications")
      .where("userId", "==", userId)
      .orderBy("createdAt", "desc")
      .limit(30)
      .get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async markNotificationRead(notifId) {
    initFirebase();
    return db.collection("notifications").doc(notifId).update({ read: true });
  },

  async markNotificationsRead(userId) {
    initFirebase();
    const batch = db.batch();
    const snap = await db.collection("notifications")
      .where("userId", "==", userId)
      .where("read", "==", false)
      .get();
    snap.docs.forEach((d) => batch.update(d.ref, { read: true }));
    return batch.commit();
  },

  async addReport(report) {
    initFirebase();
    return db.collection("reports").add(report);
  },

  async getConfig(docId) {
    initFirebase();
    const snap = await db.collection("config").doc(docId).get();
    return snap.exists ? snap.data() : null;
  },

  async getFeatures() {
    try {
      const cfg = await this.getConfig("features");
      return cfg ? { ...FEATURES, ...cfg } : FEATURES;
    } catch (err) {
      return FEATURES;
    }
  },

  async getRefundPolicy() {
    try {
      const cfg = await this.getConfig("refundPolicy");
      return cfg && cfg.rules ? cfg : DEFAULT_REFUND_POLICY;
    } catch (err) {
      return DEFAULT_REFUND_POLICY;
    }
  },

  async getUserTokens(userId) {
    initFirebase();
    const snap = await db.collection("tokens")
      .where("userId", "==", userId)
      .orderBy("createdAt", "desc")
      .get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getInventoryItems(vendorId = null) {
    initFirebase();
    let q = db.collection("inventoryItems");
    if (vendorId) q = q.where("vendorId", "==", vendorId);
    const snap = await q.orderBy("name", "asc").get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getInventoryLedger(vendorId = null, limitCount = 150) {
    initFirebase();
    let q = db.collection("inventoryLedger");
    if (vendorId) q = q.where("vendorId", "==", vendorId);
    const snap = await q.orderBy("timestamp", "desc").limit(limitCount).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getAllUsers() {
    initFirebase();
    const snap = await db.collection("users").get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getAllOrders(limitCount = 300) {
    initFirebase();
    const snap = await db.collection("orders").orderBy("createdAt", "desc").limit(limitCount).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getAllPayments(limitCount = 300) {
    initFirebase();
    const snap = await db.collection("payments").orderBy("createdAt", "desc").limit(limitCount).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getAllTokens(limitCount = 300) {
    initFirebase();
    const snap = await db.collection("tokens").orderBy("createdAt", "desc").limit(limitCount).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  },

  async getAuditLogs(limitCount = 200) {
    initFirebase();
    const snap = await db.collection("auditLogs").orderBy("timestamp", "desc").limit(limitCount).get();
    return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  }
};

// ─── Real-time Firestore Listeners ─────────────────────────────
function listenToOrder(orderId, callback) {
  initFirebase();
  return db.collection("orders").doc(orderId).onSnapshot((snap) => {
    if (snap.exists) callback({ id: snap.id, ...snap.data() });
  });
}

function listenToRestaurant(callback, onError = null) {
  initFirebase();
  return db.collection("vendors").doc(RESTAURANT_ID).onSnapshot(
    (snap) => {
      callback(snap.exists ? { id: snap.id, ...snap.data() } : null);
    },
    (err) => {
      console.warn("listenToRestaurant error:", err.message);
      if (onError) onError(err);
    }
  );
}

function listenToMenuItems(callback, onError = null) {
  initFirebase();
  return db.collection("menuItems")
    .where("vendorId", "==", RESTAURANT_ID)
    .where("archived", "==", false)
    .onSnapshot(
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        items.sort((a, b) => {
          const sa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 0;
          const sb = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 0;
          if (sa !== sb) return sa - sb;
          return String(a.name || "").localeCompare(String(b.name || ""));
        });
        callback(items);
      },
      (err) => {
        console.warn("listenToMenuItems error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToUserOrders(userId, callback, onError = null) {
  initFirebase();
  return db.collection("orders")
    .where("userId", "==", userId)
    .orderBy("createdAt", "desc")
    .onSnapshot(
      (snap) => {
        const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        callback(orders);
      },
      (err) => {
        console.warn("listenToUserOrders error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToUserTokens(userId, callback, onError = null) {
  initFirebase();
  return db.collection("tokens")
    .where("userId", "==", userId)
    .orderBy("createdAt", "desc")
    .onSnapshot(
      (snap) => {
        const tokens = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        callback(tokens);
      },
      (err) => {
        console.warn("listenToUserTokens error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToVendorOrders(vendorId, callback, onError = null) {
  initFirebase();
  return db.collection("orders")
    .where("vendorId", "==", vendorId)
    .orderBy("createdAt", "desc")
    .onSnapshot(
      (snap) => {
        const orders = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        callback(orders);
      },
      (err) => {
        console.warn("listenToVendorOrders error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToInventoryItems(vendorId, callback, onError = null) {
  initFirebase();
  let q = db.collection("inventoryItems");
  if (vendorId) q = q.where("vendorId", "==", vendorId);
  return q.orderBy("name", "asc").onSnapshot(
    (snap) => {
      const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      callback(items);
    },
    (err) => {
      console.warn("listenToInventoryItems error:", err.message);
      if (onError) onError(err);
    }
  );
}

function listenToInventoryLedger(vendorId, callback, limitCount = 150, onError = null) {
  initFirebase();
  let q = db.collection("inventoryLedger");
  if (vendorId) q = q.where("vendorId", "==", vendorId);
  return q.orderBy("timestamp", "desc").limit(limitCount).onSnapshot(
    (snap) => {
      const entries = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      callback(entries);
    },
    (err) => {
      console.warn("listenToInventoryLedger error:", err.message);
      if (onError) onError(err);
    }
  );
}

function listenToAllOrders(callback, limitCount = 300, onError = null) {
  initFirebase();
  return db.collection("orders")
    .orderBy("createdAt", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToAllOrders error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToAllPayments(callback, limitCount = 300, onError = null) {
  initFirebase();
  return db.collection("payments")
    .orderBy("createdAt", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToAllPayments error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToAllTokens(callback, limitCount = 300, onError = null) {
  initFirebase();
  return db.collection("tokens")
    .orderBy("createdAt", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToAllTokens error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToAllAuditLogsFallback(callback, limitCount = 200, onError = null) {
  initFirebase();
  return db.collection("auditLogs")
    .orderBy("timestamp", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToAuditLogs error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToAllRestaurantMenuItems(callback, onError = null) {
  initFirebase();
  return db.collection("menuItems")
    .where("vendorId", "==", RESTAURANT_ID)
    .onSnapshot(
      (snap) => {
        const items = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        items.sort((a, b) => {
          const sa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 0;
          const sb = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 0;
          if (sa !== sb) return sa - sb;
          return String(a.name || "").localeCompare(String(b.name || ""));
        });
        callback(items);
      },
      (err) => {
        console.warn("listenToAllRestaurantMenuItems error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToRestaurantOrders(callback, limitCount = 300, onError = null) {
  initFirebase();
  return db.collection("orders")
    .where("vendorId", "==", RESTAURANT_ID)
    .orderBy("createdAt", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToRestaurantOrders error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToRestaurantPayments(callback, limitCount = 300, onError = null) {
  initFirebase();
  return db.collection("payments")
    .where("vendorId", "==", RESTAURANT_ID)
    .orderBy("createdAt", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToRestaurantPayments error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToRestaurantTokens(callback, limitCount = 300, onError = null) {
  initFirebase();
  return db.collection("tokens")
    .where("vendorId", "==", RESTAURANT_ID)
    .orderBy("createdAt", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToRestaurantTokens error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToRestaurantAuditLogs(callback, limitCount = 200, onError = null) {
  initFirebase();
  return db.collection("auditLogs")
    .where("vendorId", "==", RESTAURANT_ID)
    .orderBy("timestamp", "desc")
    .limit(limitCount)
    .onSnapshot(
      (snap) => callback(snap.docs.map((d) => ({ id: d.id, ...d.data() }))),
      (err) => {
        console.warn("listenToRestaurantAuditLogs error:", err.message);
        if (onError) onError(err);
      }
    );
}

function listenToAuditLogs(callback, limitCount = 200, onError = null) {
  return listenToAllAuditLogsFallback(callback, limitCount, onError);
}

// ─── Firebase Auth Adapter ─────────────────────────────────────
const AUTH = {
  async signUp(email, password) {
    initFirebase();
    return auth.createUserWithEmailAndPassword(email, password);
  },

  async signIn(email, password) {
    initFirebase();
    return auth.signInWithEmailAndPassword(email, password);
  },

  async signOut() {
    initFirebase();
    return auth.signOut();
  },

  currentUser() {
    initFirebase();
    return auth ? auth.currentUser : null;
  },

  waitForAuthReady() {
    initFirebase();
    return new Promise((resolve) => {
      if (!auth) return resolve(null);
      const unsub = auth.onAuthStateChanged((user) => {
        unsub();
        resolve(user);
      });
    });
  }
};

// ─── Storage Adapter ───────────────────────────────────────────
const STORAGE = {
  async uploadInvoice(orderId, pdfBlob) {
    initFirebase();
    if (!storage) throw new Error("Firebase Storage is not initialized.");
    const ref = storage.ref(`invoices/${orderId}.pdf`);
    await ref.put(pdfBlob);
    return ref.getDownloadURL();
  },

  async uploadMenuItemPhoto(itemId, file) {
    initFirebase();
    if (!storage) throw new Error("Firebase Storage is not initialized.");
    if (!file || !file.type || !file.type.startsWith("image/")) {
      throw new Error("Please select an image file (JPG, PNG, WebP, etc.).");
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new Error("Image must be 5 MB or smaller.");
    }
    const safeItemId = String(itemId || "new").replace(/[^a-zA-Z0-9_-]/g, "_");
    const safeName = String(file.name || "photo.jpg").replace(/[^a-zA-Z0-9._-]/g, "_").slice(-60);
    const photoPath = `menuItems/${safeItemId}/${Date.now()}_${safeName}`;
    const ref = storage.ref(photoPath);
    await ref.put(file, { contentType: file.type });
    const photoUrl = await ref.getDownloadURL();
    return { photoUrl, photoPath };
  }
};

initFirebase();
document.addEventListener("DOMContentLoaded", () => {
  initFirebase();
  if (
    typeof navigator !== "undefined" &&
    "serviceWorker" in navigator &&
    !isEmulatorEnvironment()
  ) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }
});
