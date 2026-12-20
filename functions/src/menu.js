// ============================================================
//  Kuksi — functions/src/menu.js
//  Single-restaurant menu & category management:
//   - Owner: full control (add, edit, price, archive, restore,
//     reorder, category CRUD, photos, descriptions, schedules, specials)
//   - Staff (`menu` permission): availability toggle & non-price edits
//   - Concurrency guard via expectedUpdatedAt
//   - Never hard-deletes menu items (archive/restore only)
// ============================================================

const crypto = require("crypto");
const { onCall, onRequest, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");
const { ROLES, RESTAURANT_ID, MENU_LIMITS } = require("./constants");
const {
  requireRole,
  requireStaffOrOwner,
  resolvePinnedVendorId,
  writeAuditLog
} = require("./audit");
const { normalizeSchedule, isItemWithinSchedule } = require("./menuSchedule");

const ALLOWED_UPSERT_KEYS = new Set([
  "itemId",
  "vendorId",
  "name",
  "category",
  "price",
  "emoji",
  "prepTime",
  "available",
  "description",
  "photoUrl",
  "photoPath",
  "isSpecial",
  "schedule",
  "expectedUpdatedAt",
  "sortOrder"
]);

function assertNoUnknownKeys(data, allowedSet) {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new HttpsError("invalid-argument", "Request payload must be an object.");
  }
  for (const key of Object.keys(data)) {
    if (!allowedSet.has(key)) {
      throw new HttpsError("invalid-argument", `Unknown field '${key}' is not allowed.`);
    }
  }
}

function normalizeCategoriesList(rawCategories) {
  if (!Array.isArray(rawCategories)) return [];
  return rawCategories
    .map((c, idx) => {
      if (typeof c === "string") {
        const name = c.trim();
        return name ? { id: `cat_${idx + 1}`, name } : null;
      }
      if (c && typeof c === "object" && typeof c.name === "string" && c.name.trim()) {
        return {
          id: typeof c.id === "string" && c.id.trim() ? c.id.trim() : `cat_${idx + 1}`,
          name: c.name.trim()
        };
      }
      return null;
    })
    .filter(Boolean);
}

function validatePhotoUrl(rawUrl) {
  if (rawUrl === undefined || rawUrl === null || rawUrl === "") return null;
  if (typeof rawUrl !== "string") {
    throw new HttpsError("invalid-argument", "photoUrl must be a string.");
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 500) {
    throw new HttpsError("invalid-argument", "photoUrl exceeds maximum length.");
  }
  if (
    !trimmed.startsWith("https://") &&
    !trimmed.startsWith("http://127.0.0.1") &&
    !trimmed.startsWith("http://localhost")
  ) {
    throw new HttpsError("invalid-argument", "photoUrl must be an HTTPS or local emulator URL.");
  }
  return trimmed;
}

function validatePhotoPath(rawPath) {
  if (rawPath === undefined || rawPath === null || rawPath === "") return null;
  if (typeof rawPath !== "string") {
    throw new HttpsError("invalid-argument", "photoPath must be a string.");
  }
  const trimmed = rawPath.trim();
  if (trimmed.length > 200 || !trimmed.startsWith("menuItems/")) {
    throw new HttpsError("invalid-argument", "photoPath must be under menuItems/.");
  }
  return trimmed;
}

function validatePrice(rawPrice) {
  const price = Number(rawPrice);
  if (!Number.isFinite(price) || price <= 0 || price > MENU_LIMITS.MAX_PRICE_INR) {
    throw new HttpsError(
      "invalid-argument",
      `Price must be between ₹0.01 and ₹${MENU_LIMITS.MAX_PRICE_INR}.`
    );
  }
  const scaled = price * 100;
  if (Math.abs(scaled - Math.round(scaled)) > 1e-6) {
    throw new HttpsError("invalid-argument", "Price can have at most 2 decimal places.");
  }
  return Math.round(scaled) / 100;
}

const staffToggleMenuAvailability = onCall(async (request) => {
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const available = request.data?.available;

  if (!itemId || typeof available !== "boolean") {
    throw new HttpsError("invalid-argument", "itemId and boolean available are required.");
  }

  const db = getFirestore();
  const itemRef = db.collection("menuItems").doc(itemId);
  const initialSnap = await itemRef.get();
  if (!initialSnap.exists) {
    throw new HttpsError("not-found", "Menu item not found.");
  }
  const initialItem = initialSnap.data();

  const ctx = await requireStaffOrOwner(request, "menu", initialItem.vendorId);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(itemRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Menu item not found.");
    }
    const prev = snap.data();
    if (prev.archived === true) {
      throw new HttpsError("failed-precondition", "Archived items cannot be toggled; restore first.");
    }

    tx.update(itemRef, {
      available,
      updatedAt: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: prev.vendorId,
        action: "menu.availability_toggled",
        entity: "menuItems",
        entityId: itemId,
        before: { available: Boolean(prev.available), name: prev.name },
        after: { available, name: prev.name }
      },
      tx
    );

    return { itemId, available, updatedAt: now };
  });
});

const staffUpsertMenuItem = onCall(async (request) => {
  assertNoUnknownKeys(request.data, ALLOWED_UPSERT_KEYS);

  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const targetVendorId = resolvePinnedVendorId(request.data?.vendorId);
  const name =
    typeof request.data?.name === "string" ? request.data.name.trim() : "";
  const rawCategory =
    typeof request.data?.category === "string" ? request.data.category.trim() : "";
  const emoji =
    typeof request.data?.emoji === "string" && request.data.emoji.trim()
      ? request.data.emoji.trim()
      : "🍽️";
  const prepTime =
    request.data?.prepTime !== undefined ? Number(request.data.prepTime) : 10;
  const hasPriceField =
    request.data?.price !== undefined && request.data?.price !== null && request.data?.price !== "";
  const parsedPrice = hasPriceField ? validatePrice(request.data.price) : null;
  const available =
    typeof request.data?.available === "boolean" ? request.data.available : true;
  const description =
    typeof request.data?.description === "string" ? request.data.description.trim() : "";
  const isSpecial =
    typeof request.data?.isSpecial === "boolean" ? request.data.isSpecial : false;
  const hasPhotoUrl = Object.prototype.hasOwnProperty.call(request.data, "photoUrl");
  const hasPhotoPath = Object.prototype.hasOwnProperty.call(request.data, "photoPath");
  const photoUrl = hasPhotoUrl ? validatePhotoUrl(request.data.photoUrl) : undefined;
  const photoPath = hasPhotoPath ? validatePhotoPath(request.data.photoPath) : undefined;
  const hasSchedule = Object.prototype.hasOwnProperty.call(request.data, "schedule");
  const schedule = hasSchedule ? normalizeSchedule(request.data.schedule) : undefined;
  const hasSortOrder =
    request.data?.sortOrder !== undefined && request.data?.sortOrder !== null;
  const sortOrder = hasSortOrder ? Number(request.data.sortOrder) : null;

  if (!name || name.length > MENU_LIMITS.MAX_NAME_LEN) {
    throw new HttpsError(
      "invalid-argument",
      `Item name must be 1–${MENU_LIMITS.MAX_NAME_LEN} characters.`
    );
  }
  if (!rawCategory || rawCategory.length > MENU_LIMITS.MAX_CATEGORY_LEN) {
    throw new HttpsError(
      "invalid-argument",
      `Category must be 1–${MENU_LIMITS.MAX_CATEGORY_LEN} characters.`
    );
  }
  if (emoji.length > MENU_LIMITS.MAX_EMOJI_LEN) {
    throw new HttpsError("invalid-argument", "Emoji exceeds maximum length.");
  }
  if (description.length > MENU_LIMITS.MAX_DESC_LEN) {
    throw new HttpsError(
      "invalid-argument",
      `Description must be at most ${MENU_LIMITS.MAX_DESC_LEN} characters.`
    );
  }
  if (!Number.isInteger(prepTime) || prepTime < 1 || prepTime > MENU_LIMITS.MAX_PREP_MIN) {
    throw new HttpsError(
      "invalid-argument",
      `prepTime must be an integer between 1 and ${MENU_LIMITS.MAX_PREP_MIN} minutes.`
    );
  }
  if (hasSortOrder && (!Number.isInteger(sortOrder) || sortOrder < 0)) {
    throw new HttpsError("invalid-argument", "sortOrder must be a non-negative integer.");
  }

  const db = getFirestore();
  const now = new Date().toISOString();
  const vendorRef = db.collection("vendors").doc(targetVendorId);

  // Update existing item
  if (itemId) {
    const expectedUpdatedAt =
      typeof request.data?.expectedUpdatedAt === "string"
        ? request.data.expectedUpdatedAt.trim()
        : "";
    if (!expectedUpdatedAt) {
      throw new HttpsError(
        "invalid-argument",
        "expectedUpdatedAt is required when editing a menu item."
      );
    }

    const itemRef = db.collection("menuItems").doc(itemId);
    const initialSnap = await itemRef.get();
    if (!initialSnap.exists) {
      throw new HttpsError("not-found", "Menu item not found.");
    }
    const initialItem = initialSnap.data();
    const ctx = await requireStaffOrOwner(request, "menu", initialItem.vendorId);

    return db.runTransaction(async (tx) => {
      const [snap, vendorSnap] = await Promise.all([tx.get(itemRef), tx.get(vendorRef)]);
      if (!snap.exists) {
        throw new HttpsError("not-found", "Menu item not found.");
      }
      if (!vendorSnap.exists) {
        throw new HttpsError("not-found", `Restaurant '${targetVendorId}' not found.`);
      }
      const prev = snap.data();
      if (prev.archived === true) {
        throw new HttpsError("failed-precondition", "Archived items cannot be edited; restore first.");
      }
      if (prev.updatedAt !== expectedUpdatedAt) {
        throw new HttpsError(
          "failed-precondition",
          "This item was changed by someone else, reload."
        );
      }

      const categories = normalizeCategoriesList(vendorSnap.data().categories);
      const matchedCat = categories.find(
        (c) => c.name.toLowerCase() === rawCategory.toLowerCase() || c.id === rawCategory
      );
      if (!matchedCat) {
        throw new HttpsError(
          "invalid-argument",
          `Category '${rawCategory}' does not exist. Create the category first.`
        );
      }
      const resolvedCategory = matchedCat.name;

      const priceChanged = hasPriceField && Number(parsedPrice) !== Number(prev.price);
      if (priceChanged && ctx.user.role !== ROLES.OWNER) {
        throw new HttpsError(
          "permission-denied",
          "Price edits are owner-only. Staff may update item details and availability."
        );
      }
      if (hasSortOrder && sortOrder !== prev.sortOrder && ctx.user.role !== ROLES.OWNER) {
        throw new HttpsError("permission-denied", "Reordering menu items is owner-only.");
      }

      // Enforce unique name within category (case-insensitive) among non-archived items
      const dupSnap = await tx.get(
        db
          .collection("menuItems")
          .where("vendorId", "==", RESTAURANT_ID)
          .where("archived", "==", false)
          .where("category", "==", resolvedCategory)
      );
      const duplicate = dupSnap.docs.find(
        (d) =>
          d.id !== itemId &&
          String(d.data().name || "").trim().toLowerCase() === name.toLowerCase()
      );
      if (duplicate) {
        throw new HttpsError(
          "already-exists",
          `An item named '${name}' already exists in '${resolvedCategory}'.`
        );
      }

      const nextPrice = priceChanged ? parsedPrice : prev.price;
      const updates = {
        name,
        category: resolvedCategory,
        emoji,
        prepTime,
        price: nextPrice,
        available,
        description: Object.prototype.hasOwnProperty.call(request.data, "description")
          ? description
          : prev.description || "",
        isSpecial: Object.prototype.hasOwnProperty.call(request.data, "isSpecial")
          ? isSpecial
          : Boolean(prev.isSpecial),
        photoUrl: hasPhotoUrl ? photoUrl : prev.photoUrl || null,
        photoPath: hasPhotoPath ? photoPath : prev.photoPath || null,
        schedule: hasSchedule
          ? schedule
          : prev.schedule || { enabled: false, startTime: "", endTime: "" },
        sortOrder: hasSortOrder ? sortOrder : Number(prev.sortOrder ?? 0),
        updatedAt: now
      };

      tx.update(itemRef, updates);

      await writeAuditLog(
        {
          actorUid: ctx.uid,
          actorRole: ctx.user.role,
          actorName: ctx.user.name || null,
          vendorId: prev.vendorId,
          action: priceChanged ? "menu.price_updated" : "menu.item_updated",
          entity: "menuItems",
          entityId: itemId,
          before: {
            name: prev.name,
            category: prev.category,
            price: prev.price,
            available: prev.available,
            prepTime: prev.prepTime,
            isSpecial: Boolean(prev.isSpecial)
          },
          after: {
            name,
            category: resolvedCategory,
            price: nextPrice,
            available,
            prepTime,
            isSpecial: updates.isSpecial
          }
        },
        tx
      );

      return { itemId, ...prev, ...updates };
    });
  }

  // Create new item
  const ctx = await requireStaffOrOwner(request, "menu", targetVendorId);
  if (!hasPriceField) {
    throw new HttpsError("invalid-argument", "Price is required when adding a new menu item.");
  }
  if (hasSortOrder && ctx.user.role !== ROLES.OWNER) {
    throw new HttpsError("permission-denied", "Setting custom sortOrder is owner-only.");
  }

  const newId = `item_${crypto.randomBytes(5).toString("hex")}`;

  return db.runTransaction(async (tx) => {
    const vendorSnap = await tx.get(vendorRef);
    if (!vendorSnap.exists) {
      throw new HttpsError("not-found", `Restaurant '${targetVendorId}' does not exist.`);
    }

    const categories = normalizeCategoriesList(vendorSnap.data().categories);
    const matchedCat = categories.find(
      (c) => c.name.toLowerCase() === rawCategory.toLowerCase() || c.id === rawCategory
    );
    if (!matchedCat) {
      throw new HttpsError(
        "invalid-argument",
        `Category '${rawCategory}' does not exist. Create the category first.`
      );
    }
    const resolvedCategory = matchedCat.name;

    const activeSnap = await tx.get(
      db
        .collection("menuItems")
        .where("vendorId", "==", RESTAURANT_ID)
        .where("archived", "==", false)
    );

    const duplicate = activeSnap.docs.find(
      (d) =>
        d.data().category === resolvedCategory &&
        String(d.data().name || "").trim().toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      throw new HttpsError(
        "already-exists",
        `An item named '${name}' already exists in '${resolvedCategory}'.`
      );
    }

    const maxSort = activeSnap.docs.reduce(
      (max, d) => Math.max(max, Number(d.data().sortOrder ?? 0)),
      -1
    );

    const newItem = {
      id: newId,
      vendorId: RESTAURANT_ID,
      name,
      category: resolvedCategory,
      price: parsedPrice,
      emoji,
      prepTime,
      available,
      archived: false,
      sortOrder: hasSortOrder ? sortOrder : maxSort + 1,
      description,
      photoUrl: hasPhotoUrl ? photoUrl : null,
      photoPath: hasPhotoPath ? photoPath : null,
      isSpecial,
      schedule: hasSchedule ? schedule : { enabled: false, startTime: "", endTime: "" },
      orderCount: 0,
      avgRating: 0,
      createdAt: now,
      updatedAt: now
    };

    tx.set(db.collection("menuItems").doc(newId), newItem);
    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: RESTAURANT_ID,
        action: "menu.item_created",
        entity: "menuItems",
        entityId: newId,
        before: null,
        after: {
          name,
          category: resolvedCategory,
          price: parsedPrice,
          available,
          isSpecial
        }
      },
      tx
    );

    return { itemId: newId, ...newItem };
  });
});

const archiveMenuItem = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const expectedUpdatedAt =
    typeof request.data?.expectedUpdatedAt === "string"
      ? request.data.expectedUpdatedAt.trim()
      : "";

  if (!itemId) {
    throw new HttpsError("invalid-argument", "itemId is required.");
  }

  const db = getFirestore();
  const itemRef = db.collection("menuItems").doc(itemId);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(itemRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Menu item not found.");
    }
    const prev = snap.data();
    if (prev.vendorId !== RESTAURANT_ID) {
      throw new HttpsError("permission-denied", "Cannot archive legacy outlet item.");
    }
    if (expectedUpdatedAt && prev.updatedAt !== expectedUpdatedAt) {
      throw new HttpsError(
        "failed-precondition",
        "This item was changed by someone else, reload."
      );
    }
    if (prev.archived === true) {
      return { itemId, archived: true, updatedAt: prev.updatedAt };
    }

    tx.update(itemRef, {
      archived: true,
      available: false,
      archivedAt: now,
      archivedBy: ctx.uid,
      updatedAt: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: RESTAURANT_ID,
        action: "menu.item_archived",
        entity: "menuItems",
        entityId: itemId,
        before: { name: prev.name, archived: false, available: prev.available },
        after: { name: prev.name, archived: true, available: false }
      },
      tx
    );

    return { itemId, archived: true, updatedAt: now };
  });
});

const restoreMenuItem = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const expectedUpdatedAt =
    typeof request.data?.expectedUpdatedAt === "string"
      ? request.data.expectedUpdatedAt.trim()
      : "";

  if (!itemId) {
    throw new HttpsError("invalid-argument", "itemId is required.");
  }

  const db = getFirestore();
  const itemRef = db.collection("menuItems").doc(itemId);
  const vendorRef = db.collection("vendors").doc(RESTAURANT_ID);
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const [snap, vendorSnap] = await Promise.all([tx.get(itemRef), tx.get(vendorRef)]);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Menu item not found.");
    }
    const prev = snap.data();
    if (prev.vendorId !== RESTAURANT_ID) {
      throw new HttpsError("permission-denied", "Cannot restore legacy outlet item.");
    }
    if (expectedUpdatedAt && prev.updatedAt !== expectedUpdatedAt) {
      throw new HttpsError(
        "failed-precondition",
        "This item was changed by someone else, reload."
      );
    }
    if (prev.archived !== true) {
      return { itemId, archived: false, updatedAt: prev.updatedAt };
    }

    const categories = normalizeCategoriesList(vendorSnap.data()?.categories);
    const catExists = categories.some((c) => c.name === prev.category);
    if (!catExists) {
      throw new HttpsError(
        "failed-precondition",
        `Category '${prev.category}' no longer exists. Re-create it before restoring.`
      );
    }

    const dupSnap = await tx.get(
      db
        .collection("menuItems")
        .where("vendorId", "==", RESTAURANT_ID)
        .where("archived", "==", false)
        .where("category", "==", prev.category)
    );
    const duplicate = dupSnap.docs.find(
      (d) =>
        d.id !== itemId &&
        String(d.data().name || "").trim().toLowerCase() ===
          String(prev.name || "").trim().toLowerCase()
    );
    if (duplicate) {
      throw new HttpsError(
        "already-exists",
        `An active item named '${prev.name}' already exists in '${prev.category}'.`
      );
    }

    tx.update(itemRef, {
      archived: false,
      restoredAt: now,
      restoredBy: ctx.uid,
      updatedAt: now
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: RESTAURANT_ID,
        action: "menu.item_restored",
        entity: "menuItems",
        entityId: itemId,
        before: { name: prev.name, archived: true },
        after: { name: prev.name, archived: false }
      },
      tx
    );

    return { itemId, archived: false, updatedAt: now };
  });
});

const reorderMenuItems = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);
  const orderedIds = Array.isArray(request.data?.orderedIds)
    ? request.data.orderedIds.map((id) => String(id || "").trim()).filter(Boolean)
    : [];

  if (orderedIds.length === 0 || orderedIds.length > 450) {
    throw new HttpsError("invalid-argument", "orderedIds must contain 1–450 item IDs.");
  }
  if (new Set(orderedIds).size !== orderedIds.length) {
    throw new HttpsError("invalid-argument", "orderedIds must not contain duplicates.");
  }

  const db = getFirestore();
  const refs = orderedIds.map((id) => db.collection("menuItems").doc(id));
  const now = new Date().toISOString();

  return db.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...refs);
    for (let i = 0; i < snaps.length; i++) {
      const snap = snaps[i];
      if (!snap.exists) {
        throw new HttpsError("not-found", `Menu item '${orderedIds[i]}' not found.`);
      }
      if (snap.data().vendorId !== RESTAURANT_ID) {
        throw new HttpsError("permission-denied", "Cannot reorder legacy outlet items.");
      }
    }

    for (let i = 0; i < refs.length; i++) {
      tx.update(refs[i], { sortOrder: i, updatedAt: now });
    }

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: RESTAURANT_ID,
        action: "menu.reordered",
        entity: "menuItems",
        entityId: RESTAURANT_ID,
        before: null,
        after: { count: orderedIds.length, orderedIds: orderedIds.slice(0, 25) }
      },
      tx
    );

    return { updated: orderedIds.length };
  });
});

const manageMenuCategory = onCall(async (request) => {
  const ctx = await requireRole(request, [ROLES.OWNER]);
  const action = typeof request.data?.action === "string" ? request.data.action.trim() : "";
  const categoryId =
    typeof request.data?.categoryId === "string" ? request.data.categoryId.trim() : "";
  const name = typeof request.data?.name === "string" ? request.data.name.trim() : "";
  const orderedCategoryIds = Array.isArray(request.data?.orderedCategoryIds)
    ? request.data.orderedCategoryIds.map((id) => String(id || "").trim()).filter(Boolean)
    : [];

  if (!["add", "rename", "reorder", "remove"].includes(action)) {
    throw new HttpsError("invalid-argument", "action must be add, rename, reorder, or remove.");
  }

  const db = getFirestore();
  const vendorRef = db.collection("vendors").doc(RESTAURANT_ID);
  const now = new Date().toISOString();

  if (action === "add") {
    if (!name || name.length > MENU_LIMITS.MAX_CATEGORY_LEN) {
      throw new HttpsError(
        "invalid-argument",
        `Category name must be 1–${MENU_LIMITS.MAX_CATEGORY_LEN} characters.`
      );
    }
    return db.runTransaction(async (tx) => {
      const vendorSnap = await tx.get(vendorRef);
      if (!vendorSnap.exists) {
        throw new HttpsError("not-found", "Restaurant document not found.");
      }
      const categories = normalizeCategoriesList(vendorSnap.data().categories);
      if (categories.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        throw new HttpsError("already-exists", `Category '${name}' already exists.`);
      }
      const newCat = { id: `cat_${crypto.randomBytes(4).toString("hex")}`, name };
      const nextCategories = [...categories, newCat];
      tx.update(vendorRef, { categories: nextCategories, lastUpdated: now });

      await writeAuditLog(
        {
          actorUid: ctx.uid,
          actorRole: ctx.user.role,
          actorName: ctx.user.name || null,
          vendorId: RESTAURANT_ID,
          action: "menu.category_added",
          entity: "vendors",
          entityId: RESTAURANT_ID,
          before: { categories },
          after: { categories: nextCategories }
        },
        tx
      );
      return { category: newCat, categories: nextCategories };
    });
  }

  if (action === "rename") {
    if (!categoryId || !name || name.length > MENU_LIMITS.MAX_CATEGORY_LEN) {
      throw new HttpsError("invalid-argument", "categoryId and valid new name are required.");
    }
    return db.runTransaction(async (tx) => {
      const vendorSnap = await tx.get(vendorRef);
      if (!vendorSnap.exists) {
        throw new HttpsError("not-found", "Restaurant document not found.");
      }
      const categories = normalizeCategoriesList(vendorSnap.data().categories);
      const idx = categories.findIndex((c) => c.id === categoryId);
      if (idx === -1) {
        throw new HttpsError("not-found", "Category not found.");
      }
      const oldName = categories[idx].name;
      if (
        categories.some(
          (c) => c.id !== categoryId && c.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        throw new HttpsError("already-exists", `Category '${name}' already exists.`);
      }

      const itemsSnap = await tx.get(
        db
          .collection("menuItems")
          .where("vendorId", "==", RESTAURANT_ID)
          .where("category", "==", oldName)
      );
      if (itemsSnap.size > 450) {
        throw new HttpsError(
          "failed-precondition",
          "Category has more than 450 items; split before renaming."
        );
      }

      const nextCategories = categories.map((c) =>
        c.id === categoryId ? { ...c, name } : c
      );
      tx.update(vendorRef, { categories: nextCategories, lastUpdated: now });
      itemsSnap.docs.forEach((doc) => {
        tx.update(doc.ref, { category: name, updatedAt: now });
      });

      await writeAuditLog(
        {
          actorUid: ctx.uid,
          actorRole: ctx.user.role,
          actorName: ctx.user.name || null,
          vendorId: RESTAURANT_ID,
          action: "menu.category_renamed",
          entity: "vendors",
          entityId: RESTAURANT_ID,
          before: { categoryId, name: oldName },
          after: { categoryId, name, updatedItems: itemsSnap.size }
        },
        tx
      );

      return { categoryId, oldName, name, updatedItems: itemsSnap.size, categories: nextCategories };
    });
  }

  if (action === "reorder") {
    return db.runTransaction(async (tx) => {
      const vendorSnap = await tx.get(vendorRef);
      if (!vendorSnap.exists) {
        throw new HttpsError("not-found", "Restaurant document not found.");
      }
      const categories = normalizeCategoriesList(vendorSnap.data().categories);
      if (
        orderedCategoryIds.length !== categories.length ||
        new Set(orderedCategoryIds).size !== categories.length
      ) {
        throw new HttpsError(
          "invalid-argument",
          "orderedCategoryIds must include every existing category exactly once."
        );
      }
      const byId = new Map(categories.map((c) => [c.id, c]));
      const nextCategories = orderedCategoryIds.map((id) => {
        const found = byId.get(id);
        if (!found) throw new HttpsError("not-found", `Category '${id}' not found.`);
        return found;
      });

      tx.update(vendorRef, { categories: nextCategories, lastUpdated: now });
      await writeAuditLog(
        {
          actorUid: ctx.uid,
          actorRole: ctx.user.role,
          actorName: ctx.user.name || null,
          vendorId: RESTAURANT_ID,
          action: "menu.category_reordered",
          entity: "vendors",
          entityId: RESTAURANT_ID,
          before: { categories },
          after: { categories: nextCategories }
        },
        tx
      );
      return { categories: nextCategories };
    });
  }

  // action === "remove"
  if (!categoryId) {
    throw new HttpsError("invalid-argument", "categoryId is required.");
  }
  return db.runTransaction(async (tx) => {
    const vendorSnap = await tx.get(vendorRef);
    if (!vendorSnap.exists) {
      throw new HttpsError("not-found", "Restaurant document not found.");
    }
    const categories = normalizeCategoriesList(vendorSnap.data().categories);
    const target = categories.find((c) => c.id === categoryId);
    if (!target) {
      throw new HttpsError("not-found", "Category not found.");
    }

    const activeInCat = await tx.get(
      db
        .collection("menuItems")
        .where("vendorId", "==", RESTAURANT_ID)
        .where("archived", "==", false)
        .where("category", "==", target.name)
        .limit(1)
    );
    if (!activeInCat.empty) {
      throw new HttpsError(
        "failed-precondition",
        `Cannot remove category '${target.name}' while active items belong to it.`
      );
    }

    const nextCategories = categories.filter((c) => c.id !== categoryId);
    tx.update(vendorRef, { categories: nextCategories, lastUpdated: now });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: RESTAURANT_ID,
        action: "menu.category_removed",
        entity: "vendors",
        entityId: RESTAURANT_ID,
        before: { category: target },
        after: { categories: nextCategories }
      },
      tx
    );
    return { removed: target, categories: nextCategories };
  });
});

const getPublicMenuPreview = onRequest({ cors: true }, async (req, res) => {
  if (req.method !== "GET") {
    res.status(405).json({ error: "Method not allowed" });
    return;
  }
  try {
    const db = getFirestore();
    const [vendorSnap, itemsSnap] = await Promise.all([
      db.collection("vendors").doc(RESTAURANT_ID).get(),
      db
        .collection("menuItems")
        .where("vendorId", "==", RESTAURANT_ID)
        .where("archived", "==", false)
        .orderBy("sortOrder", "asc")
        .get()
    ]);

    const vendor = vendorSnap.exists ? vendorSnap.data() : null;
    const nowDate = new Date();
    const items = itemsSnap.docs
      .map((d) => d.data())
      .filter((item) => item.available === true && isItemWithinSchedule(item, nowDate))
      .slice(0, 12)
      .map((item) => ({
        id: item.id,
        name: item.name,
        category: item.category,
        price: item.price,
        emoji: item.emoji || "🍽️",
        description: item.description || "",
        photoUrl: item.photoUrl || null,
        isSpecial: Boolean(item.isSpecial)
      }));

    res.status(200).json({
      restaurant: vendor
        ? {
            name: vendor.name || "Kuksi",
            isOpen: Boolean(vendor.isOpen),
            categories: normalizeCategoriesList(vendor.categories)
          }
        : { name: "Kuksi", isOpen: false, categories: [] },
      items
    });
  } catch (err) {
    res.status(500).json({ error: "Failed to load menu preview" });
  }
});

module.exports = {
  staffToggleMenuAvailability,
  staffUpsertMenuItem,
  archiveMenuItem,
  restoreMenuItem,
  reorderMenuItems,
  manageMenuCategory,
  getPublicMenuPreview
};
