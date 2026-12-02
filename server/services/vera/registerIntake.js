// ---------------------------------------------------------------------------
// Register intake (2 Dec 2026): ECCs the Records Unit files, for the Planning
// Unit to add to the Universe Central DB register.
//
// The Records Unit files the ECC; the register is Planning's. Until now a
// clerk who filed a new ECC had to tell Planning by hand, and an amended ECC
// never reached the register at all. Now:
//
//   1. Records files a new ECC (not an attachment) or an amended ECC.
//      services here raise() an intake entry, and the Planning Unit staff
//      who hold that province are told at once (services/notifier) and see
//      it in the bell.
//   2. Planning opens it (Universe Central DB › Register intake). VERA has
//      already read it against the active year's register: whether the ECC
//      Ref No is there (an amendment updates that establishment), whether a
//      firm of the same name is (a possible duplicate), and the register row
//      she would write from the record.
//   3. Planning approves (or dismisses). VERA writes the row, or updates the
//      establishment for an amendment, and links the ERMS record to it.
//
// A new ECC that already links to the register when it is filed is in the
// register: nothing to raise. An amended ECC is always raised, since the
// register's establishment needs its new number and date.
//
// Every write remembers what it changed (before), so the record of what VERA
// did on Planning's approval is complete.
// ---------------------------------------------------------------------------

const { ObjectId } = require('mongodb');
const { connectToMongo, getDb } = require('../../config/db');
const { PROVINCES, userProvinceKeys, userWritableProvinceKeys } = require('../provinces');
const { roleOf, canAccessAllYears, ROLES } = require('../authorization');
const pm = require('../../modules/ucds/services/permitMatch');
const { candidatePattern } = require('../../modules/ucds/services/registryService');
const { namesAgree, wordsOf } = require('./registerLinks');

const COLLECTION = 'ucds-register-intake';
const RECORDS = 'erms-records';
// The register ERMS links point into (modules/ucds/services/registryService).
const SHARED_REGISTER = 'ucds-data';
const INTAKE_TYPES = ['ecc-original', 'ecc-amended'];
// Native uploads this recent are picked up if they were filed before intake
// existed (or while it was failing).
const BACKFILL_DAYS = 30;
const SYNC_EVERY_MS = 10 * 60 * 1000;

const PREFIX = { aurora: 'AU', bataan: 'BA', bulacan: 'BU', nuevaEcija: 'NE', pampanga: 'PA', tarlac: 'TA', zambales: 'ZA' };
const byKey = new Map(PROVINCES.map((p) => [p.key, p]));

const collection = () => getDb().collection(COLLECTION);
const records = () => getDb().collection(RECORDS);

/** Who may decide intake: the Planning Unit, the Developer and the legacy Administrator. */
const mayDecide = (user) => [ROLES.PLANNING, ROLES.DEVELOPER, ROLES.ADMIN].includes(roleOf(user));

/** The provinces a person's intake list covers: null for every province. */
function scopeOf(user) {
  if (!user || canAccessAllYears(user)) return null;
  return userProvinceKeys(user);
}

/** Whether a filed record is one Planning should hear about. */
function qualifies(record) {
  if (!record || record.isAttachment || record.parentSerialNo) return false;
  if (!INTAKE_TYPES.includes(record.permit?.type)) return false;
  // A new ECC that already found its establishment is in the register.
  if (record.permit.type === 'ecc-original' && record.ucdsRef?.sortKey && !record.ucdsRef.unmatched) return false;
  return true;
}

const kindOf = (record) => (record.permit?.type === 'ecc-amended' ? 'amended' : 'new');

/** The intake entry for a record: the facts Planning decides on, copied once. */
function entryOf(record, by) {
  return {
    serialNo: record.serialNo,
    recordId: record._id || null,
    kind: kindOf(record),
    permitType: record.permit?.type || null,
    permitLabel: record.permit?.label || null,
    permitNumber: record.permit?.number || null,
    refs: (record.permit?.refs || []).map((r) => r?.number).filter(Boolean),
    processSource: record.permit?.processSource || null,
    dateApproved: record.permit?.dateApproved || null,
    dateAmended: record.permit?.dateAmended || null,
    proponentName: record.proponentName || null,
    projectTitle: record.projectTitle || null,
    projectType: record.project?.type === 'Others' ? record.project?.otherType || record.project?.type : record.project?.type || null,
    province: record.location?.province || null,
    provinceLabel: record.location?.provinceLabel || byKey.get(record.location?.province)?.label || null,
    city: record.location?.city || null,
    barangay: record.location?.barangay || null,
    street: record.location?.street || null,
    lat: record.location?.lat ?? null,
    long: record.location?.long ?? null,
    linkedTo: record.ucdsRef?.sortKey && !record.ucdsRef.unmatched ? record.ucdsRef.sortKey : null,
    filedBy: by || record.document?.uploadedBy || record.createdBy || null,
    filedAt: record.createdAt || new Date(),
    status: 'pending',
    createdAt: new Date(),
  };
}

/** Planning staff who hold this province (and are not the one who filed it). */
async function planners(provinceKey, except) {
  await connectToMongo();
  const rows = await getDb()
    .collection('users')
    .find({ permission: ROLES.PLANNING, username: { $ne: except || null } })
    .toArray();
  return rows.filter((u) => !provinceKey || userProvinceKeys(u).includes(provinceKey)).map((u) => u.username);
}

/**
 * Raise an intake entry for a record just filed. Idempotent per serial: a
 * record raised twice keeps its first entry (and its decision).
 * Returns the entry, or null when the record needs none.
 */
async function raise(record, { by = null, notify = true } = {}) {
  if (!qualifies(record)) return null;
  await connectToMongo();
  const entry = entryOf(record, by);
  const res = await collection().updateOne({ serialNo: entry.serialNo }, { $setOnInsert: entry }, { upsert: true });
  if (!res.upsertedCount) return null; // already raised
  if (notify) {
    const notifier = require('../notifier');
    const what = entry.kind === 'amended' ? 'Amended ECC' : 'New ECC';
    notifier.notifyLater(() => planners(entry.province, by), {
      title: `${what} filed: add it to the register?`,
      body: `${entry.proponentName || 'A proponent'}${entry.projectTitle ? ` — ${entry.projectTitle}` : ''} (${entry.permitNumber || entry.serialNo}, ${entry.provinceLabel || 'no province'}). VERA has it ready for the Universe Central DB.`,
      url: '/e-universe/ucds/register-intake',
      kind: 'register-intake',
      tag: `register-intake-${entry.serialNo}`,
    });
    notifier.broadcast('ucds:intake', {});
  }
  return entry;
}

/** raise(), not awaited: filing a document never waits on, or fails for, intake. */
function raiseLater(record, by) {
  setImmediate(() => raise(record, { by }).catch((err) => console.warn('[register intake]', err.message)));
}

let lastSync = 0;
/**
 * Pick up native uploads from the last BACKFILL_DAYS that have no entry —
 * filed before intake existed, or while raising failed. Quietly: no notice
 * for each, the bell's count says it. Throttled.
 */
async function sync({ force = false } = {}) {
  if (!force && Date.now() - lastSync < SYNC_EVERY_MS) return 0;
  lastSync = Date.now();
  await connectToMongo();
  const since = new Date(Date.now() - BACKFILL_DAYS * 86400000);
  const candidates = await records()
    .find(
      { legacySource: 'ucds-erms', isAttachment: { $ne: true }, 'permit.type': { $in: INTAKE_TYPES }, createdAt: { $gte: since } },
      { projection: { serialNo: 1, permit: 1, proponentName: 1, projectTitle: 1, project: 1, location: 1, ucdsRef: 1, isAttachment: 1, parentSerialNo: 1, document: 1, createdBy: 1, createdAt: 1 } }
    )
    .limit(500)
    .toArray();
  const wanted = candidates.filter(qualifies);
  if (!wanted.length) return 0;
  const known = new Set((await collection().find({ serialNo: { $in: wanted.map((r) => r.serialNo) } }, { projection: { serialNo: 1 } }).toArray()).map((e) => e.serialNo));
  let raised = 0;
  for (const r of wanted.filter((x) => !known.has(x.serialNo))) {
    if (await raise(r, { notify: false })) raised += 1;
  }
  return raised;
}

const scopeFilter = (scope) => (Array.isArray(scope) ? { province: { $in: scope } } : {});

async function count(user) {
  await sync().catch(() => 0);
  return collection().countDocuments({ status: 'pending', ...scopeFilter(scopeOf(user)) });
}

async function list(user, { status = 'pending', page = 1, pageSize = 25 } = {}) {
  await sync().catch(() => 0);
  const size = Math.min(Math.max(Number(pageSize) || 25, 1), 100);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * size;
  const filter = { ...scopeFilter(scopeOf(user)), ...(status === 'all' ? {} : { status: ['pending', 'approved', 'dismissed'].includes(status) ? status : 'pending' }) };
  const [total, items] = await Promise.all([
    collection().countDocuments(filter),
    collection().find(filter).sort({ status: -1, filedAt: -1 }).skip(skip).limit(size).toArray(),
  ]);
  return { total, items: items.map((e) => ({ ...e, _id: String(e._id) })) };
}

// ── VERA's reading of an entry against the register ─────────────────────────

/** "10/20/2022", the register's way of writing a date. */
function registerDate(d) {
  if (!d) return null;
  const x = new Date(d);
  if (Number.isNaN(x.getTime())) return null;
  return `${String(x.getMonth() + 1).padStart(2, '0')}/${String(x.getDate()).padStart(2, '0')}/${x.getFullYear()}`;
}

const numbersOf = (entry) => [...new Set([entry.permitNumber, ...(entry.refs || [])].filter(Boolean))];

/** Establishments in the register this entry's ECC Ref No(s) name. */
async function byNumber(register, entry) {
  const patterns = numbersOf(entry).flatMap((n) => [pm.clean(n), ...pm.numbersIn(n)]).map(candidatePattern).filter(Boolean);
  if (!patterns.length) return [];
  const rows = await register
    .find({ $or: patterns.map((rx) => ({ ecc_cnc: rx })) }, { projection: { sort_key: 1, name: 1, title: 1, province: 1, ecc_cnc: 1, city: 1, date_approved: 1, date_amended: 1 } })
    .limit(100)
    .toArray();
  if (!rows.length) return [];
  const index = pm.buildIndex(rows);
  // Every establishment the number could mean — an ambiguous number (two
  // establishments share it) is listed whole, so no duplicate is hidden;
  // the one the matcher is sure of comes first.
  const hits = new Map();
  for (const n of numbersOf(entry)) {
    const sure = pm.findMatch(index, n);
    if (sure?.row?.sort_key) hits.set(sure.row.sort_key, { ...sure.row, matchedOn: sure.strategy, number: n, sure: true });
    for (const c of pm.candidatesOf(index, n)) {
      if (!hits.has(c.row.sort_key)) hits.set(c.row.sort_key, { ...c.row, matchedOn: c.strategy, number: n, sure: false });
    }
  }
  return [...hits.values()].sort((a, b) => Number(b.sure) - Number(a.sure));
}

/** Establishments in the province with the same proponent: possible duplicates. */
async function byName(register, entry) {
  const words = wordsOf(entry.proponentName).sort((a, b) => b.length - a.length);
  if (!words.length) return [];
  const p = byKey.get(entry.province);
  const rx = new RegExp(words[0].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
  const rows = await register
    .find({ ...(p ? { province: new RegExp(`^\\s*${p.value.replace('_', '[ _]')}\\s*$`, 'i') } : {}), $or: [{ name: rx }, { title: rx }] }, { projection: { sort_key: 1, name: 1, title: 1, province: 1, ecc_cnc: 1, city: 1 } })
    .limit(80)
    .toArray();
  return rows.filter((r) => namesAgree(entry.proponentName, r.name || '') || namesAgree(entry.proponentName, r.title || '')).slice(0, 10);
}

/** The next register key in the province: BU-05615 after BU-05614. */
async function nextSortKey(register, provinceKey) {
  const prefix = PREFIX[provinceKey];
  if (!prefix) return null;
  const rows = await register.find({ sort_key: new RegExp(`^${prefix}-\\d+$`) }, { projection: { sort_key: 1 } }).toArray();
  const max = rows.reduce((m, r) => Math.max(m, Number(String(r.sort_key).split('-')[1]) || 0), 0);
  return `${prefix}-${String(max + 1).padStart(5, '0')}`;
}

async function nextIdNo(register) {
  const top = await register.find({ id_no: { $type: 'number' } }, { projection: { id_no: 1 } }).sort({ id_no: -1 }).limit(1).next();
  return (top?.id_no || 0) + 1;
}

/** The register row VERA would write from the record, for a new establishment. */
function rowFrom(entry) {
  const p = byKey.get(entry.province);
  const address = [entry.street, entry.barangay, entry.city, p?.label].filter(Boolean).join(', ');
  return {
    name: entry.proponentName || '',
    title: entry.projectTitle || '',
    ecc_cnc: numbersOf(entry).join(', '),
    permit_process: entry.processSource || '',
    date_approved: registerDate(entry.dateApproved) || '',
    date_amended: registerDate(entry.dateAmended) || '',
    industry_type: entry.projectType || '',
    province: p?.value || '',
    city: entry.city || '',
    brgy: entry.barangay || '',
    address,
    lat: entry.lat ?? null,
    long: entry.long ?? null,
  };
}

/** The changes VERA would make to an establishment for an amended ECC. */
function amendmentOf(entry, row) {
  const have = new Set(pm.numbersIn(row.ecc_cnc || '').map(pm.unpadded));
  const add = numbersOf(entry).filter((n) => !have.has(pm.unpadded(n)));
  return {
    ecc_cnc: add.length ? [row.ecc_cnc, ...add].filter(Boolean).join(', ') : row.ecc_cnc || '',
    date_amended: registerDate(entry.dateAmended) || registerDate(entry.dateApproved) || row.date_amended || '',
    title: row.title || entry.projectTitle || '',
  };
}

async function findEntry(id) {
  await connectToMongo();
  return ObjectId.isValid(id) ? collection().findOne({ _id: new ObjectId(id) }) : null;
}

/**
 * VERA's proposal for one entry, against the active year's register:
 * `update` an establishment the ECC Ref No already names (always for an
 * amendment that has one), else `add` a new one — with the row she would
 * write and any firm of the same name, so a duplicate is seen before it is made.
 */
async function proposal(id, register) {
  const entry = await findEntry(id);
  if (!entry) return null;
  return readingOf(entry, register);
}

/** VERA's reading of an entry (or of entryOf(record), which writes nothing) against a register. */
async function readingOf(entry, register) {
  const [numberHits, nameHits] = await Promise.all([byNumber(register, entry), byName(register, entry)]);
  // The establishment to update: the one the record links to, else the one
  // the number surely names (or the only one it could). Several possible:
  // none chosen, Planning picks.
  const sure = numberHits.filter((h) => h.sure);
  const guess = sure.length === 1 ? sure[0] : numberHits.length === 1 ? numberHits[0] : null;
  // The record's own link names a key in the shared register (ucds-data).
  // Each year's register numbers its establishments itself — NE-00717 is
  // three different firms in ucds-data, -2026 and -2027 — so the link is
  // trusted only in the register it was made against.
  const linked =
    entry.linkedTo && register.collectionName === SHARED_REGISTER
      ? await register.findOne({ sort_key: entry.linkedTo }, { projection: { sort_key: 1, name: 1, title: 1, province: 1, ecc_cnc: 1, city: 1, date_approved: 1, date_amended: 1 } })
      : null;
  const target = linked || guess;
  // The number already in the register means update, never add: adding would
  // make the duplicate this exists to prevent.
  const action = target || numberHits.length ? 'update' : 'add';
  const choices = [...new Map([target, ...numberHits].filter(Boolean).map((r) => [r.sort_key, r])).values()];
  return {
    entry: { ...entry, _id: entry._id ? String(entry._id) : null },
    register: register.collectionName,
    action,
    target,
    // The changes for each establishment Planning may choose to update.
    amendments: Object.fromEntries(choices.map((r) => [r.sort_key, amendmentOf(entry, r)])),
    newRow: numberHits.length ? null : rowFrom(entry),
    fields: target ? amendmentOf(entry, target) : numberHits.length ? null : rowFrom(entry),
    sortKey: target ? target.sort_key : numberHits.length ? null : await nextSortKey(register, entry.province),
    sameNumber: numberHits,
    sameName: nameHits.filter((r) => !numberHits.some((h) => h.sort_key === r.sort_key) && r.sort_key !== target?.sort_key),
  };
}

const EDITABLE = ['name', 'title', 'ecc_cnc', 'permit_process', 'date_approved', 'date_amended', 'industry_type', 'city', 'brgy', 'address'];
const cleanFields = (fields) =>
  Object.fromEntries(EDITABLE.filter((k) => fields && fields[k] !== undefined).map((k) => [k, String(fields[k] ?? '').trim().slice(0, 1000)]));

/** Link the ERMS record to its establishment, as VERA does (registerLinks). */
async function link(entry, row, who) {
  const before = await records().findOne({ serialNo: entry.serialNo }, { projection: { ucdsRef: 1 } });
  if (!before) return { linked: false, before: null };
  const now = new Date();
  const res = await records().updateOne(
    { serialNo: entry.serialNo },
    {
      $set: {
        ucdsRef: {
          sortKey: row.sort_key,
          nameSnapshot: row.name || row.title || null,
          provinceKey: entry.province || null,
          matchedOn: 'vera:intake',
          capturedAt: now,
          unmatched: false,
          linkedBy: `VERA (approved by ${who})`,
        },
        updatedAt: now,
        updatedBy: `VERA (approved by ${who})`,
      },
    }
  );
  if (res.modifiedCount) require('../../shared/services/shortCache').invalidate('erms:records:');
  return { linked: res.modifiedCount > 0, before: before.ucdsRef || null };
}

/**
 * Planning's approval: VERA writes the register row (or updates the
 * establishment) and links the record. `user` must hold the province.
 */
async function approve(id, { action, fields, sortKey } = {}, { user, register }) {
  const entry = await findEntry(id);
  if (!entry) return { ok: false, status: 404, message: 'That intake entry is no longer there.' };
  if (entry.status !== 'pending') return { ok: false, status: 409, message: `Already ${entry.status} by ${entry.decidedBy || 'someone'}.` };
  if (!canAccessAllYears(user) && !userWritableProvinceKeys(user).includes(entry.province)) {
    return { ok: false, status: 403, message: `You cannot write to the ${entry.provinceLabel || 'record\'s'} register.` };
  }
  const who = user.username;
  const now = new Date();
  const wanted = cleanFields(fields);
  let row;
  let before = null;

  if (action === 'update') {
    const fallback = register.collectionName === SHARED_REGISTER ? entry.linkedTo : null;
    const target = await register.findOne({ sort_key: String(sortKey || fallback || '') });
    if (!target) return { ok: false, status: 404, message: `${sortKey || 'That establishment'} is not in the ${register.collectionName} register.` };
    const changes = Object.keys(wanted).length ? wanted : amendmentOf(entry, target);
    before = Object.fromEntries(Object.keys(changes).map((k) => [k, target[k] ?? null]));
    await register.updateOne({ _id: target._id }, { $set: { ...changes, updatedBy: `VERA (approved by ${who})`, updatedAt: now } });
    row = { ...target, ...changes };
  } else {
    // A new establishment — refused when the ECC Ref No is already there:
    // that is a duplicate, and the amendment path is the right one.
    const already = await byNumber(register, entry);
    if (already.length) {
      return { ok: false, status: 409, code: 'IN_REGISTER', message: `${entry.permitNumber} is already in the register as ${already.map((h) => h.sort_key).join(', ')}. Update that establishment instead.`, sameNumber: already };
    }
    const base = { ...rowFrom(entry), ...wanted };
    let key = await nextSortKey(register, entry.province);
    if (!key) return { ok: false, status: 400, message: 'The record has no province, so it has no place in the register. Correct it in ERMS first.' };
    if (await register.findOne({ sort_key: key }, { projection: { _id: 1 } })) key = await nextSortKey(register, entry.province);
    row = {
      id_no: await nextIdNo(register),
      sort_key: key,
      ...base,
      remarks: `Added from ERMS ${entry.serialNo} by VERA, approved by ${who}`,
      source: { erms: entry.serialNo, intake: entry._id, by: 'vera' },
      createdBy: who,
      dateAdded: now,
    };
    await register.insertOne(row);
  }

  // The ERMS record links into the shared register: the row just written
  // when that is the register, else the establishment its number finds
  // there (a year's register keys mean other firms in ucds-data). Found
  // nowhere: left as it is, and the result says so.
  let linkRow = null;
  if (register.collectionName === SHARED_REGISTER) {
    linkRow = row;
  } else {
    const { resolveByPermitNumber } = require('../../modules/ucds/services/registryService');
    for (const n of numbersOf(entry)) {
      const hit = await resolveByPermitNumber(n).catch(() => null);
      if (hit?.sortKey) {
        linkRow = { sort_key: hit.sortKey, name: hit.name };
        break;
      }
    }
  }
  const linked = linkRow ? await link(entry, linkRow, who) : { linked: false, before: null };
  await collection().updateOne(
    { _id: entry._id },
    {
      $set: {
        status: 'approved',
        decidedBy: who,
        decidedAt: now,
        result: { action: action === 'update' ? 'update' : 'add', register: register.collectionName, sortKey: row.sort_key, before, linkBefore: linked.before, linked: linked.linked },
      },
    }
  );
  require('../notifier').broadcast('ucds:intake', {});
  return { ok: true, action: action === 'update' ? 'update' : 'add', sortKey: row.sort_key, register: register.collectionName, linked: linked.linked };
}

async function dismiss(id, { reason } = {}, { user }) {
  const entry = await findEntry(id);
  if (!entry) return { ok: false, status: 404, message: 'That intake entry is no longer there.' };
  if (entry.status !== 'pending') return { ok: false, status: 409, message: `Already ${entry.status} by ${entry.decidedBy || 'someone'}.` };
  if (!canAccessAllYears(user) && !userProvinceKeys(user).includes(entry.province)) {
    return { ok: false, status: 403, message: 'This entry is outside your provinces.' };
  }
  await collection().updateOne(
    { _id: entry._id },
    { $set: { status: 'dismissed', decidedBy: user.username, decidedAt: new Date(), reason: String(reason || '').trim().slice(0, 500) || null } }
  );
  require('../notifier').broadcast('ucds:intake', {});
  return { ok: true };
}

async function ensureIndexes() {
  await connectToMongo();
  await collection().createIndex({ serialNo: 1 }, { unique: true });
  await collection().createIndex({ status: 1, province: 1, filedAt: -1 });
}

module.exports = {
  COLLECTION,
  INTAKE_TYPES,
  mayDecide,
  qualifies,
  entryOf,
  planners,
  raise,
  raiseLater,
  sync,
  count,
  list,
  proposal,
  readingOf,
  approve,
  dismiss,
  registerDate,
  rowFrom,
  amendmentOf,
  ensureIndexes,
};
