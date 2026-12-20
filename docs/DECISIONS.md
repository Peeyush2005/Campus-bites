# Architectural & Scope Decisions (Step 0)

**Project:** Kuksi – Smart Canteen Management Application (implemented in `Campus-bites`)  
**Date:** 2026-12-20  
**Source of Scope:** `Kuksi_Requirements_Handover.docx` (5 December 2026) + Single-Restaurant Conversion Specification  
**Confirmation:** User confirmed Step 0 defaults with optional menu extras enabled (`"go with default but with optional menu extras to be implemented"`).

---

## Single-Restaurant Conversion Decisions (2026-12-20)

| # | Topic | Decision | Rationale & Implementation Notes |
|---|---|---|---|
| S1 | **Spelling & Restaurant Identity** | Use **"Kuksi"** (`APP_NAME = "Kuksi"`, `RESTAURANT_ID = "kuksi"`). Leave logo, address, phone, and opening hours empty and hidden until provided by the client. | Matches client handover document; avoids fabricating unverified business details. |
| S2 | **Amity University vs. Independent** | Keep existing config-driven email-domain restriction logic (`config/app.allowedDomains`) unchanged; remove Amity/campus wording from user-facing copy where it refers to other outlets; record the Amity vs. independent question in `docs/CLIENT_CONFIRMATIONS.md`. | Preserves working auth domain enforcement while removing multi-outlet campus copy. |
| S3 | **Who Is "Admin" (Menu Permissions)** | **Owner** has full menu control (add, edit, price, archive, restore, reorder, category management, and menu extras). Staff with `menu` permission keep existing limits (toggle availability and edit non-price/non-archive/non-reorder/non-category fields only). | Enforces owner-only pricing, structural menu changes, and archiving while letting counter staff manage daily availability. |
| S4 | **Existing Live Firebase Data** | Assume test data only in `campus-bites-492e5`. Migration script (`scripts/migrate-single-restaurant.js`) is dry-run by default, idempotent, never deletes documents, and never touches `orders`, `payments`, `tokens`, `inventoryLedger`, or `auditLogs`. | Protects historical financial, token, inventory, and audit records. |
| S5 | **Optional Menu Extras** | **Enabled (all 4 requested by user):** (1) **Item photos** via Firebase Storage (`menuItems/{itemId}/...` + `storage.rules` + `photoUrl` with emoji fallback), (2) **Item descriptions** (`description`, max 240 chars), (3) **Scheduled availability** (`schedule: { enabled, startTime, endTime }` in `Asia/Kolkata` IST, enforced in UI and `createPaymentOrder`), and (4) **"Today's special" badge** (`isSpecial: boolean`). | Explicitly requested by user in Step 0 confirmation. |

---

## Prior Phase 0–4 Decisions (2026-12-19)

| # | Topic | Decision | Status |
|---|---|---|---|
| 1 | **Platform** | Keep vanilla JS web app, installable/mobile-first (PWA manifest + shell-only service worker), Capacitor-ready; no native rewrite. | Active |
| 2 | **Backend Cost (Firebase Blaze Plan)** | Approved. Use Firebase Cloud Functions v2 on Blaze plan for server-side payment verification, tokens, refunds, scheduled auto-cancel, inventory, and staff accounts. | Active |
| 3 | **Single Canteen vs. Four Vendors** | Keep internal `vendorId` field/indexes/collection names, pin single restaurant to `vendors/kuksi` (`RESTAURANT_ID = "kuksi"`), reject/ignore any other `vendorId` server-side, and remove all multi-vendor UI/copy. | **Superseded by S1** (originally kept `vendor_1`–`vendor_4`) |
| 4 | **Faculty Portal & Email-Domain Rules** | Keep `faculty.html` / `faculty` as student-equivalent role; enforce `config/app.allowedDomains` server-side in `completeRegistration`. | Active (see S2) |
| 5 | **Branding** | Rebrand all user-visible copy, titles, landing page, login pages, PWA manifest, invoices, and notifications to **Kuksi** (`APP_NAME = "Kuksi"`), using a text wordmark (no invented logo). | **Superseded by S1** (originally deferred rebrand) |
| 6 | **Coins (Loyalty Wallet)** | Keep server-side coin earning; disable coin payment behind `FEATURES.coinPayments = false`. | Active |
| 7 | **Menu & Price Edit Permissions** | Staff with `menu` permission may toggle availability and edit non-price item fields; price edits, archive/restore, reorder, and category management are owner-only and audit-logged. | Active (extended by S3) |

---

## Baseline Architectural Conventions

- **SDK & Module Conventions:** Vanilla JS object-literal modules (`DB`, `AUTH`, `Cart`, `ADMIN_APP`, `STUDENT_APP`, `OWNER_APP`) and Firebase v8 compat CDN scripts (`8.10.1`). No bundler or framework migration.
- **Order State Machine:** `awaiting_payment` → `pending` → `accepted` → `preparing` → `ready` → `verified` → `completed`, with side exits `payment_failed`, `cancelled`, `refunded`.
- **Refund Policy Default:** Seeded in `config/refundPolicy` (`pending`: 100%, `accepted`: 100%, `preparing`: 50%, `ready`/`verified`/`completed`: 0%) explicitly labeled **"UNAPPROVED DEFAULT: awaiting client policy"**.
- **No Client Demo Mode:** Local development and automated tests run against the **Firebase Emulator Suite** (`npm run dev`).
