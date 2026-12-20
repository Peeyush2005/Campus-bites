// ============================================================
//  Kuksi — functions/src/menuSchedule.js
//  Scheduled availability validation & IST window evaluation.
// ============================================================

const { HttpsError } = require("firebase-functions/v2/https");

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parseTimeMinutes(hhmm) {
  if (typeof hhmm !== "string") return null;
  const m = TIME_RE.exec(hhmm.trim());
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function normalizeSchedule(raw) {
  if (raw === undefined || raw === null) {
    return { enabled: false, startTime: "", endTime: "" };
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "schedule must be an object.");
  }
  const enabled = Boolean(raw.enabled === true);
  if (!enabled) {
    return { enabled: false, startTime: "", endTime: "" };
  }
  const startTime = typeof raw.startTime === "string" ? raw.startTime.trim() : "";
  const endTime = typeof raw.endTime === "string" ? raw.endTime.trim() : "";
  const startMin = parseTimeMinutes(startTime);
  const endMin = parseTimeMinutes(endTime);
  if (startMin === null || endMin === null) {
    throw new HttpsError(
      "invalid-argument",
      "Scheduled availability requires valid HH:MM startTime and endTime."
    );
  }
  if (startMin === endMin) {
    throw new HttpsError(
      "invalid-argument",
      "Scheduled startTime and endTime cannot be identical."
    );
  }
  return { enabled: true, startTime, endTime };
}

function getIstMinutesOfDay(nowDate = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false
  }).formatToParts(nowDate);
  const hh = Number(parts.find((p) => p.type === "hour")?.value || 0) % 24;
  const mm = Number(parts.find((p) => p.type === "minute")?.value || 0);
  return hh * 60 + mm;
}

function isItemWithinSchedule(item, nowDate = new Date()) {
  const sched = item?.schedule;
  if (!sched || sched.enabled !== true) return true;
  const startMin = parseTimeMinutes(sched.startTime);
  const endMin = parseTimeMinutes(sched.endTime);
  if (startMin === null || endMin === null) return true;
  const nowMin = getIstMinutesOfDay(nowDate);
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin <= endMin;
  }
  return nowMin >= startMin || nowMin <= endMin;
}

module.exports = {
  normalizeSchedule,
  isItemWithinSchedule,
  getIstMinutesOfDay,
  parseTimeMinutes
};
