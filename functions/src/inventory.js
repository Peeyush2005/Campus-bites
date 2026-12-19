// ============================================================
//  Kuksi / CampusBites — functions/src/inventory.js
//  Core Inventory & Raw Material Management:
//   - Integer base-unit storage (g, ml, pcs) to prevent float drift
//   - Append-only inventoryLedger (never updated or deleted)
//   - Transactional receive, consume, exhaust (only at 0), and
//     traceable corrections linking to original entry
// ============================================================

const crypto = require("crypto");
const { onCall, HttpsError } = require("firebase-functions/v2/https");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const {
  ROLES,
  INVENTORY_STATUS,
  INVENTORY_LEDGER_TYPES,
  INVENTORY_UNITS,
  FEATURES
} = require("./constants");
const { requireStaffOrOwner, writeAuditLog } = require("./audit");

function toBaseUnits(qty, unit, { allowNegative = false } = {}) {
  const unitSpec = INVENTORY_UNITS[unit];
  if (!unitSpec) {
    throw new HttpsError(
      "invalid-argument",
      `Unsupported unit '${unit}'. Allowed units: ${Object.keys(INVENTORY_UNITS).join(", ")}.`
    );
  }
  const num = Number(qty);
  if (!Number.isFinite(num)) {
    throw new HttpsError("invalid-argument", "Quantity must be a valid number.");
  }
  if (!allowNegative && num <= 0) {
    throw new HttpsError("invalid-argument", "Quantity must be greater than zero.");
  }
  if (allowNegative && num === 0) {
    throw new HttpsError("invalid-argument", "Correction quantity cannot be zero.");
  }

  const scaled = num * unitSpec.factor;
  const rounded = Math.round(scaled);
  if (Math.abs(scaled - rounded) > 1e-6) {
    throw new HttpsError(
      "invalid-argument",
      `Quantity ${qty} ${unit} cannot be represented as an integer in base unit '${unitSpec.baseUnit}'.`
    );
  }
  if (rounded === 0) {
    throw new HttpsError("invalid-argument", "Quantity in base units cannot be zero.");
  }

  return {
    baseUnit: unitSpec.baseUnit,
    qtyBase: rounded
  };
}

async function getFeaturesConfig(db) {
  const snap = await db.collection("config").doc("features").get();
  if (snap.exists) {
    return { ...FEATURES, ...snap.data() };
  }
  return FEATURES;
}

const recordStockReceived = onCall(async (request) => {
  const requestedVendorId =
    typeof request.data?.vendorId === "string" ? request.data.vendorId.trim() : "";
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const rawName = typeof request.data?.name === "string" ? request.data.name.trim().slice(0, 100) : "";
  const unit = typeof request.data?.unit === "string" ? request.data.unit.trim() : "";
  const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 200) : "";

  const ctx = await requireStaffOrOwner(request, "inventory", requestedVendorId || null);
  const targetVendorId =
    ctx.user.role === ROLES.STAFF ? ctx.user.vendorId : requestedVendorId;

  if (!targetVendorId) {
    throw new HttpsError("invalid-argument", "vendorId is required.");
  }
  if (!itemId && !rawName) {
    throw new HttpsError("invalid-argument", "Material name or itemId is required.");
  }

  const { baseUnit, qtyBase } = toBaseUnits(request.data?.qty, unit, { allowNegative: false });

  let thresholdBase = null;
  if (
    request.data?.lowStockThreshold !== undefined &&
    request.data?.lowStockThreshold !== null &&
    request.data?.lowStockThreshold !== ""
  ) {
    const tUnit =
      typeof request.data?.lowStockThresholdUnit === "string" && request.data.lowStockThresholdUnit.trim()
        ? request.data.lowStockThresholdUnit.trim()
        : baseUnit;
    const converted = toBaseUnits(request.data.lowStockThreshold, tUnit, { allowNegative: false });
    if (converted.baseUnit !== baseUnit) {
      throw new HttpsError("invalid-argument", "Low-stock threshold unit must match item base unit.");
    }
    thresholdBase = converted.qtyBase;
  }

  const db = getFirestore();
  const vendorSnap = await db.collection("vendors").doc(targetVendorId).get();
  if (!vendorSnap.exists) {
    throw new HttpsError("not-found", `Vendor '${targetVendorId}' does not exist.`);
  }

  const now = new Date().toISOString();
  const staffName = ctx.user.name || ctx.user.email || ctx.uid;

  return db.runTransaction(async (tx) => {
    let itemRef = null;
    let itemSnap = null;

    if (itemId) {
      itemRef = db.collection("inventoryItems").doc(itemId);
      itemSnap = await tx.get(itemRef);
      if (!itemSnap.exists) {
        throw new HttpsError("not-found", "Inventory item not found.");
      }
    } else {
      const normalizedName = rawName.toLowerCase();
      const existingQuery = db
        .collection("inventoryItems")
        .where("vendorId", "==", targetVendorId)
        .where("normalizedName", "==", normalizedName)
        .limit(1);
      const qSnap = await tx.get(existingQuery);
      if (!qSnap.empty) {
        itemSnap = qSnap.docs[0];
        itemRef = itemSnap.ref;
      }
    }

    let finalItemId;
    let finalItemName;
    let prevQty = 0;
    let nextQty = qtyBase;
    let prevStatus = null;

    if (itemSnap && itemSnap.exists) {
      const existing = itemSnap.data();
      if (existing.vendorId !== targetVendorId) {
        throw new HttpsError("permission-denied", "Cross-vendor inventory access is forbidden.");
      }
      if (existing.baseUnit !== baseUnit) {
        throw new HttpsError(
          "invalid-argument",
          `Unit mismatch: '${existing.name}' is tracked in '${existing.baseUnit}', not '${baseUnit}'.`
        );
      }
      finalItemId = itemSnap.id;
      finalItemName = existing.name;
      prevQty = Number(existing.currentQty || 0);
      nextQty = prevQty + qtyBase;
      prevStatus = existing.status;

      const updates = {
        currentQty: nextQty,
        totalReceivedBase: Number(existing.totalReceivedBase || 0) + qtyBase,
        status: INVENTORY_STATUS.ACTIVE,
        lastUpdatedBy: ctx.uid,
        lastUpdatedByName: staffName,
        updatedAt: now
      };
      if (thresholdBase !== null) {
        updates.lowStockThreshold = thresholdBase;
      }
      tx.update(itemRef, updates);
    } else {
      finalItemId = `inv_${crypto.randomBytes(5).toString("hex")}`;
      finalItemName = rawName;
      itemRef = db.collection("inventoryItems").doc(finalItemId);

      tx.set(itemRef, {
        itemId: finalItemId,
        vendorId: targetVendorId,
        name: finalItemName,
        normalizedName: finalItemName.toLowerCase(),
        baseUnit,
        currentQty: nextQty,
        totalReceivedBase: qtyBase,
        totalConsumedBase: 0,
        netCorrectionBase: 0,
        status: INVENTORY_STATUS.ACTIVE,
        lowStockThreshold: thresholdBase,
        lastUpdatedBy: ctx.uid,
        lastUpdatedByName: staffName,
        createdAt: now,
        updatedAt: now
      });
    }

    const entryId = `led_${crypto.randomBytes(6).toString("hex")}`;
    const ledgerEntry = {
      entryId,
      vendorId: targetVendorId,
      itemId: finalItemId,
      itemName: finalItemName,
      baseUnit,
      type: INVENTORY_LEDGER_TYPES.RECEIVED,
      qty: Number(request.data.qty),
      unit,
      qtyBase,
      deltaBase: qtyBase,
      balanceAfterBase: nextQty,
      staffUid: ctx.uid,
      staffName,
      staffRole: ctx.user.role,
      note,
      correctsEntryId: null,
      createdAt: now,
      timestamp: FieldValue.serverTimestamp()
    };
    tx.set(db.collection("inventoryLedger").doc(entryId), ledgerEntry);

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: staffName,
        vendorId: targetVendorId,
        action: "inventory.received",
        entity: "inventoryItems",
        entityId: finalItemId,
        before: itemSnap && itemSnap.exists ? { currentQty: prevQty, status: prevStatus } : null,
        after: { currentQty: nextQty, status: INVENTORY_STATUS.ACTIVE, qtyBase, unit },
        metadata: { entryId, note }
      },
      tx
    );

    return {
      itemId: finalItemId,
      entryId,
      name: finalItemName,
      baseUnit,
      currentQty: nextQty,
      status: INVENTORY_STATUS.ACTIVE
    };
  });
});

const recordStockConsumed = onCall(async (request) => {
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const unit = typeof request.data?.unit === "string" ? request.data.unit.trim() : "";
  const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 200) : "";

  if (!itemId) {
    throw new HttpsError("invalid-argument", "itemId is required.");
  }

  const { baseUnit, qtyBase } = toBaseUnits(request.data?.qty, unit, { allowNegative: false });

  const db = getFirestore();
  const itemRef = db.collection("inventoryItems").doc(itemId);
  const initialSnap = await itemRef.get();
  if (!initialSnap.exists) {
    throw new HttpsError("not-found", "Inventory item not found.");
  }
  const initialItem = initialSnap.data();

  const ctx = await requireStaffOrOwner(request, "inventory", initialItem.vendorId);
  const features = await getFeaturesConfig(db);
  const now = new Date().toISOString();
  const staffName = ctx.user.name || ctx.user.email || ctx.uid;

  return db.runTransaction(async (tx) => {
    const itemSnap = await tx.get(itemRef);
    if (!itemSnap.exists) {
      throw new HttpsError("not-found", "Inventory item not found.");
    }
    const item = itemSnap.data();

    if (item.baseUnit !== baseUnit) {
      throw new HttpsError(
        "invalid-argument",
        `Unit mismatch: '${item.name}' is tracked in '${item.baseUnit}', not '${baseUnit}'.`
      );
    }

    const currentQty = Number(item.currentQty || 0);
    if (qtyBase > currentQty) {
      throw new HttpsError(
        "failed-precondition",
        `Insufficient stock for '${item.name}': requested ${qtyBase} ${item.baseUnit}, only ${currentQty} ${item.baseUnit} remaining.`
      );
    }

    if (features.partialConsumption === false && qtyBase < currentQty) {
      throw new HttpsError(
        "failed-precondition",
        "Partial stock consumption is disabled by configuration."
      );
    }

    const nextQty = currentQty - qtyBase;

    tx.update(itemRef, {
      currentQty: nextQty,
      totalConsumedBase: Number(item.totalConsumedBase || 0) + qtyBase,
      lastUpdatedBy: ctx.uid,
      lastUpdatedByName: staffName,
      updatedAt: now
    });

    const entryId = `led_${crypto.randomBytes(6).toString("hex")}`;
    tx.set(db.collection("inventoryLedger").doc(entryId), {
      entryId,
      vendorId: item.vendorId,
      itemId,
      itemName: item.name,
      baseUnit: item.baseUnit,
      type: INVENTORY_LEDGER_TYPES.CONSUMED,
      qty: Number(request.data.qty),
      unit,
      qtyBase,
      deltaBase: -qtyBase,
      balanceAfterBase: nextQty,
      staffUid: ctx.uid,
      staffName,
      staffRole: ctx.user.role,
      note,
      correctsEntryId: null,
      createdAt: now,
      timestamp: FieldValue.serverTimestamp()
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: staffName,
        vendorId: item.vendorId,
        action: "inventory.consumed",
        entity: "inventoryItems",
        entityId: itemId,
        before: { currentQty },
        after: { currentQty: nextQty, qtyBase, unit },
        metadata: { entryId, note }
      },
      tx
    );

    return {
      itemId,
      entryId,
      name: item.name,
      baseUnit: item.baseUnit,
      currentQty: nextQty,
      status: item.status
    };
  });
});

const markStockExhausted = onCall(async (request) => {
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const note = typeof request.data?.note === "string" ? request.data.note.trim().slice(0, 200) : "";

  if (!itemId) {
    throw new HttpsError("invalid-argument", "itemId is required.");
  }

  const db = getFirestore();
  const itemRef = db.collection("inventoryItems").doc(itemId);
  const initialSnap = await itemRef.get();
  if (!initialSnap.exists) {
    throw new HttpsError("not-found", "Inventory item not found.");
  }
  const initialItem = initialSnap.data();

  const ctx = await requireStaffOrOwner(request, "inventory", initialItem.vendorId);
  const now = new Date().toISOString();
  const staffName = ctx.user.name || ctx.user.email || ctx.uid;

  return db.runTransaction(async (tx) => {
    const itemSnap = await tx.get(itemRef);
    if (!itemSnap.exists) {
      throw new HttpsError("not-found", "Inventory item not found.");
    }
    const item = itemSnap.data();
    const currentQty = Number(item.currentQty || 0);

    if (currentQty !== 0) {
      throw new HttpsError(
        "failed-precondition",
        `Cannot mark '${item.name}' exhausted while ${currentQty} ${item.baseUnit} remains.`
      );
    }
    if (item.status === INVENTORY_STATUS.EXHAUSTED) {
      throw new HttpsError("failed-precondition", `'${item.name}' is already marked exhausted.`);
    }

    tx.update(itemRef, {
      status: INVENTORY_STATUS.EXHAUSTED,
      lastUpdatedBy: ctx.uid,
      lastUpdatedByName: staffName,
      updatedAt: now
    });

    const entryId = `led_${crypto.randomBytes(6).toString("hex")}`;
    tx.set(db.collection("inventoryLedger").doc(entryId), {
      entryId,
      vendorId: item.vendorId,
      itemId,
      itemName: item.name,
      baseUnit: item.baseUnit,
      type: INVENTORY_LEDGER_TYPES.EXHAUSTED,
      qty: 0,
      unit: item.baseUnit,
      qtyBase: 0,
      deltaBase: 0,
      balanceAfterBase: 0,
      staffUid: ctx.uid,
      staffName,
      staffRole: ctx.user.role,
      note: note || "Marked exhausted at zero remaining stock",
      correctsEntryId: null,
      createdAt: now,
      timestamp: FieldValue.serverTimestamp()
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: staffName,
        vendorId: item.vendorId,
        action: "inventory.exhausted",
        entity: "inventoryItems",
        entityId: itemId,
        before: { status: item.status, currentQty: 0 },
        after: { status: INVENTORY_STATUS.EXHAUSTED, currentQty: 0 },
        metadata: { entryId, note }
      },
      tx
    );

    return {
      itemId,
      entryId,
      status: INVENTORY_STATUS.EXHAUSTED,
      currentQty: 0
    };
  });
});

const recordStockCorrection = onCall(async (request) => {
  const itemId = typeof request.data?.itemId === "string" ? request.data.itemId.trim() : "";
  const correctsEntryId =
    typeof request.data?.correctsEntryId === "string" ? request.data.correctsEntryId.trim() : "";
  const unit = typeof request.data?.unit === "string" ? request.data.unit.trim() : "";
  const reason = typeof request.data?.reason === "string" ? request.data.reason.trim().slice(0, 240) : "";

  if (!itemId || !correctsEntryId) {
    throw new HttpsError("invalid-argument", "itemId and correctsEntryId are required.");
  }
  if (reason.length < 3) {
    throw new HttpsError("invalid-argument", "A mandatory correction reason (min 3 chars) is required.");
  }

  const { baseUnit, qtyBase: deltaBase } = toBaseUnits(request.data?.deltaQty, unit, {
    allowNegative: true
  });

  const db = getFirestore();
  const itemRef = db.collection("inventoryItems").doc(itemId);
  const initialSnap = await itemRef.get();
  if (!initialSnap.exists) {
    throw new HttpsError("not-found", "Inventory item not found.");
  }
  const initialItem = initialSnap.data();

  const ctx = await requireStaffOrOwner(request, "inventory", initialItem.vendorId);
  const features = await getFeaturesConfig(db);
  if (features.stockApproval === true && ctx.user.role !== ROLES.OWNER) {
    throw new HttpsError(
      "failed-precondition",
      "Stock corrections require owner approval when stockApproval is enabled."
    );
  }

  const now = new Date().toISOString();
  const staffName = ctx.user.name || ctx.user.email || ctx.uid;

  return db.runTransaction(async (tx) => {
    const itemSnap = await tx.get(itemRef);
    if (!itemSnap.exists) {
      throw new HttpsError("not-found", "Inventory item not found.");
    }
    const item = itemSnap.data();

    if (item.baseUnit !== baseUnit) {
      throw new HttpsError(
        "invalid-argument",
        `Unit mismatch: '${item.name}' is tracked in '${item.baseUnit}', not '${baseUnit}'.`
      );
    }

    const origRef = db.collection("inventoryLedger").doc(correctsEntryId);
    const origSnap = await tx.get(origRef);
    if (!origSnap.exists) {
      throw new HttpsError("not-found", "Original ledger entry to correct was not found.");
    }
    const orig = origSnap.data();
    if (orig.itemId !== itemId || orig.vendorId !== item.vendorId) {
      throw new HttpsError("invalid-argument", "Original ledger entry does not belong to this item.");
    }
    if (orig.type === INVENTORY_LEDGER_TYPES.EXHAUSTED) {
      throw new HttpsError(
        "invalid-argument",
        "Cannot correct an exhaustion status marker; correct a receipt or consumption entry instead."
      );
    }

    const currentQty = Number(item.currentQty || 0);
    const nextQty = currentQty + deltaBase;
    if (nextQty < 0) {
      throw new HttpsError(
        "failed-precondition",
        `Correction (${deltaBase} ${item.baseUnit}) would drive remaining stock negative (${nextQty}).`
      );
    }

    const nextStatus =
      nextQty > 0 && item.status === INVENTORY_STATUS.EXHAUSTED
        ? INVENTORY_STATUS.ACTIVE
        : item.status;

    tx.update(itemRef, {
      currentQty: nextQty,
      netCorrectionBase: Number(item.netCorrectionBase || 0) + deltaBase,
      status: nextStatus,
      lastUpdatedBy: ctx.uid,
      lastUpdatedByName: staffName,
      updatedAt: now
    });

    const entryId = `led_${crypto.randomBytes(6).toString("hex")}`;
    tx.set(db.collection("inventoryLedger").doc(entryId), {
      entryId,
      vendorId: item.vendorId,
      itemId,
      itemName: item.name,
      baseUnit: item.baseUnit,
      type: INVENTORY_LEDGER_TYPES.CORRECTION,
      qty: Number(request.data.deltaQty),
      unit,
      qtyBase: Math.abs(deltaBase),
      deltaBase,
      balanceAfterBase: nextQty,
      staffUid: ctx.uid,
      staffName,
      staffRole: ctx.user.role,
      note: reason,
      correctsEntryId,
      createdAt: now,
      timestamp: FieldValue.serverTimestamp()
    });

    await writeAuditLog(
      {
        actorUid: ctx.uid,
        actorRole: ctx.user.role,
        actorName: staffName,
        vendorId: item.vendorId,
        action: "inventory.correction",
        entity: "inventoryItems",
        entityId: itemId,
        before: { currentQty, status: item.status },
        after: { currentQty: nextQty, status: nextStatus, deltaBase, unit },
        metadata: { entryId, correctsEntryId, reason }
      },
      tx
    );

    return {
      itemId,
      entryId,
      correctsEntryId,
      deltaBase,
      currentQty: nextQty,
      status: nextStatus
    };
  });
});

module.exports = {
  toBaseUnits,
  recordStockReceived,
  recordStockConsumed,
  markStockExhausted,
  recordStockCorrection
};
