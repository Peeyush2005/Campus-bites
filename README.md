# Kuksi

Single-restaurant online ordering, digital collection token, payment, raw-material inventory, and live menu management web application for **Kuksi** (`RESTAURANT_ID = "kuksi"`). Built with vanilla JavaScript, Firebase (Auth, Firestore, Storage, Cloud Functions v2, Hosting), and Razorpay.

---

## Key Features

- **Menu-First Student & Faculty App (`student.html`, `faculty.html`)**
  - Opens directly to **Kuksi's live menu** via Firestore `onSnapshot` (unsubscribes on route change).
  - Supports **photos** (Firebase Storage with emoji fallback), **descriptions**, **IST scheduled availability** (`Asia/Kolkata`), and **"★ Today's Special"** badges.
  - Real-time **cart reconciliation**: flags sold-out, archived, or off-hours items (blocking checkout until removed) and shows `"Price changed: ₹a → ₹b"` notices requiring explicit re-confirmation before paying.
  - **Server-side price guard (`createPaymentOrder`)**: computes totals in integer paise and rejects stale carts with structured `MENU_CHANGED` details (creates no Razorpay order and no order document).
  - CSPRNG 6-digit digital collection token + QR code issued **only after confirmed payment** (`verifyPayment` / idempotent `razorpayWebhook`), with Active Tokens, Order History, reconciled Reorder, PDF receipts, reviews, and policy-driven cancellation (`cancelOrder`).
- **Owner Console (`owner.html`)**
  - Single-restaurant live monitoring scoped strictly to `vendorId == "kuksi"`: orders, payments & refunds (totals computed in integer paise directly from `payments`), tokens, inventory & immutable ledger, audit logs, and CSV exports.
  - Single **Open / Closed** toggle for Kuksi.
  - **Full Menu Manager:** add/edit items (with `expectedUpdatedAt` concurrency check), toggle availability, **reorder** (`sortOrder`), **archive & restore** (never hard-deleted), and **category management** (add, rename atomically across items, reorder, remove empty).
  - Account management (`createStaffAccount`, `updateStaffPermissions`, `setUserDisabled`), flagging any legacy staff account not bound to `kuksi`.
- **Staff Operations Portal (`admin.html`)**
  - Permission-gated (`orders`, `menu`, `inventory`) operations pinned to `kuksi`.
  - Real-time order queue (`pending` → `accepted` → `preparing` → `ready` → `verified` → `completed`), QR/manual token verification issuing sequential daily **Paper Token #**, and completion invalidating the digital token.
  - Staff with `menu` permission can toggle availability and edit non-price fields; pricing, archiving, reordering, and category management are owner-only.
- **Inventory & Raw Material Management (`admin.html`, `owner.html`)**
  - Exact integer base-unit storage (`g`, `ml`, `pcs`; `kg → g × 1000`, `L → ml × 1000`).
  - Transactional receipts, consumption, exhaustion (at `0`), and traceable corrections on an append-only `inventoryLedger`.
- **Public Landing Page & PWA (`index.html`, `manifest.webmanifest`, `sw.js`)**
  - Single Kuksi hero + live **"Today's Menu"** preview (`getPublicMenuPreview`), no invented logo/address/hours or fake stats.
  - Shell-only service worker (`kuksi-shell-v2`).

---

## Tech Stack & Pinned Dependencies

- **Frontend:** Vanilla HTML/CSS/JS (no bundler), Firebase v8 compat SDK (`8.10.1`)
- **Client CDN Libraries (pinned):** `qrcodejs@1.0.0`, `html5-qrcode@2.3.8`, `Chart.js@4.4.1`, `jspdf@2.5.1`, `jspdf-autotable@3.5.31`, Razorpay Checkout
- **Backend (`functions/`):** Node.js 22, `firebase-admin@14.7.0`, `firebase-functions@7.4.1`, `razorpay@2.9.8`
- **Tooling (`package.json`):** `@firebase/rules-unit-testing@6.0.0`, `firebase-admin@14.7.0`, `firebase-tools@16.0.1`, Node built-in `node:test`

---

## Quick Start (`npm run dev`)

### Prerequisites
- Node.js 22+
- Java 17+ (for the Firestore Emulator)

### Install & Run Locally
```bash
npm install
npm --prefix functions install
npm run dev
```

`npm run dev` starts the Firebase Emulators (`auth:9099`, `firestore:8080`, `functions:5001`, `hosting:5050`, `ui:4000`), seeds `vendors/kuksi` plus clearly labelled emulator-only `SAMPLE – ...` menu items (`scripts/seed.js --sample`), and creates dev accounts:

| Portal | URL | Emulator Credentials |
|---|---|---|
| Landing Page | `http://127.0.0.1:5050/index.html` | — |
| Student Portal | `http://127.0.0.1:5050/student-login.html` | `student@s.amity.edu` / `Student@1234` |
| Staff Portal (`kuksi`) | `http://127.0.0.1:5050/admin-login.html` | `staff@kuksi.app` / `Staff@1234` |
| Owner Console | `http://127.0.0.1:5050/admin-login.html` | `owner@kuksi.app` / `Owner@1234` |
| Emulator UI | `http://127.0.0.1:4000` | — |

*(Note: `js/config.js` auto-connects to local emulators on `localhost` / `127.0.0.1`. Without live Razorpay secrets, emulator checkout uses an emulator-only test payment modal unreachable in production.)*

---

## How the Owner Edits the Menu

1. Sign in at `admin-login.html` as the **Owner** (redirects to `owner.html`).
2. Open **Menu Manager** from the sidebar (or bottom nav on mobile).
3. **Categories tab:**
   - **Add** a category before adding its first item.
   - **Rename** a category to update the category name on all referencing items atomically (audit-logged).
   - **Reorder** categories with **↑ / ↓** (controls student menu tab/section order).
   - **Remove** only empty categories (categories with active items are protected and empty categories are hidden from students automatically).
4. **Active Menu tab:**
   - Click **+ Add Menu Item** to set name (unique per category), category, price (up to 2 decimals), emoji fallback, prep time, optional description (≤240 chars), optional photo upload (≤5 MB image → Firebase Storage `menuItems/{itemId}/...`), **Today's Special** flag, and optional **IST scheduled availability** (`startTime`–`endTime`).
   - Click **Available / Sold Out** to toggle live availability immediately for students.
   - Click **↑ / ↓** to reorder items (`sortOrder`).
   - Click **Edit** to update fields or prices. Edits send `expectedUpdatedAt`; if another admin modified the item first, you'll be prompted to reload instead of silently overwriting.
   - Click **Archive** to remove an item from the student menu safely (no menu item is ever hard-deleted; past orders remain intact).
5. **Archived tab:**
   - Review archived items and click **Restore** anytime to return an item to the active menu (its category must exist and no active duplicate name may exist in that category).

*(Every menu/category/availability/price/archive/restore/reorder action writes an immutable entry to `auditLogs`.)*

---

## First-Owner Setup & Production Deployment

Full runbook: [docs/DEPLOY.md](docs/DEPLOY.md). Summary:

```bash
# 1. Configure secrets (never commit secrets)
firebase functions:secrets:set RAZORPAY_KEY_SECRET
firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET

# 2. Deploy rules, storage rules, indexes, functions, and hosting
firebase deploy --only firestore:rules,storage,firestore:indexes,functions,hosting

# 3. Seed config/* and empty vendors/kuksi (no menu items, no invented metadata)
node scripts/seed.js

# 4. Provision the initial Owner account
OWNER_EMAIL=owner@kuksi.app OWNER_PASSWORD='<strong-password>' OWNER_NAME='Kuksi Owner' \
  node scripts/create-owner.js

# 5. Optional: migrate legacy multi-vendor data (dry-run first, idempotent)
node scripts/migrate-single-restaurant.js
node scripts/migrate-single-restaurant.js --apply
```

- `scripts/seed.js --sample` **refuses to run** unless `FIRESTORE_EMULATOR_HOST` is set.
- `scripts/migrate-single-restaurant.js` never deletes documents and never touches `orders`, `payments`, `tokens`, `inventoryLedger`, or `auditLogs`.

---

## Running Automated Tests

```bash
# Constants mirror & audit payload tests (no emulator required)
npm run test:constants

# Firestore security rules tests
npm run test:rules:emu

# OWASP security abuse pass
npm run test:security:emu

# Cloud Functions emulator tests (Phases 0–4 + single-restaurant suite)
npm run test:functions:emu

# Full gate suite (constants + rules + security + functions + Phase 4 E2E)
npm run test:phase4

# Individual E2E suites
npm run test:e2e:phase0
npm run test:e2e:phase1
npm run test:e2e:phase2
npm run test:e2e:phase3
npm run test:e2e:phase4
```

See [docs/TESTING.md](docs/TESTING.md), [docs/DECISIONS.md](docs/DECISIONS.md), [docs/CLIENT_CONFIRMATIONS.md](docs/CLIENT_CONFIRMATIONS.md), and [docs/REQUIREMENTS_TRACEABILITY.md](docs/REQUIREMENTS_TRACEABILITY.md).
