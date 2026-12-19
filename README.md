# CampusBites (Kuksi – Smart Canteen Management Application)

A full-stack smart canteen ordering, digital collection token, payment, and raw-material inventory management web application built with vanilla JavaScript, Firebase (Auth, Firestore, Cloud Functions v2, Hosting), and Razorpay.

---

## Key Features

- **Student & Faculty Ordering (`student.html`, `faculty.html`)**
  - Server-enforced registration (`completeRegistration`) with configurable allowed email domains (`config/app.allowedDomains`) and Firebase Auth custom claims.
  - Live outlet status, daily menus, prices, and sold-out indicators.
  - Server-validated checkout (`createPaymentOrder`) with Razorpay Checkout, HMAC-SHA256 verification (`verifyPayment`), and idempotent webhook confirmation (`razorpayWebhook`).
  - CSPRNG 6-digit digital collection token + scannable QR code issued **only after confirmed payment**, with dedicated **Active Tokens** and **Order History** views, PDF receipts, reviews, and policy-driven cancellation (`cancelOrder`).
- **Canteen Staff Operations (`admin.html`)**
  - Owner-provisioned individual staff logins with vendor binding (`vendorId`) and granular permissions (`orders`, `menu`, `inventory`).
  - Real-time `onSnapshot` order queue (`pending` → `accepted` → `preparing` → `ready` → `verified` → `completed`).
  - Collection-counter **Token Verification** (`verifyCollectionToken`) supporting camera QR scanning, QR payload entry, and manual 6-digit entry, atomically allocating a per-vendor daily sequential **Paper Token #** (with print-friendly slip) and preventing reuse.
  - Staff-only order completion (`completeOrder`) that invalidates the digital token and removes it from active tokens.
  - Menu & availability management (`staffToggleMenuAvailability`, `staffUpsertMenuItem`, `staffDeleteMenuItem`) with **owner-only price edits**.
- **Inventory & Raw Material Management (`admin.html`, `owner.html`)**
  - Exact integer base-unit storage (`g`, `ml`, `pcs`; `kg → g × 1000`, `L → ml × 1000`) to prevent floating-point drift (e.g., `1 kg` received − `250 g` consumed = `750 g` remaining).
  - Transactional stock receipts (`recordStockReceived`), consumption with over-consumption & concurrency guards (`recordStockConsumed`), zero-balance exhaustion (`markStockExhausted`), and traceable corrections (`recordStockCorrection`) linking to the original entry via `correctsEntryId`.
  - Strictly append-only `inventoryLedger` (updates and deletes denied to all roles, including owner, in `firestore.rules`).
- **Owner / Administrator Console (`owner.html`)**
  - Remote live monitoring across all outlets: orders, payments & Razorpay transaction/refund references, token verification records, inventory stock & ledger history, and immutable `auditLogs`.
  - Staff account provisioning (`createStaffAccount`), permission updates (`updateStaffPermissions`), account enable/disable (`setUserDisabled`), owner-only menu pricing, manual refunds (`issueRefund`), and CSV operational reports reconciled directly from `payments` and `orders`.
  - Scheduled `autoCancelStaleOrders` Cloud Function (every 2 minutes) to auto-cancel and refund unaccepted `pending` orders past 10 minutes and expire abandoned checkouts.
- **Security & PWA**
  - Deny-by-default `firestore.rules`: clients have read-only access to `orders`, `payments`, `tokens`, `inventoryItems`, `inventoryLedger`, `auditLogs`, `menuItems`, and `vendors`; all state mutations go through Cloud Functions.
  - Installable mobile-first PWA (`manifest.webmanifest` + shell-only `sw.js`).

---

## Tech Stack & Pinned Dependencies

- **Frontend:** Vanilla HTML/CSS/JS (no bundler), Firebase v8 compat SDK (`8.10.1`), Poppins/Inter fonts
- **Client CDN Libraries (pinned):**
  - `qrcodejs@1.0.0` (student QR token rendering)
  - `html5-qrcode@2.3.8` (staff camera QR scanner)
  - `Chart.js@4.4.1` (staff dashboard charts)
  - `jspdf@2.5.1` & `jspdf-autotable@3.5.31` (PDF receipts)
  - `https://checkout.razorpay.com/v1/checkout.js` (Razorpay Checkout)
- **Backend (`functions/`):** Node.js 22, `firebase-admin@14.7.0`, `firebase-functions@7.4.1`, `razorpay@2.9.8`
- **Testing & Tooling (root):** `@firebase/rules-unit-testing@6.0.0`, `firebase-admin@14.7.0`, `firebase-tools@16.0.1`, Node built-in `node:test`

---

## User Roles & Portals

| Role | Login Page | Dashboard | Capabilities |
|---|---|---|---|
| `student` | `student-login.html` | `student.html` | Register/login (`@s.amity.edu`, `@amity.edu`), browse menus, pay via Razorpay, view Active Tokens (QR + 6-digit code), track orders, cancel per policy, download receipts, review completed orders |
| `faculty` | `faculty-login.html` | `faculty.html` | Student-equivalent ordering portal (`@blr.amity.edu`) |
| `staff` | `admin-login.html` | `admin.html` | Vendor-scoped operations gated by `{ orders, menu, inventory }` permissions (no price edits) |
| `owner` | `admin-login.html` | `owner.html` (and `admin.html`) | Full multi-vendor monitoring, staff/student account management, pricing, manual refunds, audit logs, inventory, and CSV reports |

---

## Order & Token Lifecycle

```text
awaiting_payment ──(payment confirmed)──▶ pending ──▶ accepted ──▶ preparing ──▶ ready ──▶ verified ──▶ completed
       │                                     │           │            │           │          │
       ▼                                     ▼           ▼            ▼           ▼          ▼
 payment_failed                          cancelled / refunded (token invalidated, active lock released)
```

- **Digital Token:** Issued only when payment is confirmed (`pending`). Encodes `{ v: 1, orderId, tokenId, code, vendorId }`.
- **Paper Token:** Allocated sequentially per vendor per day (IST) when staff verify the digital token at `ready` (`verified`).
- **Completion:** Staff mark the order `completed` after food handover; the digital token becomes `used` and is removed from Active Tokens while the order remains in Order History.

---

## Project Structure

```text
Campus-bites/
├── index.html                  # Public landing page & outlet showcase
├── student-login.html          # Student login & registration
├── faculty-login.html          # Faculty login & registration
├── admin-login.html            # Staff & Owner login portal
├── student.html                # Student SPA (Home, Active Tokens, Order History, Profile)
├── faculty.html                # Faculty SPA (student-equivalent)
├── admin.html                  # Staff Operations Portal (Dashboard, Orders, Verify, Menu, Inventory, Reviews)
├── owner.html                  # Owner Console (Overview, Orders, Payments, Tokens, Inventory, Menu, Accounts, Audit, Reports)
├── manifest.webmanifest        # PWA manifest
├── sw.js                       # Shell-only service worker
├── firebase.json               # Hosting, Firestore rules/indexes, Functions, and Emulator ports
├── firestore.rules             # Deny-by-default Firestore security rules
├── firestore.indexes.json      # Composite Firestore indexes
├── package.json                # Root dev/test scripts
├── css/
│   ├── global.css              # Design tokens (#0B3C6D, #F4C430, #F8F9FC), typography, utilities
│   ├── components.css          # Navbar, sidebar, modals, toasts, cards, progress track
│   ├── landing.css             # Landing & auth page styles
│   ├── student.css             # Menu, cart drawer, QR token & order history styles
│   └── admin.css               # Staff/owner tables, QR scanner, paper-token slip & print styles
├── js/
│   ├── constants.js            # Single source of truth: ROLES, ORDER_STATUS, FEATURES, defaults
│   ├── config.js               # Firebase init, emulator auto-wiring, DB/AUTH/callFunction adapters
│   ├── data.js                 # Public outlet showcase metadata & pickup time-slot generator
│   ├── utils.js                # Formatting (formatBaseQty, formatCurrency), escapeHTML, downloadCSV, toasts
│   ├── auth.js                 # Auth UI, completeRegistration, custom-claim route guards
│   ├── notifications.js        # Firestore notification feed & dropdown
│   ├── payment.js              # Razorpay Checkout + emulator-only test payment modal
│   ├── cart.js                 # Cart state & checkout drawer
│   ├── queue.js                # Server-assigned queue position & wait-time display
│   ├── orders.js               # Checkout trigger, live order/QR tracker, cancelOrder
│   ├── invoice.js              # Client-side PDF receipt generator (jsPDF)
│   ├── reviews.js              # Verified completed-order reviews
│   ├── landing.js              # Landing page controller
│   ├── student.js              # Student/Faculty SPA controller
│   ├── admin.js                # Staff Operations SPA controller
│   └── owner.js                # Owner Console SPA controller
├── functions/
│   ├── package.json            # Cloud Functions v2 dependencies (Node 22)
│   ├── src/
│   │   ├── index.js            # Function exports (region: asia-south1)
│   │   ├── constants.js        # Server mirror of js/constants.js
│   │   ├── audit.js            # Role/permission guards & append-only auditLogs writer
│   │   ├── auth.js             # completeRegistration
│   │   ├── staff.js            # createStaffAccount, updateStaffPermissions, setUserDisabled
│   │   ├── razorpayClient.js   # Razorpay SDK wrapper, secrets, constant-time HMAC verification
│   │   ├── payments.js         # createPaymentOrder, verifyPayment, markPaymentFailed, razorpayWebhook, emulatorCompleteTestPayment
│   │   ├── refunds.js          # processOrderRefund, cancelOrder, issueRefund, autoCancelStaleOrders
│   │   ├── orders.js           # staffUpdateOrderStatus, verifyCollectionToken, completeOrder, staffToggleVendorOpen
│   │   ├── menu.js             # staffToggleMenuAvailability, staffUpsertMenuItem, staffDeleteMenuItem
│   │   └── inventory.js        # recordStockReceived, recordStockConsumed, markStockExhausted, recordStockCorrection
│   └── test/
│       ├── phase0.test.js      # Auth registration & staff provisioning tests
│       ├── phase1.test.js      # Payment HMAC, webhook idempotency, replay/tamper & cancel tests
│       ├── phase2.test.js      # Concurrent token verification, completion & menu permission tests
│       ├── phase3.test.js      # Inventory base-unit math, exhaust, correction & concurrency tests
│       └── phase4.test.js      # Owner refunds, scheduled auto-cancel, disabled users & feature flags
├── scripts/
│   ├── dev-local.js            # One-command local emulator launcher + seeder + dev accounts
│   ├── seed-data.js            # Vendors & menu seed dataset
│   ├── seed.js                 # Admin SDK seeder (vendors, menuItems, config/*)
│   ├── create-owner.js         # Admin SDK initial owner provisioning script
│   └── migrate-phase0.js       # One-time migration (strip passwords, admin->staff, pickedUp->completed)
├── tests/
│   ├── constants.test.js       # Client/server constants parity & audit payload tests
│   ├── rules.test.js           # Firestore security rules unit tests
│   ├── security-abuse.test.js  # OWASP abuse pass (escalation, IDOR, replay, tamper, immutability)
│   └── e2e-phase0.js .. e2e-phase4.js  # Live Auth+Firestore+Functions+Hosting emulator E2E suites
└── docs/
    ├── DECISIONS.md            # Step 0 architectural & scope decisions
    ├── CLIENT_CONFIRMATIONS.md # Feature-flagged items awaiting client confirmation (§11)
    ├── REQUIREMENTS_TRACEABILITY.md # Handover §§2–8 traceability matrix
    ├── TESTING.md              # Emulator & test execution guide
    └── DEPLOY.md               # Production deployment, secrets, backups & rollback runbook
```

---

## Quick Start (Run Locally)

### Prerequisites
- **Node.js 22+**
- **Java 17+** (required by the Firebase Firestore Emulator)

### 1. Install Dependencies
```bash
npm install
npm --prefix functions install
```

### 2. Start the Local Emulator Suite (One Command)
```bash
npm run dev
```
This starts the Firebase Emulators (`auth:9099`, `firestore:8080`, `functions:5001`, `hosting:5050`, `ui:4000`), seeds vendors/menu/config, and provisions emulator-only accounts:

| Portal | URL | Emulator Credentials |
|---|---|---|
| Landing Page | `http://127.0.0.1:5050/index.html` | — |
| Student Portal | `http://127.0.0.1:5050/student-login.html` | `student@s.amity.edu` / `Student@1234` |
| Staff Portal (`vendor_1`) | `http://127.0.0.1:5050/admin-login.html` | `staff@kuksi.app` / `Staff@1234` |
| Owner Console | `http://127.0.0.1:5050/admin-login.html` | `owner@kuksi.app` / `Owner@1234` |
| Emulator UI | `http://127.0.0.1:4000` | — |

*(Note: `js/config.js` automatically connects to the local emulators on `localhost` / `127.0.0.1`. In emulator mode without live Razorpay secrets, checkout uses an explicit emulator-only test payment modal that is unreachable in production.)*

---

## How to Use

1. **Student Flow:** Sign in at `student-login.html` → pick an open outlet → add available items to cart → choose a pickup slot and pay → view your 6-digit token & QR code under **Active Tokens** → present it at the collection counter when **Ready** → receive your **Paper Token #** → collect food at the serving counter.
2. **Staff Flow:** Sign in at `admin-login.html` → accept incoming paid orders in **Orders Queue** → advance `Accepted` → `Preparing` → `Ready` → open **Verify Token** to scan the student's QR code or enter the 6-digit token → issue/print the **Paper Token #** → click **Mark Completed** upon handover. Use **Menu Setup** to toggle availability or add/edit items (prices are read-only for staff), and **Inventory** to record incoming stock, consumption, exhaustion (at `0`), and traceable corrections.
3. **Owner Flow:** Sign in at `admin-login.html` (auto-redirects to `owner.html`) → monitor live orders, payments/refunds, token records, remote inventory, and staff activity (`auditLogs`) across all outlets → create/manage staff & student accounts → edit menu prices → issue manual refunds → export CSV operational reports.

---

## Running Automated Tests

```bash
# Constants parity & audit helper unit tests (no emulator needed)
npm run test:constants

# Firestore security rules tests
npm run test:rules:emu

# OWASP security abuse pass (role escalation, IDOR, replay, tamper, immutability)
npm run test:security:emu

# All Cloud Functions unit/emulator tests (Phases 0–4)
npm run test:functions:emu

# Full Phase 0–4 verification suite (constants + rules + security + functions + Phase 4 E2E)
npm run test:phase4
```

Individual phase E2E suites are also available via `npm run test:e2e:phase0` through `npm run test:e2e:phase4`. See `docs/TESTING.md` for details.

---

## Configuration, Feature Flags & Deployment

- **Feature Flags (`js/constants.js` & `functions/src/constants.js` / Firestore `config/features`):** Unconfirmed client items from handover §11 (`tokenVerification.qr`/`.manual`, `paperToken.systemPrinted`, `lowStockAlerts`, `autoDeduction`, `partialConsumption`, `stockApproval`, `coinPayments`, `reports.exportFormats`) are documented in `docs/CLIENT_CONFIRMATIONS.md`.
- **Refund Policy (`config/refundPolicy`):** Seeded with `pending: 100%`, `accepted: 100%`, `preparing: 50%`, `ready/verified/completed: 0%` and marked **UNAPPROVED DEFAULT: awaiting client policy**.
- **Production Deployment:** Follow `docs/DEPLOY.md` for Firebase Blaze setup, budget alerts, `firebase functions:secrets:set`, Razorpay webhook configuration, Firestore PITR/backup schedules, and legacy account migration.
