# Architectural & Scope Decisions (Step 0)

**Project:** Kuksi – Smart Canteen Management Application (implemented in `Campus-bites`)  
**Date:** 2026-12-19  
**Source of Scope:** `Kuksi_Requirements_Handover.docx` (5 December 2026)  
**Confirmation:** User confirmed proceeding with Step 0 defaults (`"build it"`).

---

## Step 0 Decisions

| # | Topic | Decision (Default Adopted) | Rationale & Implementation Notes |
|---|---|---|---|
| 1 | **Platform** | Keep the existing vanilla JS web application, make it installable and mobile-first (PWA manifest + shell-only service worker), and keep it Capacitor-ready. Do **not** start a native Android rewrite. | Preserves existing working UI/flows while meeting mobile usability requirements. Native iOS/Android packaging remains deferred pending client confirmation (§7, §11). |
| 2 | **Backend Cost (Firebase Blaze Plan)** | Approved. Use Firebase Cloud Functions (Blaze pay-as-you-go plan) for server-side payment verification, CSPRNG token issuance/verification, refunds, scheduled auto-cancel, inventory transactions, and owner-created staff accounts. | There is no secure alternative on the Spark (free) plan; client-side payment/token/role writes violate Kuksi §§2, 6, 7. |
| 3 | **Single Canteen vs. Four Vendors** | Keep the existing `vendorId` dimension (`vendor_1`–`vendor_4`). Bind each staff account to one `vendorId`; allow the `owner` role to view and manage all vendors; include `vendorId` on every new collection (`inventoryItems`, `inventoryLedger`, `tokens`, `payments`, `auditLogs`, `dailyCounters`). | Avoids breaking existing multi-outlet data while supporting single-canteen or multi-counter operation cleanly. |
| 4 | **Faculty Portal & Email-Domain Rules** | Keep `faculty.html` / `faculty` working as a student-equivalent role. Move email-domain restrictions into server-side config (`config/app.allowedDomains`) enforced inside `completeRegistration`. | Preserves existing faculty portal without hardcoding domain rules only in client JS. |
| 5 | **Branding** | Keep current CampusBites branding in this pass; centralize the app name (`APP_NAME`) in `js/constants.js` so it can be rebranded in one place later. | Avoids unrequested visual rebrand while making future Kuksi rebranding trivial. |
| 6 | **Coins (Loyalty Wallet)** | Keep coin *earning* (computed and credited server-side only; never client-writable). Disable coin *payment* behind `FEATURES.coinPayments = false`. | Kuksi §6 specifies payment via an integrated payment gateway; client-writable coin balances are a security vulnerability. |
| 7 | **Menu & Price Edit Permissions** | Staff with `menu` permission may add/edit items (name, category, emoji, prepTime) and toggle availability. **Price edits are owner-only**, and every menu/price/availability change is audit-logged in `auditLogs`. | Prevents unauthorized price tampering by counter staff while preserving daily menu/availability updates (§3, §5). |

---

## Additional Baseline Architectural Decisions

- **SDK & Module Conventions:** Keep vanilla JS object-literal modules (`DB`, `AUTH`, `Cart`, `ADMIN_APP`, `STUDENT_APP`, `OWNER_APP`) and Firebase v8 compat CDN scripts (adding `firebase-functions-compat.js` for callable functions). No bundler or framework migration.
- **Order State Machine:** Single source of truth in `js/constants.js` (`ORDER_STATUS`) mirrored in `functions/`:
  `awaiting_payment` → `pending` → `accepted` → `preparing` → `ready` → `verified` → `completed`, with side exits `payment_failed`, `cancelled`, `refunded`. Legacy `pickedUp` status is migrated to `completed`.
- **Role Migration:** Legacy `admin` role is migrated to `staff` (with `vendorId` and granular `permissions: { orders, menu, inventory }`). First `owner` account is provisioned via `scripts/create-owner.js` (Admin SDK / emulator), never via client signup.
- **Refund Policy Default:** Seed `config/refundPolicy` with current values (`pending`: 100%, `accepted`: 100%, `preparing`: 50%, `ready`/`verified`/`completed`: 0%) explicitly labeled **"UNAPPROVED DEFAULT: awaiting client policy"** in docs and admin UI.
- **No Client Demo Mode:** Remove `localStorage` mock auth/DB fallbacks (`USE_FIREBASE = false`), client-side Firestore seeding (`seedFirestoreIfEmpty`), and hardcoded `DEMO_ADMINS` credentials. Local development and automated tests run against the **Firebase Emulator Suite**.
- **Legacy Credential Rotation:** Existing `*@campusbites.in` accounts using `password123` (committed in git history) must be disabled/rotated via migration script and replaced with owner-created staff accounts.
