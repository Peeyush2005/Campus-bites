// ============================================================
//  Kuksi — scripts/seed-data.js
//  Single-restaurant seed metadata (no invented logo/address/hours)
//  and emulator-only SAMPLE menu items.
// ============================================================

const { RESTAURANT_ID, RESTAURANT_NAME } = require("../functions/src/constants");

const RESTAURANT_DOC = {
  vendorId: RESTAURANT_ID,
  name: RESTAURANT_NAME,
  type: "Restaurant",
  emoji: "🍽️",
  isOpen: true,
  reopenTime: null,
  closedReason: null,
  rating: 0,
  reviewCount: 0,
  cancellationRate: 0,
  orderCount: 0,
  missedOrdersCount: 0,
  prepTimeMin: 10,
  categories: []
};

const SAMPLE_CATEGORIES = [
  { id: "cat_sample_snacks", name: "SAMPLE – Snacks" },
  { id: "cat_sample_beverages", name: "SAMPLE – Beverages" }
];

const SAMPLE_MENU_ITEMS = [
  {
    id: "sample_item_001",
    vendorId: RESTAURANT_ID,
    name: "SAMPLE – Veg Puff",
    category: "SAMPLE – Snacks",
    price: 20,
    emoji: "🥐",
    prepTime: 8,
    available: true,
    archived: false,
    sortOrder: 0,
    description: "SAMPLE – Flaky baked puff pastry (emulator sample item).",
    photoUrl: null,
    photoPath: null,
    isSpecial: true,
    schedule: { enabled: false, startTime: "", endTime: "" },
    orderCount: 0,
    avgRating: 0
  },
  {
    id: "sample_item_002",
    vendorId: RESTAURANT_ID,
    name: "SAMPLE – Masala Chai",
    category: "SAMPLE – Beverages",
    price: 20,
    emoji: "☕",
    prepTime: 5,
    available: true,
    archived: false,
    sortOrder: 1,
    description: "SAMPLE – Spiced hot tea (emulator sample item).",
    photoUrl: null,
    photoPath: null,
    isSpecial: false,
    schedule: { enabled: false, startTime: "", endTime: "" },
    orderCount: 0,
    avgRating: 0
  },
  {
    id: "sample_item_003",
    vendorId: RESTAURANT_ID,
    name: "SAMPLE – Breakfast Poha",
    category: "SAMPLE – Snacks",
    price: 40,
    emoji: "🍲",
    prepTime: 10,
    available: true,
    archived: false,
    sortOrder: 2,
    description: "SAMPLE – Morning special poha (emulator sample item).",
    photoUrl: null,
    photoPath: null,
    isSpecial: false,
    schedule: { enabled: true, startTime: "07:00", endTime: "11:30" },
    orderCount: 0,
    avgRating: 0
  }
];

module.exports = {
  RESTAURANT_DOC,
  SAMPLE_CATEGORIES,
  SAMPLE_MENU_ITEMS
};
