const { getDb } = require('../../../config/db');
const { provinceFilter, PROVINCE_KEYS } = require('../../../services/provinces');
const schema = require('./schema');
const store = require('./store');
const caseService = require('./caseService');
const match = require('./matchService');
const jsonAnswer = require('../../../shared/services/jsonAnswer');

// ---------------------------------------------------------------------------
// The Monitoring Plan's establishments with a notice of violation in the Legal
// Docket (3 Dec 2026), for the Universe Central DB's province pages and an
// establishment's Legal tab.
//
// An establishment has a case in the docket when the case is linked to it (a
// legal user approved the match), or — detected, waiting for that approval —
// when the register's record holds the case's docket number or DENR-PAB case
// number, the case's IIS report is one of the establishment's monitoring IIS
// numbers, or the case names the same firm in the same town. A case linked to
// another establishment, or a pair a legal user rejected, is never detected.
// Read with the register's own access, in the account's provinces; nothing is
// written.
//
// What is sent depends on who asks (15 Dec 2026). An account that holds the
// Legal Docket is sent the case. Any other account is told only that the firm
// has an NOV: its docket number and dates (brief, below). The status, the
// violations, the PAB case, the conference, the order, the fine and the case
// folder are the Legal Services Unit's, and never leave the server for anyone
// else — hiding them on the screen would still have sent them.
// ---------------------------------------------------------------------------

const CASE_FIELDS = { year: 1, province: 1, docketNo: 1, pabCaseNo: 1, iisNo: 1, company: 1, municipality: 1, novIssued: 1, dateDocketed: 1, status: 1, tcScheduled: 1, orderIssued: 1, resolutionIssued: 1, payAmount: 1, driveUrl: 1, ucdsSerial: 1, ...Object.fromEntries(schema.VIOLATION_FIELDS.map((f) => [f.key, 1])) };
const REGISTER_FIELDS = { sort_key: 1, title: 1, name: 1, city: 1, province: 1, docket_no: 1, denr_pab_case_no: 1, ...Object.fromEntries(match.IIS_FIELDS.map((f) => [f, 1])) };
const BASIS_LABEL = { linked: 'Linked by the Legal Services Unit', docket: 'The register holds its docket number', pab: 'Same DENR-PAB case number', iis: "The case's IIS report is the establishment's monitoring", name: 'Same firm name in the same town' };

const shown = (c, basis) => {
  const { _id, ucdsSerial, ...rest } = c;
  const violations = schema.VIOLATION_FIELDS.flatMap((f) => String(c[f.key] || '').split(/\s*,\s*/).filter(Boolean));
  const out = { id: String(_id), basis, basisLabel: BASIS_LABEL[basis], linked: basis === 'linked', violations };
  for (const k of ['year', 'province', 'docketNo', 'pabCaseNo', 'iisNo', 'company', 'novIssued', 'dateDocketed', 'status', 'tcScheduled', 'orderIssued', 'resolutionIssued', 'payAmount', 'driveUrl']) out[k] = rest[k] ?? '';
  return out;
};

/** The little an account without the Legal Docket is told of a case: no id, nothing of how it stands. */
const BRIEF_FIELDS = ['year', 'docketNo', 'novIssued', 'dateDocketed', 'linked'];
const brief = (c) => Object.fromEntries(BRIEF_FIELDS.map((k) => [k, c[k] ?? '']));
const asSeenBy = (cases, full) => (full ? cases : cases.map(brief));

/** The docket's cases indexed by what an establishment can share with them. */
function indexCases(cases) {
  const idx = { bySerial: new Map(), byDocket: new Map(), byPab: new Map(), byIis: new Map(), byName: new Map() };
  const put = (map, key, c) => {
    if (!key) return;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(c);
  };
  for (const c of cases) {
    if (c.ucdsSerial) put(idx.bySerial, c.ucdsSerial, c);
    if (c.docketNo) put(idx.byDocket, String(c.docketNo).toUpperCase().replace(/\s+/g, ''), c);
    if (c.pabCaseNo) put(idx.byPab, String(c.pabCaseNo).toUpperCase(), c);
    for (const n of match.numbersIn(c.iisNo)) put(idx.byIis, n, c);
    for (const k of match.namesOf(c.company)) put(idx.byName, k, c);
  }
  return idx;
}

/** An establishment's cases: [{ ...case, basis }], linked first, newest first. */
function casesFor(r, idx, rejected) {
  const found = new Map();
  const offer = (c, basis) => {
    const id = String(c._id);
    if (found.has(id)) return;
    if (basis !== 'linked' && (c.ucdsSerial || rejected.has(`${id}|${r.sort_key}`))) return;
    found.set(id, shown(c, basis));
  };
  for (const c of idx.bySerial.get(r.sort_key) || []) offer(c, 'linked');
  for (const n of match.numbersIn(r.docket_no)) for (const c of idx.byDocket.get(n.replace(/\s+/g, '')) || []) offer(c, 'docket');
  for (const n of match.numbersIn(r.denr_pab_case_no)) for (const c of idx.byPab.get(n) || []) offer(c, 'pab');
  for (const f of match.IIS_FIELDS) for (const n of match.numbersIn(r[f])) for (const c of idx.byIis.get(n) || []) offer(c, 'iis');
  const town = match.townKey(r.city);
  if (town) for (const k of match.namesOf(r.title, r.name)) for (const c of idx.byName.get(k) || []) if (match.townKey(c.municipality) === town) offer(c, 'name');
  return [...found.values()].sort((a, b) => (b.linked - a.linked) || String(b.novIssued || b.dateDocketed).localeCompare(String(a.novIssued || a.dateDocketed)));
}

async function rejectedPairs() {
  const rows = await getDb().collection(match.MATCHES).find({ status: 'rejected' }, { projection: { caseId: 1, serial: 1 } }).toArray();
  return new Set(rows.map((m) => `${m.caseId}|${m.serial}`));
}

/**
 * The cases of one province (or, null, of every one) and the pairs a legal
 * user rejected, ready to look an establishment up in. Kept until the docket
 * changes: opening a record read its whole province's cases each time.
 */
const docketIndex = (key) =>
  store.cached(`${store.CACHE}nov-index:${key || 'all'}`, async () => {
    const [cases, rejected] = await Promise.all([store.cases().find(key ? { province: key } : {}, { projection: CASE_FIELDS }).toArray(), rejectedPairs()]);
    return { idx: indexCases(cases), rejected };
  });

/**
 * The provinces' establishments with a case in the docket: { [serial]: cases }.
 * `keys`: the provinces to read, every one when it holds them all.
 */
async function forProvinces(reg, keys) {
  const [rows, { idx, rejected }] = await Promise.all([
    reg.find({ ...(provinceFilter(keys) || {}), sort_key: { $nin: [null, ''] } }, { projection: REGISTER_FIELDS }).toArray(),
    docketIndex(keys.length === 1 ? keys[0] : null),
  ]);
  const out = {};
  for (const r of rows) {
    const list = casesFor(r, idx, rejected);
    if (list.length) out[r.sort_key] = list;
  }
  return out;
}

/**
 * A province page's answer, as it is sent: { establishments, canOpen }.
 * `province`: the register's province name or the docket's key ('all' for every
 * one); `allowed`: the provinces the account may see; `full`: it holds the
 * Legal Docket. Worked out once for everyone who sees the same.
 */
async function provinceAnswer(year, province, { allowed = PROVINCE_KEYS, full = false } = {}) {
  await store.ready();
  const one = province === 'all' ? null : match.provinceKeyOf(province) || (schema.PROVINCE_KEYS.includes(province) ? province : null);
  const keys = PROVINCE_KEYS.filter((k) => allowed.includes(k) && (province === 'all' || k === one));
  if (!keys.length) return jsonAnswer.pack({ establishments: {}, canOpen: full });
  const reg = await caseService.registerFor(year);
  const answers = await store.cached(`${store.NOV_CACHE}${reg.collectionName}:${keys.join(',')}`, async () => {
    const found = await forProvinces(reg, keys);
    const seen = (f) => jsonAnswer.pack({ establishments: Object.fromEntries(Object.entries(found).map(([serial, cases]) => [serial, asSeenBy(cases, f)])), canOpen: f });
    return { full: await seen(true), brief: await seen(false) };
  });
  return full ? answers.full : answers.brief;
}

/** One establishment's cases (its Legal tab), linked and detected, as the account may see them. */
async function forEstablishment(year, serial, { allowed = PROVINCE_KEYS, full = false } = {}) {
  await store.ready();
  const reg = await caseService.registerFor(year);
  const scope = provinceFilter(allowed);
  const r = await reg.findOne({ ...(scope || {}), sort_key: String(serial || '') }, { projection: REGISTER_FIELDS });
  if (!r) {
    // Not in this year's register: its linked cases, to an account that sees every province.
    if (scope) return [];
    return asSeenBy((await match.casesOfEstablishment(serial)).map((c) => ({ ...c, basis: 'linked', basisLabel: BASIS_LABEL.linked, linked: true })), full);
  }
  const { idx, rejected } = await docketIndex(match.provinceKeyOf(r.province));
  return asSeenBy(casesFor(r, idx, rejected), full);
}

module.exports = { provinceAnswer, forEstablishment, brief, BRIEF_FIELDS, BASIS_LABEL, indexCases, casesFor };
