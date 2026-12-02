const { connectToMongo, getDb } = require('../config/db');

// ---------------------------------------------------------------------------
// The audit trail, read by sub-application for Admin Settings › Audit Logs.
//
// Everything is in one collection, app-logs. Most entries carry a `domain`
// (nas, erms, ucds, vera, admin), written by middleware/activityLog.js,
// services/nasAudit.js and the module controllers. Two things are not
// recorded that way and are worked out here instead:
//
//   - Document Portal entries are written by the ERMS module, so they say
//     domain: 'erms'; every one of them has an actionType beginning
//     "portal-" (portalController, shareTrail).
//   - Entries from before the domain field existed (September 2026 and
//     earlier) have none. Their paths are UCDS work (postings, surveys,
//     register edits) except the account screens, which are Admin.
//
// The categories are mutually exclusive and checked in this order, so every
// entry appears on exactly one tab: NAS, Document Portal, ERMS, VERA, Admin,
// then UCDS for whatever remains.
//
// What leaves the server is a fixed shape, with request bodies passed through
// redact(): the old /api/logs handed the raw documents, request bodies
// included, to any signed-in account.
// ---------------------------------------------------------------------------

const COLLECTION = 'app-logs';

const ADMIN_PATH = /^\/api\/(users|profile|org-units|admin)(\/|$)/;
const PORTAL_TYPE = /^portal-/;
const PORTAL_PATH = /^\/api\/(erms\/)?portal(\/|$)/;

const NOT_NAS = { domain: { $ne: 'nas' } };
const IS_PORTAL = { $or: [{ actionType: PORTAL_TYPE }, { path: PORTAL_PATH }] };
const NOT_PORTAL = { $nor: [{ actionType: PORTAL_TYPE }, { path: PORTAL_PATH }] };

const CATEGORIES = {
  erms: { label: 'ERMS', filter: { $and: [{ domain: 'erms' }, NOT_PORTAL] } },
  ucds: {
    label: 'UCDS',
    filter: {
      $and: [
        NOT_NAS,
        NOT_PORTAL,
        { $or: [{ domain: 'ucds' }, { domain: null, path: { $not: ADMIN_PATH } }] },
      ],
    },
  },
  portal: { label: 'Document Portal', filter: { $and: [NOT_NAS, IS_PORTAL] } },
  nas: { label: 'NAS', filter: { domain: 'nas' } },
  admin: {
    label: 'Admin',
    filter: { $and: [NOT_PORTAL, { $or: [{ domain: 'admin' }, { domain: null, path: ADMIN_PATH }] }] },
  },
  vera: { label: 'VERA', filter: { $and: [{ domain: 'vera' }, NOT_PORTAL] } },
};

const CATEGORY_KEYS = Object.keys(CATEGORIES);

/** A search term as a literal, case-insensitive pattern: never user-supplied regex. */
const literal = (text) => new RegExp(String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').slice(0, 100), 'i');

/** The MongoDB filter for one tab and its search box, user and date range. */
function buildFilter(category, { q, username, start, end, outcome } = {}) {
  const def = CATEGORIES[category];
  if (!def) return null;
  const and = [def.filter];
  if (username) and.push({ username: String(username) });
  if (q) {
    const re = literal(q);
    and.push({
      $or: ['actionLabel', 'detail', 'message', 'username', 'path', 'serialNo', 'fileName', 'actionType', 'operation'].map((f) => ({ [f]: re })),
    });
  }
  const range = {};
  if (start && !Number.isNaN(Date.parse(start))) range.$gte = new Date(start);
  if (end && !Number.isNaN(Date.parse(end))) range.$lte = new Date(end);
  if (Object.keys(range).length) and.push({ $or: [{ timestamp: range }, { createdAt: range }] });
  if (outcome === 'failed') and.push({ success: false });
  if (outcome === 'ok') and.push({ success: { $ne: false } });
  return and.length === 1 ? and[0] : { $and: and };
}

// Keys whose values must never be shown, at any depth of a request body.
const SECRET_KEY = /pass(word)?|secret|token|^pin$|otp|api[-_]?key|credential|^code$|verification/i;

/** A copy of a request body with secrets hidden, depth and size bounded. */
function redact(value, depth = 0) {
  if (value == null || typeof value !== 'object') {
    return typeof value === 'string' && value.length > 500 ? `${value.slice(0, 500)}…` : value;
  }
  if (depth > 4) return '[…]';
  if (Array.isArray(value)) {
    const out = value.slice(0, 50).map((v) => redact(v, depth + 1));
    if (value.length > 50) out.push(`… ${value.length - 50} more`);
    return out;
  }
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 80)) {
    out[k] = SECRET_KEY.test(k) ? '[hidden]' : redact(v, depth + 1);
  }
  return out;
}

/** Which ERMS unit an entry concerns, from its path: /api/erms/legal/... */
const unitOf = (path) => {
  const m = /^\/api\/erms\/(legal|laboratory)(\/|$)/.exec(path || '');
  if (m) return m[1];
  return /^\/api\/erms\//.test(path || '') ? 'records' : null;
};

// ── People, not processes (2 Dec 2026) ───────────────────────────────────────
//
// The trail had filled with entries no person made: test runs pointed at the
// live database (__test_*, zz-verify-*), probes (tmp.*), demo accounts,
// scripts (cli:*, "Claude Code (maintenance)"), "system" and entries with no
// one at all. The Audit Logs screen now lists only the accounts that exist —
// the people who sign in — and the Developer can remove the rest
// (purgeNonHuman). Entries are still written as before; the screen decides
// what is a person.

let accountsCache = { at: 0, list: [] };
/** The accounts that sign in: [{ username, name, role }]. Cached for a minute. */
async function accounts() {
  if (Date.now() - accountsCache.at < 60000 && accountsCache.list.length) return accountsCache.list;
  await connectToMongo();
  const rows = await getDb().collection('users').find({}, { projection: { username: 1, name: 1, permission: 1 } }).toArray();
  const list = rows.filter((u) => typeof u.username === 'string' && u.username).map((u) => ({ username: u.username, name: u.name || null, role: u.permission || null }));
  accountsCache = { at: Date.now(), list };
  return list;
}
const humanUsernames = async () => (await accounts()).map((a) => a.username);

/** The query for entries made by no current account. */
const notHuman = (humans) => ({ $or: [{ username: { $nin: humans } }, { username: null }] });

/**
 * What an entry says, in words: the legacy middleware wrote request
 * mechanics ("Updated/Modify fields: {…json…}", "Performed action on path:
 * /api/…"), which the table showed raw.
 */
const VERB = { GET: 'Viewed', POST: 'Submitted', PUT: 'Edited', PATCH: 'Edited', DELETE: 'Deleted' };
function pathWords(path) {
  return String(path || '')
    .replace(/^\/api\//, '/')
    .replace(/\/[a-f\d]{24}(?=\/|$)/gi, '/…')
    .replace(/\/[A-Z]{2}-\d+(?=\/|$)/g, '/…');
}
function describe(doc) {
  const label = String(doc.actionLabel || doc.message || '');
  const fields = /^Updated\/Modify fields: (\{[\s\S]*\})$/.exec(label);
  if (fields) {
    try {
      const keys = Object.keys(JSON.parse(fields[1]));
      if (!keys.length) return 'Saved with no field changed';
      return `Changed ${keys.slice(0, 6).join(', ')}${keys.length > 6 ? ` and ${keys.length - 6} more` : ''}`;
    } catch {
      return 'Changed fields';
    }
  }
  const added = /^Added data: (\{[\s\S]*\})$/.exec(label);
  if (added) {
    try {
      const body = JSON.parse(added[1]);
      const what = body.sort_key || body.id_no || body.name || body.title || body.username || null;
      return what ? `Added ${what}` : 'Added a record';
    } catch {
      return 'Added a record';
    }
  }
  const generic = /^Performed action on path: (.*)$/.exec(label);
  if (generic) return `${VERB[doc.method] || doc.method || 'Used'} ${pathWords(generic[1])}`;
  const fetched = /^Fetched data from (.*)$/.exec(label);
  if (fetched) return `Viewed ${fetched[1]}`;
  return label.length > 600 ? `${label.slice(0, 600)}…` : label;
}

/** The fixed shape a screen receives. */
function present(doc, people = null) {
  const label = doc.actionLabel || doc.message || '';
  const person = people?.get(doc.username) || null;
  return {
    _id: String(doc._id),
    timestamp: doc.timestamp || doc.createdAt || doc.date || null,
    username: doc.username || null,
    name: person?.name || null,
    role: person?.role || null,
    summary: describe(doc),
    actionType: doc.actionType || doc.operation || null,
    actionLabel: label.length > 600 ? `${label.slice(0, 600)}…` : label,
    // A Developer's note on the entry (PUT /api/dev/activity-logs/:id).
    message: doc.actionLabel && doc.message ? String(doc.message).slice(0, 600) : null,
    detail: doc.detail || null,
    method: doc.method || null,
    path: doc.path || null,
    success: doc.success === false ? false : doc.success === true ? true : null,
    serialNo: doc.serialNo || null,
    container: doc.container || null,
    fileName: doc.fileName || null,
    unit: unitOf(doc.path),
    ip: doc.ip || null,
    requestData: doc.requestData ? redact(doc.requestData) : null,
  };
}

/** One tab's filter, confined to entries made by people (current accounts). */
const forPeople = (filter, humans) => ({ $and: [filter, { username: { $in: humans } }] });

async function list(category, { page = 1, pageSize = 50, ...criteria } = {}) {
  const filter = buildFilter(category, criteria);
  if (!filter) return null;
  const people = await accounts();
  const humans = people.map((a) => a.username);
  const byName = new Map(people.map((a) => [a.username, a]));
  // UCDS and Admin, once moved (phase B2.2): read from SQL Server.
  const store = require('./activityStore');
  if (await store.readsSql(category)) {
    const out = await store.list(category, { page, pageSize, ...criteria, humans });
    return { ...out, items: out.items.map((i) => ({ ...i, name: byName.get(i.username)?.name || null, role: byName.get(i.username)?.role || null, summary: describe(i) })) };
  }
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 200);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * size;
  await connectToMongo();
  const col = getDb().collection(COLLECTION);
  const scoped = forPeople(filter, humans);
  const [total, docs] = await Promise.all([
    col.countDocuments(scoped),
    col.find(scoped).sort({ timestamp: -1, createdAt: -1, _id: -1 }).skip(skip).limit(size).toArray(),
  ]);
  return { total, items: docs.map((d) => present(d, byName)) };
}

/** Entries per tab: all time, and in the last seven days. People only, as the tabs list them. */
async function summary(now = new Date()) {
  await connectToMongo();
  const col = getDb().collection(COLLECTION);
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const humans = await humanUsernames();
  const store = require('./activityStore');
  const fromSql = (await Promise.all(CATEGORY_KEYS.map((k) => store.readsSql(k)))).some(Boolean) ? await store.summary(now, humans) : null;
  const counts = await Promise.all(
    CATEGORY_KEYS.map(async (key) => {
      if (fromSql && (await store.readsSql(key))) {
        const s = fromSql[key] || { total: 0, week: 0 };
        return [key, { label: CATEGORIES[key].label, total: s.total, week: s.week }];
      }
      const [total, week] = await Promise.all([
        col.countDocuments(forPeople(CATEGORIES[key].filter, humans)),
        col.countDocuments(forPeople(buildFilter(key, { start: weekAgo.toISOString() }), humans)),
      ]);
      return [key, { label: CATEGORIES[key].label, total, week }];
    })
  );
  return Object.fromEntries(counts);
}

/**
 * Entries made by no current account, per tab — and, unless `dryRun`, gone:
 * from MongoDB's app-logs and from SQL Server's eu.activity_log. Returns
 * what was (or would be) removed, and by whom.
 */
async function purgeNonHuman({ dryRun = true } = {}) {
  await connectToMongo();
  const col = getDb().collection(COLLECTION);
  const humans = await humanUsernames();
  if (!humans.length) throw new Error('No accounts were found, so nothing can be told apart. Nothing was removed.');
  const filter = notHuman(humans);
  const [byTab, byActor] = await Promise.all([
    Promise.all(CATEGORY_KEYS.map(async (k) => [k, await col.countDocuments({ $and: [CATEGORIES[k].filter, filter] })])),
    col.aggregate([{ $match: filter }, { $group: { _id: '$username', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 100 }]).toArray(),
  ]);
  const mongo = { total: byTab.reduce((n, [, c]) => n + c, 0), byTab: Object.fromEntries(byTab), byActor: byActor.map((r) => ({ username: r._id ?? null, entries: r.n })) };
  const sql = await require('./activityStore').purgeNonHuman(humans, { dryRun }).catch((e) => ({ error: e.message }));
  let removed = 0;
  if (!dryRun) removed = (await col.deleteMany(filter)).deletedCount || 0;
  return { dryRun, keep: humans, mongo: { ...mongo, removed }, sql };
}

module.exports = { CATEGORIES, CATEGORY_KEYS, buildFilter, redact, present, describe, unitOf, list, summary, accounts, purgeNonHuman, COLLECTION };
