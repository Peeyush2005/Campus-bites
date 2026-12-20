// ============================================================
//  Kuksi — js/data.js
//  Pickup time-slot generator.
//  Seed data lives in scripts/seed-data.js (never seeded by client).
// ============================================================

// ─── Time slot generator ───────────────────────────────────────
function generateTimeSlots() {
  const slots = [];
  const now = new Date();
  const start = new Date(now);
  start.setMinutes(start.getMinutes() < 30 ? 30 : 60, 0, 0);

  const end = new Date(now);
  end.setHours(21, 0, 0, 0);

  while (start <= end) {
    const h = start.getHours();
    const m = start.getMinutes();
    const ampm = h >= 12 ? "PM" : "AM";
    const h12 = h > 12 ? h - 12 : h === 0 ? 12 : h;
    slots.push(`${h12}:${String(m).padStart(2, "0")} ${ampm}`);
    start.setMinutes(start.getMinutes() + 30);
  }
  return slots;
}
