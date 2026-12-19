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

### 3. Full Emulator Suite (Auth + Firestore + Functions + Hosting)
```bash
npx firebase emulators:start --project campus-bites-492e5
```
In a second terminal, seed the emulator and create an initial owner account:
```bash
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 node scripts/seed.js
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
  OWNER_EMAIL=owner@kuksi.app OWNER_PASSWORD='Owner@1234' OWNER_NAME='Kuksi Owner' \
  node scripts/create-owner.js
```
Then open `http://127.0.0.1:5050` in your browser (`js/config.js` auto-connects to the local emulators on `localhost` / `127.0.0.1`).
