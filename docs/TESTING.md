# Testing & Emulator Guide

## Prerequisites
- Node.js 22+ (tested on local Node)
- Java 17+ (required by Firebase Firestore Emulator)
- Dependencies installed in both root and `functions/`:
  ```bash
  npm install
  npm --prefix functions install
  ```

## Running Automated Tests

### 1. Constants & Audit Unit Tests (no emulator required)
```bash
npm run test:constants
```

### 2. Firestore Security Rules Tests (with Firestore Emulator)
```bash
npm run test:rules:emu
```

### 3. Cloud Functions Unit/Emulator Tests (with Auth + Firestore Emulators)
```bash
npm run test:functions:emu
```
Includes Phases 0–4 plus `functions/test/phase5-single-restaurant.test.js` (vendor pinning, `MENU_CHANGED` integer-paise guard, IST scheduled availability, archive/restore, category CRUD, `expectedUpdatedAt` concurrency, audit logs, and idempotent migration script tests).

### 4. Phase 0 Live Emulator E2E Tests (Auth + Firestore + Functions + Hosting)
```bash
npm run test:e2e:phase0
```

### 5. Phase 1 Live Emulator E2E Tests (Auth + Firestore + Functions + Hosting)
```bash
npm run test:e2e:phase1
```

### 6. Phase 2 Live Emulator E2E Tests (Staff Operations + Token Verification)
```bash
npm run test:e2e:phase2
```

### 7. Phase 3 Live Emulator E2E Tests (Inventory Management)
```bash
npm run test:e2e:phase3
```

### 8. Security Abuse Pass (OWASP Role Escalation, IDOR, Replay, Tamper, Immutability)
```bash
npm run test:security:emu
```

### 9. Phase 4 Live Emulator E2E Tests (Owner Dashboard, Refunds & Reconciliation)
```bash
npm run test:e2e:phase4
```

### 10. Run Complete Phase 0–4 Gate Suite
```bash
npm run test:phase4
```

### 11. Full Emulator Suite (One-Command Local Run with Seeded Sample Data & Dev Accounts)
```bash
npm run dev
```
This starts Auth, Firestore, Functions, Hosting (and Storage if available), seeds `vendors/kuksi` + emulator-only `SAMPLE – ...` menu items (`scripts/seed.js --sample`), and provisions emulator-only Owner, Staff, and Student accounts, then prints the local URLs (`http://127.0.0.1:5050`) and credentials.

*(Or start raw emulators manually with `npm run emulators` and run `node scripts/seed.js --sample` + `scripts/create-owner.js` separately.)*

### Browser E2E Note
Playwright is not bundled in `package.json`. Install it separately if running automated browser checks for live price changes, sold-out/closed banners, and 375px mobile layouts.
