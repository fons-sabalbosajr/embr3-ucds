const { getDb, ObjectId } = require('../../../config/db');
const { badRequest, notFoundError } = require('../../../shared/middleware/errorHandler');
const schema = require('./schema');
const store = require('./store');
const caseService = require('./caseService');

// ---------------------------------------------------------------------------
// The Legal Docket's cases matched with the Universe Central DB's
// establishments (3 Dec 2026), for a legal user to approve.
//
// A case names a firm as the NOV does; the register names it as the
// Monitoring Plan does. The matching proposes, for each case not yet linked,
// the register's establishments that are most likely the same, by the
// strongest thing they share:
//
//   docket   the register holds the case's docket number    (certain)
//   pab      the same DENR-PAB case number                   (certain)
//   iis      the case's IIS report is on the establishment   (very likely)
//   name     the same name, in the same town                 (likely)
//            the same name, elsewhere in the province        (possible)
//
// Nothing is linked by the matching itself. Each proposal waits as a request
// for a legal user's approval (Register matches); approved, the case carries
// the establishment's serial, its empty address and coordinates are filled
// from the register, and the establishment's record in the Universe Central
// DB shows the case. Rejected, the pair is never proposed again.
// ---------------------------------------------------------------------------

const MATCHES = 'legal-matches';
const matches = () => getDb().collection(MATCHES);
const MAX_PER_CASE = 3;

let indexed = false;
async function ready() {
  await store.ready();
  if (indexed) return;
  indexed = true;
  await Promise.all([matches().createIndex({ year: 1, caseId: 1, serial: 1 }, { unique: true }), matches().createIndex({ serial: 1, status: 1 }), matches().createIndex({ year: 1, status: 1 })]).catch((e) => {
    indexed = false;
    throw e;
  });
}

const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const SUFFIX = /\b(incorporated|inc|corporation|corp|company|co|opc|ltd|limited|enterprises?|the|phils?|philippines)\b/g;
/** A firm's name as compared: no accents, punctuation or company-form words. */
const nameKey = (s) => fold(s).replace(/&/g, ' and ').replace(/[^a-z0-9 ]+/g, ' ').replace(SUFFIX, ' ').replace(/\s+/g, ' ').trim();
/** The names a firm goes by: as written, before its brackets, inside them ("LARA INC. (ECO PETROL STATION)"). */
function namesOf(...values) {
  const out = new Set();
  for (const v of values) {
    const s = String(v || '');
    for (const part of [s, s.replace(/\(.*?\)/g, ' '), ...[...s.matchAll(/\(([^)]+)\)/g)].map((m) => m[1])]) {
      const k = nameKey(part);
      if (k.length >= 5) out.add(k);
    }
  }
  return [...out];
}
/** A town as compared: "City of San Fernando", "San_Fernando", "San Fernando City" alike. */
const townKey = (s) => fold(s).replace(/_/g, ' ').replace(/\b(city of|municipality of|science city of)\b|\bcity\b/g, ' ').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
const provinceKeyOf = (v) => schema.PROVINCES.find((p) => fold(p.label).replace(/\s+/g, '') === fold(v).replace(/[\s_]+/g, ''))?.key || null;
const numbersIn = (v) => String(v || '').toUpperCase().split(/[\s,;/]+/).map((x) => x.trim()).filter(Boolean);
const IIS_FIELDS = ['iis_no_2024', 'iis_no_2025', 'iis_no_2026', 'iis_no_2027'];
const FIRM_FIELDS = { sort_key: 1, title: 1, name: 1, city: 1, province: 1, street: 1, brgy: 1, address: 1, lat: 1, long: 1, industry_class: 1, industry_type: 1, ecc_cnc: 1, docket_no: 1, denr_pab_case_no: 1, ...Object.fromEntries(IIS_FIELDS.map((f) => [f, 1])) };

const firmOf = (r) => ({
  serial: r.sort_key,
  title: r.title || '',
  name: r.name || '',
  city: String(r.city || '').replace(/_/g, ' '),
  province: String(r.province || '').replace(/_/g, ' '),
  address: r.address || [r.street, r.brgy && `Brgy. ${String(r.brgy).replace(/_/g, ' ')}`, String(r.city || '').replace(/_/g, ' '), String(r.province || '').replace(/_/g, ' ')].filter(Boolean).join(', '),
  lat: r.lat != null ? String(r.lat) : '',
  long: r.long != null ? String(r.long) : '',
  industry: r.industry_class || r.industry_type || '',
  ecc: r.ecc_cnc || '',
});

/** The register read once, indexed by the things a case can share with it. */
async function registerIndex(year) {
  const col = await caseService.registerFor(year);
  const byDocket = new Map();
  const byPab = new Map();
  const byIis = new Map();
  const byName = new Map();
  const put = (map, key, r) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(r);
  };
  for await (const r of col.find({ sort_key: { $nin: [null, ''] } }, { projection: FIRM_FIELDS })) {
    r._province = provinceKeyOf(r.province);
    r._town = townKey(r.city);
    for (const n of numbersIn(r.docket_no)) put(byDocket, n.replace(/\s+/g, ''), r);
    for (const n of numbersIn(r.denr_pab_case_no)) put(byPab, n, r);
    for (const f of IIS_FIELDS) for (const n of numbersIn(r[f])) if (/^(R3|CO)-\d{4}-\d+$/.test(n)) put(byIis, n, r);
    for (const k of namesOf(r.title, r.name)) put(byName, k, r);
  }
  return { byDocket, byPab, byIis, byName, collection: col.collectionName };
}

/** The register's establishments a case may be, best first: [{ firm, basis, score, reason }]. */
function candidatesFor(c, idx) {
  const found = new Map();
  const offer = (r, basis, score, reason) => {
    const prev = found.get(r.sort_key);
    if (!prev || prev.score < score) found.set(r.sort_key, { r, basis, score, reason });
  };
  if (c.docketNo) for (const r of idx.byDocket.get(String(c.docketNo).toUpperCase().replace(/\s+/g, '')) || []) offer(r, 'docket', 100, `The register holds docket ${c.docketNo}`);
  if (c.pabCaseNo) for (const r of idx.byPab.get(String(c.pabCaseNo).toUpperCase()) || []) offer(r, 'pab', 95, `Same DENR-PAB case no. ${c.pabCaseNo}`);
  for (const n of numbersIn(c.iisNo)) for (const r of idx.byIis.get(n) || []) offer(r, 'iis', 90, `The establishment's monitoring IIS ${n} is the case's report`);
  const town = townKey(c.municipality);
  for (const k of namesOf(c.company)) {
    for (const r of idx.byName.get(k) || []) {
      if (r._province && r._province !== c.province) continue;
      if (town && r._town && town === r._town) offer(r, 'name', 75, `Same name in ${c.municipality}`);
      else offer(r, 'name', 55, `Same name, ${r._town ? `but in ${String(r.city).replace(/_/g, ' ')}` : 'town not recorded'}`);
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, MAX_PER_CASE);
}

const caseSummary = (c) => ({ docketNo: c.docketNo, province: c.province, company: c.company || '', municipality: c.municipality || '', address: c.address || '', iisNo: c.iisNo || '', pabCaseNo: c.pabCaseNo || '' });

/**
 * Match the year's cases not yet linked with the register: each new pair a
 * request waiting for approval. A pair decided before is left as decided.
 */
async function scan(user, year) {
  await ready();
  const idx = await registerIndex(year);
  const cases = await store.cases().find({ year, $or: [{ ucdsSerial: { $exists: false } }, { ucdsSerial: '' }, { ucdsSerial: null }] }).toArray();
  const ops = [];
  let proposed = 0;
  for (const c of cases) {
    for (const m of candidatesFor(c, idx)) {
      proposed += 1;
      ops.push({
        updateOne: {
          filter: { year, caseId: String(c._id), serial: m.r.sort_key },
          update: {
            $set: { basis: m.basis, score: m.score, reason: m.reason, case: caseSummary(c), firm: firmOf(m.r), register: idx.collection, seenAt: new Date() },
            $setOnInsert: { year, caseId: String(c._id), serial: m.r.sort_key, status: 'pending', createdAt: new Date(), createdBy: user?.username || 'system' },
          },
          upsert: true,
        },
      });
    }
  }
  let created = 0;
  for (let i = 0; i < ops.length; i += 1000) created += (await matches().bulkWrite(ops.slice(i, i + 1000), { ordered: false })).upsertedCount;
  if (ops.length) store.changed();
  return { cases: cases.length, proposed, created, ...(await counts(year)) };
}

async function counts(year) {
  await ready();
  const rows = await matches().aggregate([{ $match: { year } }, { $group: { _id: '$status', n: { $sum: 1 } } }]).toArray();
  return Object.fromEntries(['pending', 'approved', 'rejected', 'superseded'].map((s) => [s, rows.find((r) => r._id === s)?.n || 0]));
}

async function list(year, { status = 'pending', caseId } = {}) {
  await ready();
  const filter = { year };
  if (status && status !== 'all') filter.status = status;
  if (caseId) filter.caseId = String(caseId);
  const docs = await matches().find(filter).sort({ score: -1, 'case.docketNo': 1 }).limit(3000).toArray();
  return docs.map(({ _id, ...m }) => ({ id: String(_id), ...m }));
}

/** The case's details the register fills in when a match is approved, where the case has none. */
const FILL = { address: 'address', municipality: 'city', latitude: 'lat', longitude: 'long', natureOfBusiness: 'industry' };

/**
 * A legal user's decision on a request. Approved: the case is linked to the
 * establishment (and, with `fill`, its empty details taken from the register);
 * the case's other requests are set aside. Rejected: never proposed again.
 */
async function decide(user, year, id, { decision, fill = true, note } = {}) {
  if (!['approved', 'rejected'].includes(decision)) throw badRequest('Approve or reject the match.', 'DECISION');
  await ready();
  if (!ObjectId.isValid(String(id))) throw notFoundError('No such request.', 'MATCH_NOT_FOUND');
  const m = await matches().findOne({ _id: new ObjectId(String(id)), year });
  if (!m) throw notFoundError('No such request in this year.', 'MATCH_NOT_FOUND');
  const stamp = { decidedAt: new Date(), decidedBy: user?.username || 'unknown', note: note ? String(note).slice(0, 300) : null };
  if (decision === 'rejected') {
    await matches().updateOne({ _id: m._id }, { $set: { status: 'rejected', ...stamp } });
    store.changed();
    return { status: 'rejected' };
  }
  const now = await store.cases().findOne({ _id: new ObjectId(m.caseId), year });
  if (!now) throw notFoundError('The case is no longer in the docket.', 'CASE_NOT_FOUND');
  const values = {};
  if (fill) for (const [field, from] of Object.entries(FILL)) if (!String(now[field] || '').trim() && m.firm?.[from]) values[field] = m.firm[from];
  const res = await caseService.update(user, year, m.caseId, values, { action: 'linked', internal: { ucdsSerial: m.serial } });
  await matches().updateOne({ _id: m._id }, { $set: { status: 'approved', filled: Object.keys(values), ...stamp } });
  await matches().updateMany({ year, caseId: m.caseId, _id: { $ne: m._id }, status: 'pending' }, { $set: { status: 'superseded', ...stamp } });
  store.changed();
  return { status: 'approved', case: res.case, filled: Object.keys(values) };
}

/** Undo a link: the case leaves the establishment; the match is set rejected so it is not proposed again. */
async function unlink(user, year, caseId) {
  await ready();
  const now = await store.cases().findOne({ _id: new ObjectId(String(caseId)), year }, { projection: { ucdsSerial: 1 } });
  if (!now?.ucdsSerial) throw badRequest('This case is not linked to an establishment.', 'NOT_LINKED');
  const res = await caseService.update(user, year, caseId, {}, { action: 'unlinked', internal: { ucdsSerial: '' } });
  await matches().updateMany({ year, caseId: String(caseId), serial: now.ucdsSerial }, { $set: { status: 'rejected', decidedAt: new Date(), decidedBy: user?.username || 'unknown', note: 'Unlinked' } });
  store.changed();
  return { case: res.case };
}

/**
 * The Legal Docket's cases linked to a register establishment (approved
 * matches), for its record in the Universe Central DB: newest year first.
 */
async function casesOfEstablishment(serial) {
  await ready();
  const s = String(serial || '').trim();
  if (!s) return [];
  const docs = await store
    .cases()
    .find({ ucdsSerial: s }, { projection: { year: 1, province: 1, docketNo: 1, pabCaseNo: 1, company: 1, status: 1, dateDocketed: 1, novIssued: 1, tcScheduled: 1, orderIssued: 1, payAmount: 1, driveUrl: 1, vPd1586: 1, vRa9275: 1, vRa8749: 1, vHazwaste: 1, vToxicChem: 1, vRa9003: 1 } })
    .sort({ year: -1, dateDocketed: -1 })
    .limit(50)
    .toArray();
  return docs.map(({ _id, ...d }) => ({ id: String(_id), ...d }));
}

module.exports = { MATCHES, scan, list, counts, decide, unlink, casesOfEstablishment, candidatesFor, namesOf, townKey, provinceKeyOf, numbersIn, IIS_FIELDS };
