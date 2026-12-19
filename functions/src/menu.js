// ============================================================
//  Kuksi / CampusBites — functions/src/menu.js
//  Menu management with staff `menu` permission enforcement
//  and owner-only price edits (all changes audit-logged).
// ============================================================

const crypto = require("crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore } = require("firebase-admin/firestore");
const { ROLES } = require("./constants");
const { requireStaffOrOwner, writeAuditLog } = require("./audit");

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

    return { itemId, available };
  });
});

const staffUpsertMenuItem = onCall(async (request) => {
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const requestedVendorId =
    typeof request.data?.vendorId === "string" ? request.data.vendorId.trim() : "";
  const name = typeof request.data?.name === "string" ? request.data.name.trim().slice(0, 100) : "";
  const category =
    typeof request.data?.category === "string" ? request.data.category.trim().slice(0, 60) : "";
  const emoji =
    typeof request.data?.emoji === "string" && request.data.emoji.trim()
      ? request.data.emoji.trim().slice(0, 8)
      : "🍽️";
  const prepTime =
    request.data?.prepTime !== undefined ? Number(request.data.prepTime) : 10;
  const hasPriceField = request.data?.price !== undefined && request.data?.price !== null && request.data?.price !== "";
  const parsedPrice = hasPriceField ? Number(request.data.price) : null;
  const available =
    typeof request.data?.available === "boolean" ? request.data.available : true;

  if (!name || !category) {
    throw new HttpsError("invalid-argument", "Item name and category are required.");
  }
  if (!Number.isFinite(prepTime) || prepTime < 1 || prepTime > 180) {
    throw new HttpsError("invalid-argument", "prepTime must be between 1 and 180 minutes.");
  }
  if (hasPriceField && (!Number.isFinite(parsedPrice) || parsedPrice <= 0)) {
    throw new HttpsError("invalid-argument", "Price must be a positive number.");
  }

  const db = getFirestore();
  const now = new Date().toISOString();

  // Update existing item
  if (itemId) {
    const itemRef = db.collection("menuItems").doc(itemId);
    const initialSnap = await itemRef.get();
    if (!initialSnap.exists) {
      throw new HttpsError("not-found", "Menu item not found.");
    }
    const initialItem = initialSnap.data();
    const ctx = await requireStaffOrOwner(request, "menu", initialItem.vendorId);

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(itemRef);
      if (!snap.exists) {
        throw new HttpsError("not-found", "Menu item not found.");
      }
      const prev = snap.data();

      const priceChanged = hasPriceField && Number(parsedPrice) !== Number(prev.price);
      if (priceChanged && ctx.user.role !== ROLES.OWNER) {
        throw new HttpsError(
          "permission-denied",
          "Price edits are owner-only. Staff may update item details and availability."
        );
      }

      const nextPrice = priceChanged ? parsedPrice : prev.price;
      const updates = {
        name,
        category,
        emoji,
        prepTime,
        price: nextPrice,
        available,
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
            prepTime: prev.prepTime
          },
          after: {
            name,
            category,
            price: nextPrice,
            available,
            prepTime
          }
        },
        tx
      );

      return { itemId, ...prev, ...updates };
    });
  }

  // Create new item
  const ctx = await requireStaffOrOwner(request, "menu", requestedVendorId || null);
  const targetVendorId =
    ctx.user.role === ROLES.STAFF ? ctx.user.vendorId : requestedVendorId;

  if (!targetVendorId) {
    throw new HttpsError("invalid-argument", "vendorId is required.");
  }
  if (!hasPriceField) {
    throw new HttpsError("invalid-argument", "Price is required when adding a new menu item.");
  }

  const vendorSnap = await db.collection("vendors").doc(targetVendorId).get();
  if (!vendorSnap.exists) {
    throw new HttpsError("not-found", `Vendor '${targetVendorId}' does not exist.`);
  }

  const newId = `item_${crypto.randomBytes(5).toString("hex")}`;
  const newItem = {
    id: newId,
    vendorId: targetVendorId,
    name,
    category,
    price: parsedPrice,
    emoji,
    prepTime,
    available,
    orderCount: 0,
    avgRating: 0,
    createdAt: now,
    updatedAt: now
  };

  await db.runTransaction(async (tx) => {
    tx.set(db.collection("menuItems").doc(newId), newItem);
    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: targetVendorId,
        action: "menu.item_created",
        entity: "menuItems",
        entityId: newId,
        before: null,
        after: { name, category, price: parsedPrice, available }
      },
      tx
    );
  });

  return { itemId: newId, ...newItem };
});

const staffDeleteMenuItem = onCall(async (request) => {
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  if (!itemId) {
    throw new HttpsError("invalid-argument", "itemId is required.");
  }

  const db = getFirestore();
  const itemRef = db.collection("menuItems").doc(itemId);
  const initialSnap = await itemRef.get();
  if (!initialSnap.exists) {
    throw new HttpsError("not-found", "Menu item not found.");
  }
  const initialItem = initialSnap.data();

  const ctx = await requireStaffOrOwner(request, "menu", initialItem.vendorId);

  return db.runTransaction(async (tx) => {
    const snap = await tx.get(itemRef);
    if (!snap.exists) {
      throw new HttpsError("not-found", "Menu item not found.");
    }
    const prev = snap.data();
    tx.delete(itemRef);

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: ctx.user.name || null,
        vendorId: prev.vendorId,
        action: "menu.item_deleted",
        entity: "menuItems",
        entityId: itemId,
        before: { name: prev.name, category: prev.category, price: prev.price },
        after: null
      },
      tx
    );

    return { itemId, deleted: true };
  });
});

module.exports = {
  staffToggleMenuAvailability,
  staffUpsertMenuItem,
  staffDeleteMenuItem
};
