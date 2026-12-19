// ============================================================
//  Kuksi / CampusBites — js/data.js
//  Public outlet showcase metadata (for unauthenticated landing)
//  and pickup time-slot generator.
//  Seed data lives in scripts/seed-data.js (never seeded by client).
// ============================================================

const PUBLIC_OUTLETS = Object.freeze([
  {
    vendorId: "vendor_1",
    name: "Fano's Belur Iyengar's Bakery",
    type: "Bakery + Snacks + Beverages",
    emoji: "🍰",
    distance: "150m",
    prepTime: "10–15 min",
    coverColor: "#F4C430",
    logo: "images/logos/fanos_logo.jpg"
  },
  {
    vendorId: "vendor_2",
    name: "Kelvin Scale – Absolute Ice Cream",
    type: "Ice Cream + Desserts + Beverages + Pizza",
    emoji: "🍦",
    distance: "200m",
    prepTime: "5–10 min",
    coverColor: "#0B3C6D",
    logo: "images/logos/kelvinscale_logo.jpg"
  },
  {
    vendorId: "vendor_3",
    name: "Lassi Corner",
    type: "Beverages + Shakes + Street Food + Snacks",
    emoji: "🥤",
    distance: "100m",
    prepTime: "5–15 min",
    coverColor: "#2E7D32",
    logo: "images/logos/lassicorner_logo.jpg"
  },
  {
    vendorId: "vendor_4",
    name: "Chat Spot",
    type: "Street Food + Chaat + Snacks + Beverages",
    emoji: "🌮",
    distance: "180m",
    prepTime: "10–20 min",
    coverColor: "#B71C1C",
    logo: "images/logos/chatspot_logo.jpg"
  }
]);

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
