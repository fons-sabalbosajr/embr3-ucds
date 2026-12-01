// ---------------------------------------------------------------------------
// "Total no. of days" between two dates, as the year container's data
// references say (Universe Central DB › Settings › Data references,
// 1 Dec 2026).
//
// The Monitoring Plan workbook's own rule is the default:
//   NETWORKDAYS(start, end, Holiday_Dates) − (start = end ? 0 : 1), at least 1
// — both dates counted, Saturdays, Sundays and every listed holiday and
// suspension skipped, less one unless it is the same day. The settings can
// count weekends, leave a kind of holiday in, count a local holiday only for
// a record in that place, or count inclusively.
// ---------------------------------------------------------------------------

export const DEFAULT_DAY_COUNT = Object.freeze({
  weekends: true,
  regular: true,
  special: true,
  working: true,
  local: "all",
  suspension: true,
  rule: "workbook",
});

const DAY_MS = 86400000;

/** A date-ish value (Date, dayjs, "MM/DD/YYYY", "YYYY-MM-DD") as a UTC midnight timestamp, or null. */
export function dayStamp(v) {
  if (v == null || v === "") return null;
  if (typeof v === "object" && typeof v.toDate === "function") v = v.toDate(); // dayjs
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : Date.UTC(v.getFullYear(), v.getMonth(), v.getDate());
  const s = String(v).trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return Date.UTC(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[1] - 1, +m[2]);
  return null;
}

const isoOf = (stamp) => new Date(stamp).toISOString().slice(0, 10);
const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .replace(/^city of\s+/, "")
    .trim();

/** Does a local holiday's location ("Entire Province of Pampanga and City of Angeles") take in this place? */
export function placeMatches(location, place) {
  const where = norm(location);
  if (!where) return true;
  const { city, province } = place || {};
  return [city, province].map(norm).some((p) => p && where.includes(p));
}

/** The dates (YYYY-MM-DD) not counted for a place, under these rules. */
export function closedDays(holidays, rules = DEFAULT_DAY_COUNT, place) {
  const out = new Set();
  for (const h of holidays || []) {
    if (h.kind === "local") {
      if (rules.local === "none") continue;
      if (rules.local === "place" && !placeMatches(h.location, place)) continue;
    } else if (rules[h.kind] === false) continue;
    out.add(h.date);
  }
  return out;
}

/**
 * Working days from `start` to `end` under the rules: a number, or null when
 * either date is missing or the end is before the start. `closed` is the set
 * closedDays() gives (worked out once per record, not per count).
 */
export function countWorkDays(start, end, { rules = DEFAULT_DAY_COUNT, closed = new Set() } = {}) {
  const a = dayStamp(start);
  const b = dayStamp(end);
  if (a == null || b == null || b < a) return null;
  let n = 0;
  for (let t = a; t <= b; t += DAY_MS) {
    const dow = new Date(t).getUTCDay();
    if (rules.weekends !== false && (dow === 0 || dow === 6)) continue;
    if (closed.has(isoOf(t))) continue;
    n += 1;
  }
  if (rules.rule === "inclusive") return Math.max(1, n);
  return Math.max(1, n - (a === b ? 0 : 1));
}

/** "1 day", "12 days" — the register's way of writing a count. */
export const daysText = (n) => (n == null ? "" : `${n} ${n === 1 ? "day" : "days"}`);
