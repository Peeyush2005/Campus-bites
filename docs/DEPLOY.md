# Production Deployment & Operations Runbook

**Project:** `campus-bites-492e5` (Kuksi / CampusBites)  
**Region:** `asia-south1` (Cloud Functions v2 & Firestore)  
**CLI Verified Against:** `firebase-tools@16.0.1`

---

## 1. Prerequisites & Billing / Budget Alert

1. **Firebase Blaze Plan:** Cloud Functions v2, Cloud Scheduler (`autoCancelStaleOrders`), and Cloud Secret Manager require the **Blaze (pay-as-you-go)** plan.
2. **Budget Alert (Mandatory):**
   - Open Google Cloud Console → **Billing → Budgets & alerts** for project `campus-bites-492e5`.
   - Create a monthly budget (e.g., ₹2,000 / $25) with alert thresholds at **50%**, **90%**, and **100%** notifying the Founder, Managing Director, and Head Developer.
3. **Authenticate CLI & Install Dependencies:**
   ```bash
   firebase login
   firebase use campus-bites-492e5
   npm install
   npm --prefix functions install
   ```

---

## 2. Configure Secrets & Public Gateway Key

**Never commit secrets to git or place them in client JS.**

1. Set Razorpay secrets in Google Cloud Secret Manager via Firebase CLI:
   ```bash
   firebase functions:secrets:set RAZORPAY_KEY_SECRET
   firebase functions:secrets:set RAZORPAY_WEBHOOK_SECRET
   ```
2. Update the public Razorpay Key ID (`rzp_live_...` or `rzp_test_...`) in:
   - `js/config.js` (`RAZORPAY_KEY_ID`)
   - `functions/.env.campus-bites-492e5` (or parameter prompt during `firebase deploy` for `RAZORPAY_KEY_ID`)

---

## 3. Deploy Rules, Indexes, Functions & Hosting

1. Run the full automated test suite against the emulators before deploying:
   ```bash
   npm run test:phase4
   ```
2. Deploy Firestore rules, composite indexes, Cloud Functions, and Hosting:
   ```bash
   firebase deploy --only firestore:rules,firestore:indexes,functions,hosting
   ```
   *(Note: `firebase.json` `hosting.ignore` excludes `docs/**`, `functions/**`, `scripts/**`, `tests/**`, `*.md`, `*.docx`, `temp_docx.txt`, `firestore.*`, `package*.json`, `*.log`, and `emulator-data/**` from Hosting.)*

---

## 4. Configure Razorpay Webhook

1. In the Razorpay Dashboard → **Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL:** `https://asia-south1-campus-bites-492e5.cloudfunctions.net/razorpayWebhook`
   - **Secret:** exact value stored in `RAZORPAY_WEBHOOK_SECRET`
   - **Active Events:** `payment.captured`, `order.paid`, `payment.failed`

---

## 5. Initial Data Seeding, Owner Provisioning & Legacy Migration

Run these Admin SDK scripts with Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS` or `gcloud auth application-default login`):

1. **Seed vendors, menu items, and default config (`config/app`, `config/features`, `config/refundPolicy`):**
   ```bash
   node scripts/seed.js
   ```
2. **Provision the initial Owner account:**
   ```bash
   OWNER_EMAIL=owner@kuksi.app OWNER_PASSWORD='<strong-password>' OWNER_NAME='Kuksi Owner' \
     node scripts/create-owner.js
   ```
3. **Migrate any legacy production records (dry-run first):**
   ```bash
   node scripts/migrate-phase0.js --dry-run
   node scripts/migrate-phase0.js
   ```
   This strips any plaintext `password` fields from `users/*`, migrates `admin` → `staff`, disables legacy `*@campusbites.in` accounts whose credentials appeared in git history, syncs Auth custom claims, and migrates `pickedUp` → `completed`.
4. **Create Staff Accounts:** Sign in to `owner.html` as the Owner and create individual staff accounts (`createStaffAccount`) with assigned `vendorId` and `{ orders, menu, inventory }` permissions.

---

## 6. Firestore Backups & Point-in-Time Recovery (PITR)

Enable PITR, delete protection, and scheduled backups using the verified `firebase-tools@16.0.1` commands:

```bash
# Enable Point-in-Time Recovery (7-day window) and delete protection
firebase firestore:databases:update "(default)" \
  --point-in-time-recovery ENABLED \
  --delete-protection ENABLED

# Create daily backup schedule (14-day retention)
firebase firestore:backups:schedules:create \
  --recurrence DAILY \
  --retention 14d

# Create weekly backup schedule (90-day retention)
firebase firestore:backups:schedules:create \
  --recurrence WEEKLY \
  --day-of-week SUNDAY \
  --retention 90d
```

Verify schedules with:
```bash
firebase firestore:backups:schedules:list
```

---

## 7. Post-Deploy Verification & Rollback

1. **Smoke checks:**
   - Open `https://campus-bites-492e5.web.app` and verify `docs/DECISIONS.md` and `functions/src/index.js` are not served.
   - Sign in as Owner on `owner.html`, verify live orders/payments/tokens/inventory/audit logs load.
   - Place a ₹1 test order (or Razorpay test-mode order) as a student, verify webhook + `verifyPayment` issue exactly 1 token, verify token as staff, and complete order.
2. **Rollback Hosting:**
   ```bash
   firebase hosting:rollback
   ```
3. **Rollback Rules / Functions:** Check out the previous git tag/commit and re-run `firebase deploy --only firestore:rules,functions`.
