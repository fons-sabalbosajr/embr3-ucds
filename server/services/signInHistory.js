const { connectToMongo, getDb } = require('../config/db');
const euSql = require('./euSql');

// ---------------------------------------------------------------------------
// Sign-in history: who signed in and out, when, and from which address.
//
// The desktop ERMS kept this for every unit (tb_user_history and
// tb_employees_history: "Logged In" / "Logged Out", with the IP address).
// The application only kept login-status — whether someone is signed in now
// — which is overwritten at every sign-in and says nothing about yesterday.
//
// Where it lives (phase B2, server/sql/README.md): MongoDB's sign-in-history
// collection, SQL Server's eu.sign_in_history, or both while moving, as
// app-config/euniverse-sql.stores.signInHistory says ('mongo' | 'dual' |
// 'sql'). Entries expire after SIGN_IN_HISTORY_DAYS (two years by default):
// MongoDB by a TTL index, SQL Server by a daily purge here.
// ---------------------------------------------------------------------------

const COLLECTION = 'sign-in-history';
const STORE = 'signInHistory';
const TABLE = 'eu.sign_in_history';
const RETENTION_DAYS = Math.max(30, Number(process.env.SIGN_IN_HISTORY_DAYS) || 730);

const collection = () => getDb().collection(COLLECTION);

async function ensureIndexes() {
  await connectToMongo();
  await collection().createIndex({ at: 1 }, { expireAfterSeconds: RETENTION_DAYS * 86400, name: 'expire' });
  await collection().createIndex({ username: 1, at: -1 });
}

let writer = null;
const sqlWriter = () =>
  writer ||
  (writer = euSql.createBatchWriter({
    table: TABLE,
    columns: [
      ['mongo_id', euSql.sql.Char(24)],
      ['occurred_at', euSql.sql.DateTime2(3)],
      ['event', euSql.sql.VarChar(16)],
      ['user_id', euSql.sql.NVarChar(64)],
      ['username', euSql.sql.NVarChar(128)],
      ['name', euSql.sql.NVarChar(200)],
      ['ip', euSql.sql.VarChar(64)],
      ['user_agent', euSql.sql.NVarChar(200)],
    ],
  }));

/** The SQL row for an entry (the shape MongoDB stores). */
const toRow = (e, mongoId = null) => ({
  mongo_id: mongoId,
  occurred_at: e.at,
  event: e.event,
  user_id: e.userId,
  username: e.username,
  name: e.name,
  ip: e.ip,
  user_agent: e.userAgent,
});

let lastPurge = 0;
function purgeLater() {
  if (Date.now() - lastPurge < 24 * 3600 * 1000) return;
  lastPurge = Date.now();
  const cutoff = new Date(Date.now() - RETENTION_DAYS * 86400 * 1000);
  // Small batches, so the purge never holds the table for long.
  euSql
    .query(`DELETE TOP (5000) FROM ${TABLE} WHERE occurred_at < @cutoff`, { cutoff: [euSql.sql.DateTime2(3), cutoff] })
    .catch((error) => console.warn('[SQL] sign-in history purge skipped:', error.message));
}

/**
 * Record a sign-in or sign-out. Never throws: a failure here must not stop
 * anyone signing in, and is logged instead.
 *
 * @param {'sign-in'|'sign-out'} event
 */
async function record(req, user, event) {
  const entry = {
    event,
    userId: user?._id ? String(user._id) : user?.userId ? String(user.userId) : null,
    username: user?.username || null,
    name: user?.name || null,
    ip: req?.ip || null,
    // Enough to tell a browser from a script; the full string is noise.
    userAgent: String(req?.get?.('user-agent') || '').slice(0, 120) || null,
    at: new Date(),
  };
  try {
    const mode = await euSql.storeMode(STORE);
    let mongoId = null;
    if (mode !== 'sql') {
      await connectToMongo();
      mongoId = String((await collection().insertOne(entry)).insertedId);
    }
    if (mode !== 'mongo') {
      sqlWriter().add(toRow(entry, mongoId));
      purgeLater();
    }
  } catch (error) {
    console.error('SIGN-IN HISTORY WRITE FAILED:', event, error.message);
  }
}

/**
 * The history, newest first. `usernames` limits it to those accounts (a
 * unit's staff); `since` to a period.
 */
async function list({ usernames = null, since = null, q = '', limit = 100 } = {}) {
  const top = Math.min(Math.max(Number(limit) || 100, 1), 1000);
  if (Array.isArray(usernames) && !usernames.length) return [];

  if ((await euSql.storeMode(STORE)) === 'sql') {
    await sqlWriter().flush(); // what was just recorded is in the answer
    const params = { top: [euSql.sql.Int, top] };
    const where = [];
    if (Array.isArray(usernames)) {
      const names = usernames.slice(0, 500).map((u, i) => {
        params[`u${i}`] = [euSql.sql.NVarChar(128), String(u)];
        return `@u${i}`;
      });
      where.push(`username IN (${names.join(', ')})`);
    }
    if (since) {
      params.since = [euSql.sql.DateTime2(3), new Date(since)];
      where.push('occurred_at >= @since');
    }
    if (q) {
      params.q = [euSql.sql.NVarChar(200), `%${String(q).replace(/[[%_]/g, '[$&]')}%`];
      where.push('(username LIKE @q OR name LIKE @q OR ip LIKE @q)');
    }
    const rows = (
      await euSql.query(
        `SELECT TOP (@top) event, user_id AS userId, username, name, ip, user_agent AS userAgent, occurred_at AS at
         FROM ${TABLE} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY occurred_at DESC`,
        params
      )
    ).recordset;
    return rows;
  }

  await connectToMongo();
  const filter = {};
  if (Array.isArray(usernames)) filter.username = { $in: usernames };
  if (since) filter.at = { $gte: since };
  if (q) {
    const rx = new RegExp(String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ username: rx }, { name: rx }, { ip: rx }];
  }
  return collection().find(filter, { projection: { _id: 0 } }).sort({ at: -1 }).limit(top).toArray();
}

// ── Data management (2 Dec 2026): Admin Settings › Sign-in History ─────────
//
// The history as data: filtered (text, account, event, period), paged and
// counted on the server; summed up (per day, per account); exported; and,
// for the Developer, entries removed — chosen ones, or everything before a
// date. Read from SQL Server when the store mode is 'sql', MongoDB
// otherwise; a removal reaches both.

const { ObjectId } = require('mongodb');

const EVENTS = ['sign-in', 'sign-out'];
const usesSql = async () => (await euSql.storeMode(STORE)) === 'sql';
const escapeRx = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const likeText = (s) => `%${String(s).replace(/[[%_]/g, '[$&]')}%`;

function criteria({ q = '', usernames = null, event = null, from = null, to = null } = {}) {
  return {
    q: String(q || '').trim().slice(0, 120),
    usernames: Array.isArray(usernames) && usernames.length ? usernames.slice(0, 500).map(String) : null,
    event: EVENTS.includes(event) ? event : null,
    from: from && !Number.isNaN(Date.parse(from)) ? new Date(from) : null,
    to: to && !Number.isNaN(Date.parse(to)) ? new Date(to) : null,
  };
}

function sqlWhere(c) {
  const params = {};
  const where = [];
  if (c.usernames) {
    const marks = c.usernames.map((u, i) => {
      params[`u${i}`] = [euSql.sql.NVarChar(128), u];
      return `@u${i}`;
    });
    where.push(`username IN (${marks.join(', ')})`);
  }
  if (c.event) {
    params.event = [euSql.sql.VarChar(16), c.event];
    where.push('event = @event');
  }
  if (c.from) {
    params.from = [euSql.sql.DateTime2(3), c.from];
    where.push('occurred_at >= @from');
  }
  if (c.to) {
    params.to = [euSql.sql.DateTime2(3), c.to];
    where.push('occurred_at <= @to');
  }
  if (c.q) {
    params.q = [euSql.sql.NVarChar(200), likeText(c.q)];
    where.push('(username LIKE @q OR name LIKE @q OR ip LIKE @q OR user_agent LIKE @q)');
  }
  return { clause: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

function mongoFilter(c) {
  const filter = {};
  if (c.usernames) filter.username = { $in: c.usernames };
  if (c.event) filter.event = c.event;
  if (c.from || c.to) filter.at = { ...(c.from ? { $gte: c.from } : {}), ...(c.to ? { $lte: c.to } : {}) };
  if (c.q) {
    const rx = new RegExp(escapeRx(c.q), 'i');
    filter.$or = [{ username: rx }, { name: rx }, { ip: rx }, { userAgent: rx }];
  }
  return filter;
}

/** One page of the history, newest first, with how many match. Ids are "sql-<n>" or a MongoDB id. */
async function query(input = {}, { page = 1, pageSize = 50 } = {}) {
  const c = criteria(input);
  const size = Math.min(Math.max(Number(pageSize) || 50, 1), 10000);
  const skip = (Math.max(Number(page) || 1, 1) - 1) * size;
  if (await usesSql()) {
    await sqlWriter().flush();
    const { clause, params } = sqlWhere(c);
    const [count, rows] = await Promise.all([
      euSql.query(`SELECT COUNT_BIG(*) AS n FROM ${TABLE} ${clause}`, params),
      euSql.query(
        `SELECT id, event, user_id AS userId, username, name, ip, user_agent AS userAgent, occurred_at AS at FROM ${TABLE} ${clause}
         ORDER BY occurred_at DESC, id DESC OFFSET @skip ROWS FETCH NEXT @size ROWS ONLY`,
        { ...params, skip: [euSql.sql.Int, skip], size: [euSql.sql.Int, size] }
      ),
    ]);
    return { total: Number(count.recordset[0].n), items: rows.recordset.map((r) => ({ ...r, id: `sql-${r.id}` })) };
  }
  await connectToMongo();
  const filter = mongoFilter(c);
  const [total, docs] = await Promise.all([collection().countDocuments(filter), collection().find(filter).sort({ at: -1, _id: -1 }).skip(skip).limit(size).toArray()]);
  return { total, items: docs.map(({ _id, ...d }) => ({ ...d, id: String(_id) })) };
}

/** For the filters: sign-ins, sign-outs, accounts, addresses, per day (latest 30 days of it), the busiest accounts. */
async function summary(input = {}) {
  const c = criteria(input);
  if (await usesSql()) {
    await sqlWriter().flush();
    const { clause, params } = sqlWhere(c);
    // Days in Philippine time.
    const day = 'CONVERT(char(10), DATEADD(hour, 8, occurred_at), 23)';
    const [totals, days, people] = await Promise.all([
      euSql.query(
        `SELECT SUM(CASE WHEN event = 'sign-in' THEN 1 ELSE 0 END) AS signIns, SUM(CASE WHEN event = 'sign-out' THEN 1 ELSE 0 END) AS signOuts,
                COUNT(DISTINCT username) AS accounts, COUNT(DISTINCT ip) AS addresses, MIN(occurred_at) AS first, MAX(occurred_at) AS last
         FROM ${TABLE} ${clause}`,
        params
      ),
      euSql.query(`SELECT TOP 30 ${day} AS day, SUM(CASE WHEN event = 'sign-in' THEN 1 ELSE 0 END) AS signIns, COUNT(DISTINCT username) AS accounts FROM ${TABLE} ${clause} GROUP BY ${day} ORDER BY day DESC`, params),
      euSql.query(`SELECT TOP 10 username, MAX(name) AS name, SUM(CASE WHEN event = 'sign-in' THEN 1 ELSE 0 END) AS signIns, MAX(occurred_at) AS last FROM ${TABLE} ${clause} GROUP BY username ORDER BY signIns DESC`, params),
    ]);
    const t = totals.recordset[0] || {};
    return {
      signIns: Number(t.signIns || 0),
      signOuts: Number(t.signOuts || 0),
      accounts: Number(t.accounts || 0),
      addresses: Number(t.addresses || 0),
      first: t.first || null,
      last: t.last || null,
      byDay: days.recordset.map((d) => ({ day: d.day, signIns: Number(d.signIns), accounts: Number(d.accounts) })).reverse(),
      byAccount: people.recordset.map((p) => ({ username: p.username, name: p.name, signIns: Number(p.signIns), last: p.last })),
    };
  }
  await connectToMongo();
  const match = mongoFilter(c);
  const isIn = { $cond: [{ $eq: ['$event', 'sign-in'] }, 1, 0] };
  const isOut = { $cond: [{ $eq: ['$event', 'sign-out'] }, 1, 0] };
  const [[t], days, people] = await Promise.all([
    collection().aggregate([{ $match: match }, { $group: { _id: null, signIns: { $sum: isIn }, signOuts: { $sum: isOut }, accounts: { $addToSet: '$username' }, addresses: { $addToSet: '$ip' }, first: { $min: '$at' }, last: { $max: '$at' } } }]).toArray(),
    collection().aggregate([{ $match: match }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$at', timezone: '+08:00' } }, signIns: { $sum: isIn }, accounts: { $addToSet: '$username' } } }, { $sort: { _id: -1 } }, { $limit: 30 }]).toArray(),
    collection().aggregate([{ $match: match }, { $group: { _id: '$username', name: { $max: '$name' }, signIns: { $sum: isIn }, last: { $max: '$at' } } }, { $sort: { signIns: -1 } }, { $limit: 10 }]).toArray(),
  ]);
  return {
    signIns: t?.signIns || 0,
    signOuts: t?.signOuts || 0,
    accounts: t?.accounts?.length || 0,
    addresses: t?.addresses?.length || 0,
    first: t?.first || null,
    last: t?.last || null,
    byDay: days.map((d) => ({ day: d._id, signIns: d.signIns, accounts: d.accounts.length })).reverse(),
    byAccount: people.map((p) => ({ username: p._id, name: p.name, signIns: p.signIns, last: p.last })),
  };
}

/** Remove chosen entries (ids from query()), from both stores. Returns how many went. */
async function remove(ids = []) {
  const list = (Array.isArray(ids) ? ids : []).map(String).slice(0, 1000);
  const sqlIds = list.map((id) => /^sql-(\d+)$/.exec(id)?.[1]).filter(Boolean).map(Number);
  const mongoIds = list.filter((id) => /^[a-f\d]{24}$/i.test(id));
  const sqlOn = await euSql.isConfigured();
  let removed = 0;
  if (sqlIds.length && sqlOn) {
    const params = {};
    const marks = sqlIds.map((n, i) => {
      params[`i${i}`] = [euSql.sql.BigInt, n];
      return `@i${i}`;
    });
    removed += (await euSql.query(`DELETE FROM ${TABLE} WHERE id IN (${marks.join(', ')})`, params)).rowsAffected[0] || 0;
  }
  if (mongoIds.length) {
    await connectToMongo();
    removed += (await collection().deleteMany({ _id: { $in: mongoIds.map((id) => new ObjectId(id)) } })).deletedCount || 0;
    if (sqlOn) {
      const params = {};
      const marks = mongoIds.map((id, i) => {
        params[`m${i}`] = [euSql.sql.Char(24), id];
        return `@m${i}`;
      });
      await euSql.query(`DELETE FROM ${TABLE} WHERE mongo_id IN (${marks.join(', ')})`, params).catch(() => {});
    }
  }
  return removed;
}

/** Count (dryRun), or remove, every entry before a date — from both stores. */
async function purgeBefore(before, { dryRun = true } = {}) {
  const cutoff = new Date(before);
  if (Number.isNaN(cutoff.getTime())) throw new Error('Choose a date.');
  const out = { before: cutoff, mongo: 0, sql: 0, removed: 0 };
  await connectToMongo();
  out.mongo = await collection().countDocuments({ at: { $lt: cutoff } });
  const sqlOn = await euSql.isConfigured();
  const c = { c: [euSql.sql.DateTime2(3), cutoff] };
  if (sqlOn) out.sql = Number((await euSql.query(`SELECT COUNT_BIG(*) AS n FROM ${TABLE} WHERE occurred_at < @c`, c)).recordset[0].n);
  if (!dryRun) {
    if (out.mongo) out.removed += (await collection().deleteMany({ at: { $lt: cutoff } })).deletedCount || 0;
    if (sqlOn && out.sql) out.removed += (await euSql.query(`DELETE FROM ${TABLE} WHERE occurred_at < @c`, c)).rowsAffected[0] || 0;
  }
  return out;
}

module.exports = { COLLECTION, STORE, TABLE, RETENTION_DAYS, EVENTS, ensureIndexes, record, list, toRow, query, summary, remove, purgeBefore };
