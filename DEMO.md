# Kuksi — Vercel Client Demo (`demo/vercel-simulation`)

This branch runs **Kuksi** as a self-contained static simulation hosted on **Vercel** — **no Firebase project, no Blaze billing, no Render backend, and no real Razorpay payments required.**

The real Firebase production codebase remains untouched on branch `feature/single-restaurant`.

## How It Works
- `js/demo-backend.js` replaces Firebase Auth, Firestore, Storage, and Cloud Functions with `localStorage` + `BroadcastChannel` (`kuksi_demo_sync_v1`).
- Open **Student** in Tab 1 and **Owner / Staff** in Tab 2 in the same browser: price changes, sold-out toggles, open/closed toggles, new orders, tokens, and inventory update **live across tabs**.
- All seeded items are clearly labelled **`SAMPLE – ...`**.
- Clicking **Reset Demo** in the top demo bar restores the default sample state.

## Deploy to Vercel (2 minutes)

1. Push this branch to GitHub:
   ```bash
   git push -u origin demo/vercel-simulation
   ```
2. On [vercel.com](https://vercel.com), click **Add New → Project**, select `Peeyush2005/Campus-bites`, and set:
   - **Branch:** `demo/vercel-simulation`
   - **Framework Preset:** `Other`
   - **Build Command:** *(leave empty)*
   - **Output Directory:** `.`
3. Click **Deploy**. (`.vercelignore` ensures only static frontend files are uploaded.)

*(Alternatively, with the Vercel CLI: `npx vercel --prod` from this branch.)*

## Suggested 3-Minute Client Pitch Flow
1. Open the Vercel URL → show the **Kuksi** landing page with **Today's Menu** preview.
2. Open **Student** in Tab 1 (one-click button in the top demo bar) and **Owner** in Tab 2.
3. In Tab 1, add `SAMPLE – Veg Puff (₹19.99)` to cart.
4. In Tab 2 (Owner → **Menu Manager**), change its price from `₹19.99` to `₹25` — switch to Tab 1 to show the live **"Price changed: ₹19.99 → ₹25"** warning requiring confirmation before paying.
5. Confirm the updated price, place the order with the **Simulated Payment Modal**, and show the 6-digit digital token + QR code.
6. Switch to **Staff** (top demo bar) → advance order `Accepted → Preparing → Ready` → **Verify Token** → show the generated **Paper Token #** slip → **Mark Completed**.
7. Show **Inventory**, **Payments & Refunds**, and **Categories / Archive / Restore** in **Owner Console**.
8. Click **Reset Demo** anytime to start fresh.

## Limitations (Honest Demo Notes)
- Data lives in the visitor's own browser (`localStorage`), so state is shared **across tabs in the same browser**, not across two separate devices (e.g., phone + laptop).
- Demo photo uploads are limited to ~1.5 MB (`FileReader` data URLs) due to browser storage limits.
- Real Firebase Auth, Razorpay Checkout, webhooks, and multi-device sync are on branch `feature/single-restaurant`.
