const { connectToMongo, getDb } = require('../../../config/db');
const { badRequest, notFoundError } = require('../../../shared/middleware/errorHandler');
const shortCache = require('../../../shared/services/shortCache');
const schema = require('./schema');

// ---------------------------------------------------------------------------
// The Legal Docket's storage (3 Dec 2026).
//
//   legal-cases      one document per case: its year, province, docket number
//                    and the fields of schema.js, flat
//   legal-case-log   every change to a case — who, when, each field before
//                    and after — for the case's history and the Activity log
//   legal-years      the docket's year containers (2026 first)
//   legal-settings   the lists the dropdowns offer, and the docket's rules
//   legal-checks     VERA's check of a year's docket, the latest per year
//
// Year containers are the docket's own, apart from the Universe Central DB's:
// a legal clerk is not asked to pick a register year, and the year is in the
// page's address (/e-universe/legal/2026/…).
// ---------------------------------------------------------------------------

const CASES = 'legal-cases';
const LOG = 'legal-case-log';
const YEARS = 'legal-years';
const SETTINGS = 'legal-settings';
const CHECKS = 'legal-checks';

const cases = () => getDb().collection(CASES);
const log = () => getDb().collection(LOG);
const years = () => getDb().collection(YEARS);

// Answers worked out from the docket are kept for a while (shortCache): the
// tables and the dashboard read every case of the year, and the Monitoring
// Plan's NOV tags a whole province. Every write to the docket, its matches or
// its settings calls changed(), so nobody is shown what an edit replaced.
const CACHE = 'legal:docket:';
// Starts as the register's own answers do (ucdsController REGISTER_CACHE), so
// an edit to the register clears it as well.
const NOV_CACHE = 'ucds:register-nov:';
const CACHE_TTL_MS = 2 * 60 * 1000;
const CACHE_STALE_MS = 30 * 60 * 1000;
const cached = (key, compute) => shortCache.cached(key, CACHE_TTL_MS, compute, { staleMs: CACHE_STALE_MS });
function changed() {
  shortCache.invalidate(CACHE);
  shortCache.invalidate(NOV_CACHE);
}

let indexed = false;
async function ready() {
  await connectToMongo();
  if (indexed) return;
  indexed = true;
  await Promise.all([
    cases().createIndex({ year: 1, docketNo: 1 }, { unique: true, partialFilterExpression: { docketNo: { $type: 'string' } } }),
    cases().createIndex({ year: 1, province: 1, seq: 1 }),
    log().createIndex({ year: 1, at: -1 }),
    log().createIndex({ caseId: 1, at: -1 }),
    years().createIndex({ year: 1 }, { unique: true }),
  ]).catch((err) => {
    indexed = false;
    throw err;
  });
}

// ── Year containers ─────────────────────────────────────────────────────────

/** The docket's years, oldest first. The first time, the 2026 container is made. */
async function listYears() {
  await ready();
  let list = await years().find({}, { projection: { _id: 0 } }).sort({ year: 1 }).toArray();
  if (!list.length) {
    await years().updateOne({ year: 2026 }, { $setOnInsert: { year: 2026, createdAt: new Date(), createdBy: 'system' } }, { upsert: true });
    list = await years().find({}, { projection: { _id: 0 } }).sort({ year: 1 }).toArray();
  }
  return list;
}

async function addYear(year, actor) {
  const y = Number(year);
  if (!Number.isInteger(y) || y < 2000 || y > new Date().getFullYear() + 2) throw badRequest('Give a year from 2000 to two years ahead.', 'YEAR_INVALID');
  await ready();
  await years().updateOne({ year: y }, { $setOnInsert: { year: y, createdAt: new Date(), createdBy: actor?.username || 'unknown' } }, { upsert: true });
  changed();
  return listYears();
}

/** The year in a page's address, checked to be one of the docket's containers. */
async function yearOf(value) {
  const y = Number(value);
  if (!Number.isInteger(y)) throw badRequest('Name the year.', 'YEAR_REQUIRED');
  const list = await listYears();
  if (!list.some((c) => c.year === y)) throw notFoundError(`The Legal Docket has no ${y} container.`, 'YEAR_NOT_FOUND');
  return y;
}

// ── Settings ────────────────────────────────────────────────────────────────

const cleanText = (v, n = 160) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const cleanList = (v, n = 160) => [...new Set((Array.isArray(v) ? v : []).map((x) => cleanText(x, n)).filter(Boolean))].slice(0, 300);
const isDay = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

async function readSettings() {
  await ready();
  const doc = await getDb().collection(SETTINGS).findOne({ _id: 'settings' });
  const d = schema.DEFAULT_SETTINGS;
  const lists = { ...d.lists, ...(doc?.lists || {}) };
  const municipalities = { ...d.municipalities, ...(doc?.municipalities || {}) };
  return {
    lists,
    municipalities,
    staleDays: Number.isInteger(doc?.staleDays) ? doc.staleDays : d.staleDays,
    tcSoonDays: Number.isInteger(doc?.tcSoonDays) ? doc.tcSoonDays : d.tcSoonDays,
    required: Array.isArray(doc?.required) ? doc.required.filter((k) => schema.EDITABLE.includes(k)) : d.required,
    driveFolders: { ...d.driveFolders, ...(doc?.driveFolders || {}) },
    closedStatuses: Array.isArray(doc?.closedStatuses) ? doc.closedStatuses : d.closedStatuses,
    holidays: Array.isArray(doc?.holidays) ? doc.holidays.filter(isDay) : [],
    docketPad: Number.isInteger(doc?.docketPad) ? doc.docketPad : 2,
    table: tableOf(doc?.table),
    // A province's own table settings, where it has them (else the shared ones above).
    tableByProvince: Object.fromEntries(Object.entries(doc?.tableByProvince || {}).filter(([k, v]) => schema.PROVINCE_KEYS.includes(k) && v).map(([k, v]) => [k, tableOf(v)])),
    updatedAt: doc?.updatedAt || null,
    updatedBy: doc?.updatedBy || null,
  };
}

/**
 * The docket tables' settings (Table settings, 3 Dec 2026), for every legal
 * user: the columns hidden, their labels and widths, whether fields read
 * together show merged (and which merges), the rows per page, and the docket
 * number frozen at the left. (No row-number column: the checkbox and the
 * docket number already name each row.)
 */
const DEFAULT_TABLE = { hidden: [], labels: {}, widths: {}, merged: true, merges: null, pageSize: 50, freezeDocket: true, sections: ['case', 'firm', 'report', 'violation', 'tc'] };
function tableOf(t) {
  const fields = new Set(schema.FIELDS.map((f) => f.key));
  const merges = new Set(schema.MERGES.map((m) => m.key));
  const sections = new Set(schema.SECTIONS.map((s) => s.key));
  const out = { ...DEFAULT_TABLE };
  if (!t || typeof t !== 'object') return out;
  if (Array.isArray(t.hidden)) out.hidden = t.hidden.filter((k) => fields.has(k) && k !== 'docketNo');
  if (t.labels && typeof t.labels === 'object') out.labels = Object.fromEntries(Object.entries(t.labels).filter(([k, v]) => fields.has(k) && String(v || '').trim()).map(([k, v]) => [k, cleanText(v, 60)]));
  if (t.widths && typeof t.widths === 'object') out.widths = Object.fromEntries(Object.entries(t.widths).filter(([k, v]) => (fields.has(k) || merges.has(k)) && Number(v) >= 60 && Number(v) <= 800).map(([k, v]) => [k, Math.round(Number(v))]));
  if (typeof t.merged === 'boolean') out.merged = t.merged;
  if (Array.isArray(t.merges)) out.merges = t.merges.filter((k) => merges.has(k));
  if ([25, 50, 100, 200, 500].includes(Number(t.pageSize))) out.pageSize = Number(t.pageSize);
  if (typeof t.freezeDocket === 'boolean') out.freezeDocket = t.freezeDocket;
  if (Array.isArray(t.sections)) out.sections = t.sections.filter((k) => sections.has(k)).length ? t.sections.filter((k) => sections.has(k)) : DEFAULT_TABLE.sections;
  return out;
}

/** Settings as Settings sends them, checked: known lists only, links that are links. */
async function saveSettings(input, actor) {
  const now = await readSettings();
  const lists = {};
  for (const key of Object.keys(schema.DEFAULT_LISTS)) lists[key] = input?.lists?.[key] !== undefined ? cleanList(input.lists[key]) : now.lists[key];
  const municipalities = {};
  for (const key of schema.PROVINCE_KEYS) municipalities[key] = input?.municipalities?.[key] !== undefined ? cleanList(input.municipalities[key], 80) : now.municipalities[key];
  const driveFolders = {};
  for (const key of schema.PROVINCE_KEYS) {
    const v = cleanText(input?.driveFolders?.[key] ?? now.driveFolders[key], 500);
    if (v && !/^https:\/\/(drive|docs)\.google\.com\//i.test(v)) throw badRequest(`The ${schema.provinceOf(key).label} folder must be a Google Drive link.`, 'DRIVE_LINK');
    driveFolders[key] = v;
  }
  const int = (v, lo, hi, dflt) => (Number.isInteger(Number(v)) && Number(v) >= lo && Number(v) <= hi ? Number(v) : dflt);
  const doc = {
    lists,
    municipalities,
    driveFolders,
    staleDays: int(input?.staleDays, 5, 720, now.staleDays),
    tcSoonDays: int(input?.tcSoonDays, 1, 90, now.tcSoonDays),
    docketPad: int(input?.docketPad, 1, 6, now.docketPad),
    table: input?.table !== undefined ? tableOf(input.table) : now.table,
    // { province: settings } sets a province's own; { province: null } returns it to the shared ones.
    tableByProvince: (() => {
      if (!input?.tableByProvince || typeof input.tableByProvince !== 'object') return now.tableByProvince;
      const out = { ...now.tableByProvince };
      for (const [k, v] of Object.entries(input.tableByProvince)) {
        if (!schema.PROVINCE_KEYS.includes(k)) continue;
        if (v === null) delete out[k];
        else out[k] = tableOf(v);
      }
      return out;
    })(),
    required: Array.isArray(input?.required) ? input.required.filter((k) => schema.EDITABLE.includes(k)) : now.required,
    closedStatuses: input?.closedStatuses !== undefined ? cleanList(input.closedStatuses) : now.closedStatuses,
    holidays: input?.holidays !== undefined ? [...new Set((input.holidays || []).filter(isDay))].sort() : now.holidays,
    updatedAt: new Date(),
    updatedBy: actor?.username || 'unknown',
  };
  await getDb().collection(SETTINGS).updateOne({ _id: 'settings' }, { $set: doc }, { upsert: true });
  changed();
  return readSettings();
}

/**
 * The days not counted in the days processed (3 Dec 2026): the holidays and
 * work suspensions the app already keeps (Universe Central DB › Data
 * References, every year container's), and any the Legal Docket's settings add.
 */
async function holidaysFor(year, settings) {
  const own = (settings || (await readSettings())).holidays || [];
  try {
    const refs = require('../../ucds/services/dataReferences');
    const cal = await refs.calendar(year);
    return [...new Set([...own, ...(cal.holidays || []).filter((h) => h.kind !== 'working').map((h) => h.date).filter(isDay)])];
  } catch {
    return own;
  }
}

/** A field's choices for a province: its list, and for case handlers the province's own PEMU. */
function choicesOf(settings, field, province) {
  if (field.list === 'municipalities') return settings.municipalities[province] || [];
  const list = settings.lists[field.list] || [];
  if (field.key === 'caseHandler' && province) return [...new Set([`PEMU ${schema.provinceOf(province)?.label.toUpperCase()}`, ...list])];
  return list;
}

// ── Values ──────────────────────────────────────────────────────────────────

const pad2 = (n) => String(n).padStart(2, '0');
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** A day as YYYY-MM-DD from what a person or the workbook wrote; null if it cannot be read. */
function toDay(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }
  if (v instanceof Date && !Number.isNaN(v.getTime())) return `${v.getFullYear()}-${pad2(v.getMonth() + 1)}-${pad2(v.getDate())}`;
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s);
  if (m) return `${m[1]}-${pad2(m[2])}-${pad2(m[3])}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (m) return `${m[3].length === 2 ? `20${m[3]}` : m[3]}-${pad2(m[1])}-${pad2(m[2])}`;
  m = /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(s);
  if (m && MONTHS[m[1].toLowerCase()]) return `${m[3]}-${pad2(MONTHS[m[1].toLowerCase()])}-${pad2(m[2])}`;
  return null;
}

/** A time as "9:30 AM": from an Excel time (a fraction of a day) or text. */
function toTime(v) {
  if (v == null || v === '') return '';
  if (typeof v === 'number') {
    const minutes = Math.round((v - Math.floor(v)) * 24 * 60) % (24 * 60);
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h % 12 || 12}:${pad2(m)} ${h < 12 ? 'AM' : 'PM'}`;
  }
  const s = String(v).trim().toUpperCase().replace(/\s+/g, ' ');
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?$/.exec(s);
  return m ? `${Number(m[1])}:${m[2]}${m[3] ? ` ${m[3]}` : ''}` : String(v).trim();
}

/** A field's value as it is kept: days as YYYY-MM-DD (or the text as written, when it is no day), the rest as text. */
function normalize(field, v) {
  if (v == null) return '';
  if (field.type === 'date') {
    if (v === '') return '';
    return toDay(v) || String(v).trim();
  }
  if (field.type === 'time') return toTime(v);
  if (field.type === 'multi') {
    const list = Array.isArray(v) ? v : String(v).split(/\s*,\s*/);
    return list.map((x) => String(x).replace(/\s+/g, ' ').trim()).filter(Boolean).join(', ');
  }
  if (field.type === 'longtext') return String(v).replace(/\r\n/g, '\n').trim().slice(0, 4000);
  return String(v).replace(/\s+/g, ' ').trim().slice(0, 1000);
}

/** Working days from the day after `day` to `today`, inclusive (the workbook's NETWORKDAYS), without the holidays. */
const workingDaysSince = (day, today = new Date(), holidays = []) => workingDayCounter(today, holidays)(day);

/**
 * The same for many cases at once: a year's 6,000 cases were docketed on some
 * 250 days, and each day is counted once. Counting it for every case held the
 * server's one thread for 0.4 s on each read of the docket.
 */
function workingDayCounter(today = new Date(), holidays = []) {
  const off = new Set(holidays);
  const counted = new Map();
  return (day) => {
    const from = toDay(day);
    if (!from) return null;
    if (!counted.has(from)) counted.set(from, countWorkingDays(from, today, off));
    return counted.get(from);
  };
}

function countWorkingDays(from, today, off) {
  const d = new Date(`${from}T00:00:00Z`);
  const end = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  let n = 0;
  for (d.setUTCDate(d.getUTCDate() + 1); d.getTime() <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !off.has(d.toISOString().slice(0, 10))) n += 1;
  }
  return n;
}

/** The amounts in a cell ("₱10,000.00 ₱25,937.42", "28531.17") as numbers. */
function amountsIn(v) {
  const s = String(v ?? '');
  const out = [];
  for (const m of s.matchAll(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g)) {
    const n = Number(m[1].replace(/,/g, ''));
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

module.exports = {
  CASES, LOG, YEARS, SETTINGS, CHECKS,
  cases, log, years, ready,
  listYears, addYear, yearOf,
  readSettings, saveSettings, choicesOf, holidaysFor, tableOf,
  CACHE, NOV_CACHE, cached, changed,
  toDay, toTime, normalize, workingDaysSince, workingDayCounter, amountsIn, cleanText,
};
