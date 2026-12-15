const { getDb, ObjectId, collections } = require('../../../config/db');
const { badRequest, notFoundError, forbidden } = require('../../../shared/middleware/errorHandler');
const docketService = require('../../erms/services/docketService');
const yearService = require('../../../services/yearService');
const schema = require('./schema');
const store = require('./store');
const jsonAnswer = require('../../../shared/services/jsonAnswer');

// ---------------------------------------------------------------------------
// The Legal Docket's cases (3 Dec 2026): read a year's docket, open a case
// (its docket number taken from the Legal unit's own counter, the one ERMS
// issues from, so the two never give the same number twice), change it, and
// remove it. Every change is written to the case's history (legal-case-log).
//
// A page reads a province's docket whole — 1,300 cases for Bulacan, 6,000 for
// all of 2026 — and searches, filters and sorts it in the browser, as the
// Universe Central DB's province pages do.
// ---------------------------------------------------------------------------

const DATA_FIELDS = schema.FIELDS.filter((f) => f.type !== 'computed').map((f) => f.key);
const PROJECTION = Object.fromEntries(['year', 'province', 'seq', 'createdAt', 'createdBy', 'updatedAt', 'updatedBy', 'source', ...DATA_FIELDS].map((k) => [k, 1]));

/** A case as the screens get it: its id, and the days processed worked out for today. */
function shown(doc, settings, daysSince = store.workingDayCounter(new Date(), settings?.holidays || [])) {
  if (!doc) return null;
  const { _id, ...rest } = doc;
  return { id: String(_id), ...rest, daysProcessed: daysSince(doc.dateDocketed) };
}

/** The settings, their holidays joined by the ones Data References keeps (store.holidaysFor). */
async function withHolidays(year) {
  const settings = await store.readSettings();
  return { ...settings, holidays: await store.holidaysFor(year, settings) };
}

async function list(year, { province } = {}) {
  await store.ready();
  const settings = await withHolidays(year);
  const filter = { year };
  if (province && province !== 'all') {
    if (!schema.PROVINCE_KEYS.includes(province)) throw badRequest('No such province.', 'PROVINCE_INVALID');
    filter.province = province;
  }
  const docs = await store.cases().find(filter, { projection: PROJECTION }).sort({ province: 1, seq: 1, docketNo: 1 }).toArray();
  const daysSince = store.workingDayCounter(new Date(), settings.holidays);
  return docs.map((d) => shown(d, settings, daysSince));
}

/**
 * A docket as its page is sent it ({ cases }), made ready once for everyone
 * (jsonAnswer): 6 MB for all of 2026. Kept by the day, as the days processed are.
 */
async function listAnswer(year, { province } = {}) {
  const key = province && province !== 'all' ? province : 'all';
  if (key !== 'all' && !schema.PROVINCE_KEYS.includes(key)) throw badRequest('No such province.', 'PROVINCE_INVALID');
  return store.cached(`${store.CACHE}cases:${year}:${key}:${store.toDay(new Date())}`, async () => jsonAnswer.pack({ cases: await list(year, { province: key }) }));
}

async function get(year, id) {
  await store.ready();
  if (!ObjectId.isValid(String(id))) throw notFoundError('No such case.', 'CASE_NOT_FOUND');
  const doc = await store.cases().findOne({ _id: new ObjectId(String(id)), year }, { projection: PROJECTION });
  if (!doc) throw notFoundError('No such case in this year.', 'CASE_NOT_FOUND');
  return shown(doc, await withHolidays(year));
}

/** Only the fields a person types, normalised; a Drive link must be Google Drive's. */
function cleanValues(values) {
  const out = {};
  for (const key of schema.EDITABLE) {
    if (values?.[key] === undefined) continue;
    const field = schema.FIELD[key];
    const v = store.normalize(field, values[key]);
    if (key === 'driveUrl' && v && !/^https:\/\/(drive|docs)\.google\.com\//i.test(v)) throw badRequest('The case folder must be a Google Drive link.', 'DRIVE_LINK');
    out[key] = v;
  }
  return out;
}

async function writeLog(entry) {
  await store.log().insertOne({ at: new Date(), ...entry });
}

/** The number the next case of a province would get. */
async function nextDocket(user, year, province) {
  const settings = await withHolidays(year);
  return docketService.peek(user, province, year, { pad: settings.docketPad });
}

/**
 * Open a case: the next docket number of the province and year, then the
 * fields given. The required fields (Settings) must be there.
 */
async function create(user, year, { province, values } = {}) {
  if (!schema.PROVINCE_KEYS.includes(province)) throw badRequest('Choose the province.', 'PROVINCE_REQUIRED');
  await store.ready();
  const settings = await withHolidays(year);
  const clean = cleanValues(values || {});
  if (!clean.dateDocketed) clean.dateDocketed = store.toDay(new Date());
  const missing = settings.required.filter((k) => !String(clean[k] ?? '').trim());
  if (missing.length) throw badRequest(`Fill in ${missing.map((k) => schema.FIELD[k].label).join(', ')}.`, 'REQUIRED');
  const claimed = await docketService.claim(user, { province, year, pad: settings.docketPad, note: clean.company ? `Legal Docket: ${clean.company}`.slice(0, 300) : 'Legal Docket' });
  const doc = {
    year,
    province,
    docketNo: claimed.docketNo,
    seq: claimed.seq,
    ...Object.fromEntries(schema.EDITABLE.map((k) => [k, clean[k] ?? ''])),
    source: 'app',
    createdAt: new Date(),
    createdBy: user?.username || 'unknown',
    updatedAt: null,
    updatedBy: null,
  };
  const { insertedId } = await store.cases().insertOne(doc);
  await writeLog({ year, caseId: String(insertedId), docketNo: doc.docketNo, province, by: doc.createdBy, action: 'created', changes: [] });
  store.changed();
  return shown({ ...doc, _id: insertedId }, settings);
}

/**
 * Change a case's fields; only what differs is written, and logged before and
 * after. `internal`: what only the system sets (the register link, on an
 * approved match) — never from a person's request body.
 */
async function update(user, year, id, values, { action = 'updated', internal = null } = {}) {
  await store.ready();
  if (!ObjectId.isValid(String(id))) throw notFoundError('No such case.', 'CASE_NOT_FOUND');
  const before = await store.cases().findOne({ _id: new ObjectId(String(id)), year });
  if (!before) throw notFoundError('No such case in this year.', 'CASE_NOT_FOUND');
  const clean = { ...cleanValues(values || {}), ...(internal && 'ucdsSerial' in internal ? { ucdsSerial: String(internal.ucdsSerial || '') } : {}) };
  const changes = Object.entries(clean)
    .filter(([k, v]) => String(before[k] ?? '') !== String(v ?? ''))
    .map(([field, to]) => ({ field, from: before[field] ?? '', to }));
  const settings = await withHolidays(year);
  if (!changes.length) return { case: shown(before, settings), changed: 0 };
  const set = Object.fromEntries(changes.map((c) => [c.field, c.to]));
  Object.assign(set, { updatedAt: new Date(), updatedBy: user?.username || 'unknown' });
  await store.cases().updateOne({ _id: before._id }, { $set: set });
  await writeLog({ year, caseId: String(before._id), docketNo: before.docketNo, province: before.province, by: set.updatedBy, action, changes });
  store.changed();
  return { case: shown({ ...before, ...set }, settings), changed: changes.length };
}

/** Remove a case (Manage). Its docket number stays taken: a reused case number is not honest. */
async function remove(user, year, id) {
  await store.ready();
  if (!ObjectId.isValid(String(id))) throw notFoundError('No such case.', 'CASE_NOT_FOUND');
  const before = await store.cases().findOne({ _id: new ObjectId(String(id)), year });
  if (!before) throw notFoundError('No such case in this year.', 'CASE_NOT_FOUND');
  await store.cases().deleteOne({ _id: before._id });
  const { _id, ...kept } = before;
  await writeLog({ year, caseId: String(before._id), docketNo: before.docketNo, province: before.province, by: user?.username || 'unknown', action: 'deleted', changes: [], snapshot: kept });
  store.changed();
  return { removed: before.docketNo };
}

/** A case's history, newest first. */
async function history(year, id) {
  await store.ready();
  return store.log().find({ year, caseId: String(id) }, { projection: { _id: 0, snapshot: 0 } }).sort({ at: -1 }).limit(500).toArray();
}

/** The year's activity, newest first: what was opened, changed, imported, fixed, removed. */
async function activity(year, { limit = 300, by, action } = {}) {
  await store.ready();
  const filter = { year };
  if (by) filter.by = String(by);
  if (action) filter.action = String(action);
  return store.log().find(filter, { projection: { _id: 0, snapshot: 0 } }).sort({ at: -1 }).limit(Math.min(Number(limit) || 300, 2000)).toArray();
}

// ── Suggestions while typing ──────────────────────────────────────────────────

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The register the Universe Central DB keeps for a year (its own collection from 2027; the shared one before). */
async function registerFor(year) {
  const container = (await yearService.listYears()).find((y) => y.year === year) || (await yearService.listYears()).slice(-1)[0];
  const name = container?.register;
  return name && /^ucds-data-\d{4}$/.test(name) ? getDb().collection(name) : collections.ucds;
}

/**
 * Values already written for a field, matching what is typed. For the
 * company, also the firms of the Universe Central DB register, each with the
 * address, municipality, coordinates and business it fills in.
 */
async function suggest(year, { field, q, province } = {}) {
  const def = schema.FIELD[field];
  if (!def || !(def.suggest || def.type === 'select' || def.type === 'multi')) throw badRequest('That field has no suggestions.', 'NO_SUGGESTIONS');
  await store.ready();
  const text = String(q || '').trim().slice(0, 80);
  const filter = { year, [field]: text ? { $regex: escapeRe(text), $options: 'i' } : { $nin: ['', null] } };
  if (province && schema.PROVINCE_KEYS.includes(province) && ['address', 'company'].includes(field)) filter.province = province;
  const rows = await store.cases()
    .aggregate([
      { $match: filter },
      { $group: { _id: `$${field}`, n: { $sum: 1 }, last: { $last: '$$ROOT' } } },
      { $sort: { n: -1 } },
      { $limit: 15 },
    ])
    .toArray();
  const fillOf = (d) => ({ address: d.address || '', municipality: d.municipality || '', longitude: d.longitude || '', latitude: d.latitude || '', natureOfBusiness: d.natureOfBusiness || '' });
  const out = rows.map((r) => ({ value: r._id, count: r.n, source: 'docket', ...(field === 'company' ? { fill: fillOf(r.last) } : {}) }));
  if (field === 'company' && text.length >= 3) {
    try {
      const rx = new RegExp(escapeRe(text), 'i');
      const reg = await registerFor(year);
      const firms = await reg
        .find({ $or: [{ name: rx }, { title: rx }] }, { projection: { sort_key: 1, name: 1, title: 1, address: 1, street: 1, brgy: 1, city: 1, province: 1, lat: 1, long: 1, industry_class: 1, industry_type: 1 } })
        .limit(12)
        .toArray();
      const city = (v) => String(v || '').replace(/_/g, ' ');
      for (const f of firms) {
        const value = String(f.name || f.title || '').trim();
        if (!value || out.some((o) => o.value.toLowerCase() === value.toLowerCase())) continue;
        out.push({
          value,
          source: 'register',
          serial: f.sort_key,
          fill: {
            address: f.address || [f.street, f.brgy && `Brgy. ${f.brgy}`, city(f.city), city(f.province)].filter(Boolean).join(', '),
            municipality: city(f.city),
            longitude: f.long != null ? String(f.long) : '',
            latitude: f.lat != null ? String(f.lat) : '',
            natureOfBusiness: f.industry_class || f.industry_type || '',
          },
        });
      }
    } catch {
      // The register is a convenience here: the docket's own names still come back.
    }
  }
  return out;
}

/** Whether `user` may change a case: the Legal Docket's Encode or Manage. */
function assertCanEdit(user, hasLegalAccess) {
  if (!hasLegalAccess(user, 'edit')) throw forbidden('Your account may read the Legal Docket but not change it.', 'LEGAL_READ_ONLY');
}

module.exports = { DATA_FIELDS, list, listAnswer, get, create, update, remove, history, activity, suggest, nextDocket, assertCanEdit, writeLog, registerFor };
