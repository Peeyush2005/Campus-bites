# Requirements Traceability Matrix

**Source Document:** `Kuksi_Requirements_Handover.docx` (5 December 2026) — §§2–8  
**Status Legend:** `Done` · `Flagged / Unconfirmed (§11)`

---

## §2 Student Application

| Req ID | Requirement Bullet | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 2.1 | Registration and login: Students can register using their details and securely access their individual accounts. | `student-login.html`, `faculty-login.html`, `js/auth.js`, `functions/src/auth.js` (`completeRegistration`), `firestore.rules` | `tests/rules.test.js`, `functions/test/phase0.test.js`, `tests/e2e-phase0.js` | Done |
| 2.2 | Daily menu: Display food items, prices and availability. Authorised staff can update the menu and mark items as sold out or unavailable. (Extended for single-restaurant Kuksi: live `onSnapshot` menu, cart reconciliation & `MENU_CHANGED` guard, archive/restore, category CRUD, reorder, `expectedUpdatedAt` concurrency, plus Step 0 extras: photos, descriptions, IST schedule, `"Today's Special"`.) | `js/student.js`, `js/cart.js`, `js/orders.js`, `js/admin.js`, `js/owner.js`, `functions/src/menu.js`, `functions/src/menuSchedule.js`, `storage.rules`, `firestore.rules` | `functions/test/phase1.test.js`, `functions/test/phase2.test.js`, `functions/test/phase5-single-restaurant.test.js`, `tests/e2e-phase2.js` | Done |
| 2.3 | Ordering and payment: Select items, review total, pay through integrated gateway. Valid collection token generated only after successful payment confirmation. | `js/cart.js`, `js/orders.js`, `js/payment.js`, `functions/src/payments.js` (`createPaymentOrder`, `verifyPayment`, `razorpayWebhook`) | `functions/test/phase1.test.js`, `tests/e2e-phase1.js` | Done |
| 2.4 | Digital token: Generate unique token number or QR code linked to student's order and payment transaction. | `functions/src/payments.js`, `js/orders.js`, `js/student.js`, `tokens/{id}` | `functions/test/phase1.test.js`, `tests/e2e-phase1.js` | Done |
| 2.5 | Collection flow: Staff verify digital token at collection counter and issue physical paper token; student presents paper token at serving counter. | `js/admin.js`, `js/orders.js`, `functions/src/orders.js` (`verifyCollectionToken`), `dailyCounters` | `functions/test/phase2.test.js`, `tests/e2e-phase2.js` | Done |
| 2.6 | Order completion: After food handed over, staff mark order completed; digital token invalidated and removed from active tokens; completed orders stay in history; tokens not reusable. | `js/orders.js`, `js/student.js`, `js/admin.js`, `functions/src/orders.js` (`completeOrder`) | `tests/e2e-phase1.js`, `functions/test/phase2.test.js`, `tests/e2e-phase2.js` | Done |

---

## §3 Canteen Staff Module

| Req ID | Requirement Bullet | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 3.1 | Individual staff logins and role-based dashboard. | `admin-login.html`, `admin.html`, `js/auth.js`, `js/admin.js`, `functions/src/staff.js` (`createStaffAccount`, `updateStaffPermissions`) | `tests/rules.test.js`, `functions/test/phase0.test.js`, `functions/test/phase2.test.js`, `tests/e2e-phase2.js` | Done |
| 3.2 | Staff view orders, verify QR codes or token numbers, confirm collection and mark orders completed. | `js/admin.js`, `functions/src/orders.js` (`staffUpdateOrderStatus`, `verifyCollectionToken`, `completeOrder`) | `functions/test/phase2.test.js`, `tests/e2e-phase2.js` | Done |
| 3.3 | Authorised staff update daily menus and food availability. | `js/admin.js`, `functions/src/menu.js` | `functions/test/phase2.test.js`, `tests/e2e-phase2.js` | Done |
| 3.4 | Staff record incoming inventory and stock consumption, and view relevant stock records. | `js/admin.js`, `functions/src/inventory.js` | `functions/test/phase3.test.js`, `tests/e2e-phase3.js` | Done |

---

## §4 Inventory and Raw Material Management (Core Scope)

| Req ID | Requirement Bullet | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 4.1 | Incoming stock: record material name, quantity, unit, date/time, staff identity; owner views remotely. | `functions/src/inventory.js` (`recordStockReceived`), `js/admin.js`, `js/owner.js` | `functions/test/phase3.test.js`, `tests/e2e-phase3.js` | Done |
| 4.2 | Consumption: record quantity used, update remaining quantity (e.g., 1 kg − 250 g = 750 g). | `functions/src/inventory.js` (`recordStockConsumed`), `js/admin.js`, `js/utils.js` (`formatBaseQty`) | `functions/test/phase3.test.js`, `tests/e2e-phase3.js` | Done |
| 4.3 | Stock exhausted: mark item exhausted when available quantity reaches zero. | `functions/src/inventory.js` (`markStockExhausted`), `js/admin.js` | `functions/test/phase3.test.js`, `tests/e2e-phase3.js` | Done |
| 4.4 | Owner view: incoming stock, received, consumed, remaining, exhausted items, timestamps, staff identity, historical records. | `owner.html`, `js/owner.js`, `js/admin.js`, `firestore.rules` | `tests/rules.test.js`, `functions/test/phase3.test.js`, `tests/e2e-phase4.js` | Done |
| 4.5 | Auditability: preserve all previous records; receipt never deleted on exhaustion; record who/when; traceable corrections retaining original entry. | `inventoryLedger`, `firestore.rules`, `functions/src/inventory.js` (`recordStockCorrection`) | `tests/rules.test.js`, `functions/test/phase3.test.js`, `tests/e2e-phase3.js`, `tests/security-abuse.test.js` | Done |
| 4.6 | Subject to client confirmation: low-stock alerts and automatic quantity-based stock deduction. | `js/constants.js` (`FEATURES.lowStockAlerts`, `FEATURES.autoDeduction`), `docs/CLIENT_CONFIRMATIONS.md` | `functions/test/phase4.test.js` (`lowStockAlerts` toggle; `autoDeduction` unbuilt & documented) | Flagged / Unconfirmed (§11) |

---

## §5 Owner / Admin Dashboard

| Req ID | Requirement Bullet | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 5.1 | Manage student and staff accounts, menus, pricing, categories, archiving/restoring, item availability, live orders and order status for Kuksi. | `owner.html`, `js/owner.js`, `functions/src/staff.js`, `functions/src/menu.js`, `functions/src/orders.js` | `functions/test/phase0.test.js`, `functions/test/phase2.test.js`, `functions/test/phase4.test.js`, `functions/test/phase5-single-restaurant.test.js`, `tests/e2e-phase4.js` | Done |
| 5.2 | View payment and transaction history, token verification records, inventory receipts, consumption, current stock and inventory history. | `owner.html`, `js/owner.js`, `firestore.rules` | `tests/rules.test.js`, `functions/test/phase4.test.js`, `tests/e2e-phase4.js` | Done |
| 5.3 | Monitor staff activity and operational reports remotely. | `owner.html`, `js/owner.js`, `auditLogs`, `js/utils.js` (`downloadCSV`) | `functions/test/phase4.test.js`, `tests/e2e-phase4.js`, `tests/security-abuse.test.js` | Done |

---

## §6 Payments and Transactions

| Req ID | Requirement Bullet | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 6.1 | Integrate client-approved payment gateway; confirm payment status before generating collection token. | `js/payment.js`, `functions/src/payments.js`, `functions/src/razorpayClient.js` | `functions/test/phase1.test.js`, `tests/e2e-phase1.js` | Done |
| 6.2 | Store unique transaction reference per payment; failed/unconfirmed payments must not generate valid tokens. | `payments/{id}`, `paymentRefs/{id}`, `tokens/{id}`, `functions/src/payments.js` | `functions/test/phase1.test.js`, `tests/e2e-phase1.js`, `tests/security-abuse.test.js` | Done |
| 6.3 | Refund management per client-approved operating policy. | `config/refundPolicy`, `functions/src/refunds.js` (`cancelOrder`, `issueRefund`, `autoCancelStaleOrders`) | `functions/test/phase1.test.js`, `functions/test/phase4.test.js`, `tests/e2e-phase4.js` | Done (Default Policy Flagged) |

---

## §7 Technical Requirements

| Req ID | Requirement Bullet | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 7.1 | Android student app (web/PWA/Capacitor-ready per Step 0 #1) supported by secure backend and centralised online database. | `manifest.webmanifest`, `sw.js`, `functions/`, `firestore.rules` | `tests/e2e-phase1.js`, `docs/DECISIONS.md` | Done |
| 7.2 | Owner/admin and staff dashboards with role-based access controls. | `firestore.rules`, `functions/`, `admin.html`, `owner.html`, `js/owner.js` | `tests/rules.test.js`, `tests/security-abuse.test.js`, `functions/test/phase4.test.js` | Done |
| 7.3 | Real-time synchronisation of orders and inventory, payment gateway integration, QR/unique token generation. | `js/config.js`, `js/orders.js`, `js/student.js`, `js/admin.js`, `js/owner.js`, `functions/` | `functions/test/phase1.test.js`, `functions/test/phase2.test.js`, `functions/test/phase3.test.js` | Done |
| 7.4 | Cloud deployment (incl. Storage rules for menu photos), database backups, authentication and appropriate access controls. | `firebase.json`, `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `docs/DEPLOY.md` | `tests/rules.test.js`, `tests/security-abuse.test.js`, `tests/e2e-phase0.js`, `docs/DEPLOY.md` | Done |
| 7.5 | Consider iOS compatibility and future expansion; confirm whether iOS is included in initial release. | `css/global.css` (16px inputs), `docs/CLIENT_CONFIRMATIONS.md`, `docs/DECISIONS.md` | Mobile viewport & iOS Safari compatibility rules | Flagged / Unconfirmed (§11) |

---

## §8 User Roles

| Req ID | Role | Target File(s) | Verification / Test(s) | Status |
|---|---|---|---|---|
| 8.1 | Student (and Faculty equivalent): register/login, view menu, order, pay, view active tokens, order history. | `student.html`, `faculty.html`, `js/student.js`, `js/auth.js`, `firestore.rules` | `tests/rules.test.js`, `functions/test/phase1.test.js`, `tests/e2e-phase1.js` | Done |
| 8.2 | Canteen staff: process orders, verify tokens, confirm collection, update menus, record stock received/consumed. | `admin.html`, `js/admin.js`, `functions/`, `firestore.rules` | `tests/rules.test.js`, `functions/test/phase2.test.js`, `functions/test/phase3.test.js`, `tests/e2e-phase2.js`, `tests/e2e-phase3.js` | Done |
| 8.3 | Owner/administrator: monitor and manage orders, payments, inventory, staff, student accounts and reports. | `owner.html`, `js/owner.js`, `functions/`, `firestore.rules` | `tests/rules.test.js`, `functions/test/phase4.test.js`, `tests/e2e-phase4.js`, `tests/security-abuse.test.js` | Done |
