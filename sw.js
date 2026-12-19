// ============================================================
//  Kuksi / CampusBites — sw.js
//  Shell-only Service Worker (caches static UI shell only;
//  never caches Firestore, Auth, Functions, or Razorpay calls).
// ============================================================

const CACHE_NAME = "kuksi-shell-v1";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/student-login.html",
  "/faculty-login.html",
  "/admin-login.html",
  "/student.html",
  "/faculty.html",
  "/admin.html",
  "/owner.html",
  "/manifest.webmanifest",
  "/css/global.css",
  "/css/components.css",
  "/css/landing.css",
  "/css/student.css",
  "/css/admin.css",
  "/js/constants.js",
  "/js/config.js",
  "/js/data.js",
  "/js/utils.js",
  "/js/auth.js",
  "/js/notifications.js",
  "/js/payment.js",
  "/js/cart.js",
  "/js/invoice.js",
  "/js/queue.js",
  "/js/orders.js",
  "/js/reviews.js",
  "/js/student.js",
  "/js/admin.js",
  "/js/owner.js",
  "/js/landing.js"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Never intercept cross-origin APIs, Firebase, Razorpay, or emulator ports
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
