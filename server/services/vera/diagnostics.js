// ---------------------------------------------------------------------------
// VERA's problem check (2 Dec 2026): "what are the problems?", "is anything
// broken?", "why can't I open documents?" — answered from the system's state
// right now, at the depth the person's account allows (services/vera/access).
//
//   The Developer   everything: the database, SQL Server, the NAS and its
//                   bridge, the NAS schedule, units taken down, VERA's own
//                   model errors, mail, device notices, the last server
//                   errors (message and where it was thrown), the slowest
//                   routes, failed file access in the last day, and the data
//                   waiting for a person.
//   Anyone else     only what touches their own work: whether the NAS can be
//                   reached and when it opens, whether their unit is down,
//                   their own refused or failed actions in the last day, and
//                   the work waiting for them. Never a server error, a route,
//                   a stack frame or another person's activity.
// ---------------------------------------------------------------------------

const { connectToMongo, getDb, client } = require('../../config/db');

const PROBLEMS_RE =
  /\b(problems?|issues?|errors?|wrong|broken|failing|fail(ed|s|ure)?|not\s+working|doesn'?t\s+work|won'?t\s+(?:it\s+)?(open|load|work|upload)|can'?t\s+(?:i\s+|we\s+)?(open|upload|file|load|see)|unable\s+to\s+(open|upload|file|load)|down|offline|health|status\s+of|diagnos\w*|what'?s\s+wrong|anything\s+wrong|check\s+(the\s+)?(system|app|server|everything)|slow)\b/i;

const wantsProblems = (message) => PROBLEMS_RE.test(String(message || ''));
const when = (d) => (d ? new Date(d).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const fmt = (n) => new Intl.NumberFormat('en-PH').format(n ?? 0);
const UNIT_NAMES = { records: 'Records Unit', legal: 'Legal Services Unit', laboratory: 'Laboratory Unit' };
const settle = async (fn, fallback = null) => {
  try {
    return await fn();
  } catch {
    return fallback;
  }
};

/** Whether files can be filed and opened now, and if not, why and until when. */
async function nasLines() {
  const nas = await settle(() => require('../nasAvailability').evaluate());
  if (!nas) return ['- NAS: could not be checked just now.'];
  if (nas.available) return ['- NAS (scanned files): reachable — filing and opening documents work.'];
  return [`- NAS (scanned files): NOT available — ${nas.message || nas.reason}${nas.nextOpensAt ? `; opens again ${when(nas.nextOpensAt)}` : ''}. Searching and editing record details still work.`];
}

async function unitsDownLines(units) {
  const state = await settle(() => require('../ermsAvailability').read(), {});
  return units.filter((u) => state?.[u]?.down).map((u) => `- ${UNIT_NAMES[u]} is taken down for maintenance${state[u].reason ? `: ${state[u].reason}` : ''} (since ${when(state[u].since)}).`);
}

/** Refused or failed actions in the last day: one person's, or everyone's. */
async function failures(username = null, limit = 6) {
  await connectToMongo();
  const since = new Date(Date.now() - 24 * 3600 * 1000);
  const filter = { success: false, $or: [{ timestamp: { $gte: since } }, { createdAt: { $gte: since } }], ...(username ? { username } : {}) };
  const col = getDb().collection('app-logs');
  const [total, rows] = await Promise.all([
    col.countDocuments(filter),
    col.find(filter, { projection: { username: 1, operation: 1, actionLabel: 1, detail: 1, message: 1, serialNo: 1, fileName: 1, timestamp: 1, createdAt: 1 } }).sort({ _id: -1 }).limit(limit).toArray(),
  ]);
  return { total, rows };
}

async function developerBlock() {
  const out = ['SYSTEM CHECK (for the Developer), as of now:'];
  // The database.
  const t0 = Date.now();
  const db = await settle(async () => {
    await connectToMongo();
    await client.db('admin').command({ ping: 1 });
    return Date.now() - t0;
  });
  out.push(db != null ? `- MongoDB: up (${db} ms ping).` : '- MongoDB: NOT answering.');
  const sql = await settle(() => require('../euSql').status());
  if (sql?.configured) {
    out.push(sql.ok ? `- SQL Server: up (${sql.ms} ms, ${sql.database}, schema ${sql.schemaVersion || '—'}${sql.pending?.length ? `, ${sql.pending.length} migration(s) not applied: ${sql.pending.join(', ')}` : ''}${sql.changed?.length ? `, changed after applying: ${sql.changed.join(', ')}` : ''}).` : `- SQL Server: FAILING — ${sql.code}: ${sql.message}`);
  } else out.push('- SQL Server: not configured.');
  // The NAS and its bridge.
  out.push(...(await nasLines()));
  const bridge = await settle(() => require('../nasBridge').status());
  if (bridge && bridge.up !== null && bridge.up !== undefined) out.push(`- NAS watch: last probe ${bridge.up ? 'up' : 'DOWN'}${bridge.checkedAt ? ` at ${when(bridge.checkedAt)}` : ''}${bridge.bridge ? `; bridge ${bridge.bridge.up ? 'up' : 'DOWN'}` : ''}${bridge.error ? ` — ${String(bridge.error).slice(0, 160)}` : ''}.`);
  out.push(...(await unitsDownLines(['records', 'legal', 'laboratory'])));
  // VERA herself, mail, device notices.
  const vera = await settle(() => getDb().collection('app-config').findOne({ _id: 'vera-settings' }, { projection: { enabled: 1, lastError: 1, lastErrorAt: 1, lastSuccessfulConnectionAt: 1 } }));
  if (vera) out.push(`- VERA: ${vera.enabled === false ? 'switched OFF' : 'on'}; last model answer ${when(vera.lastSuccessfulConnectionAt)}${vera.lastError && (!vera.lastSuccessfulConnectionAt || new Date(vera.lastErrorAt) > new Date(vera.lastSuccessfulConnectionAt)) ? `; LAST ERROR ${when(vera.lastErrorAt)}: ${String(vera.lastError).slice(0, 200)}` : ''}.`);
  out.push(`- Email: ${require('../mailer').isConfigured() ? 'configured' : 'NOT configured — sign-up approvals, resets and the Document Portal email fallback cannot send'}.`);
  const pushes = await settle(() => getDb().collection('push-subscriptions').countDocuments({ paused: { $ne: true } }), 0);
  out.push(`- Device notices: ${fmt(pushes)} device(s) subscribed${pushes ? '' : ' — nobody gets notices with E-Universe closed; ask the units to press "Turn on" on their desk or the bell'}.`);
  // Server errors since the process started.
  const errors = require('../../shared/middleware/errorHandler').recentErrors();
  if (errors.length) {
    out.push(`- Server errors since this server started: ${errors.length}${errors.length >= 50 ? '+' : ''}. Latest:`);
    for (const e of errors.slice(0, 8)) out.push(`  · ${when(e.at)} ${e.method} ${e.path} → ${e.status}${e.code ? ` ${e.code}` : ''}: ${e.message}${e.where ? ` (at ${e.where})` : ''}`);
  } else out.push('- Server errors since this server started: none.');
  // The slowest routes, and the ones that errored.
  const timing = await settle(() => require('../../shared/middleware/requestTiming').summary(40));
  if (timing?.routes?.length) {
    const slow = timing.routes.filter((r) => r.slow > 0).slice(0, 5);
    const erroring = timing.routes.filter((r) => r.errors > 0).sort((a, b) => b.errors - a.errors).slice(0, 5);
    if (slow.length) out.push(`- Slow routes (over ${timing.slowRequestMs} ms): ${slow.map((r) => `${r.route} max ${r.maxMs} ms ×${r.slow}`).join('; ')}.`);
    if (erroring.length) out.push(`- Routes answering errors: ${erroring.map((r) => `${r.route} ×${r.errors}`).join('; ')}.`);
    if (timing.longestStallMs > 200) out.push(`- Longest event-loop stall: ${timing.longestStallMs} ms.`);
  }
  // Failed file access in the last day, everyone's.
  const f = await settle(() => failures(null, 6), { total: 0, rows: [] });
  out.push(`- Refused or failed actions in the last 24 hours: ${fmt(f.total)}${f.total ? ':' : '.'}`);
  for (const r of f.rows) out.push(`  · ${when(r.timestamp || r.createdAt)} ${r.username || '(no one)'} · ${r.operation || r.actionLabel || '—'}${r.serialNo ? ` ${r.serialNo}` : ''}${r.detail || r.message ? ` — ${String(r.detail || r.message).slice(0, 140)}` : ''}`);
  // Data waiting for a person.
  const [flagged, intake, portalPending] = await Promise.all([
    settle(() => getDb().collection('erms-records').countDocuments({ 'dataQuality.clean': false }), null),
    settle(() => getDb().collection('ucds-register-intake').countDocuments({ status: 'pending' }), null),
    settle(() => getDb().collection('portal-requests').countDocuments({ status: 'pending' }), null),
  ]);
  out.push(`- Waiting for a person: ${[flagged != null ? `${fmt(flagged)} ERMS record(s) needing review` : null, intake != null ? `${fmt(intake)} ECC(s) in Register intake` : null, portalPending != null ? `${fmt(portalPending)} Document Portal request(s) to decide` : null].filter(Boolean).join('; ') || 'nothing counted'}.`);
  return out;
}

async function staffBlock(p) {
  const out = ['WHAT MAY AFFECT YOUR WORK, as of now:'];
  if (p.domains.includes('erms')) out.push(...(await nasLines()));
  out.push(...(await unitsDownLines(p.units)));
  const f = await settle(() => failures(p.username, 5), { total: 0, rows: [] });
  out.push(`- Your refused or failed actions in the last 24 hours: ${fmt(f.total)}${f.total ? ':' : '.'}`);
  for (const r of f.rows) out.push(`  · ${when(r.timestamp || r.createdAt)} · ${r.operation || r.actionLabel || '—'}${r.serialNo ? ` ${r.serialNo}` : ''}${r.fileName ? ` (${r.fileName})` : ''}${r.detail || r.message ? ` — ${String(r.detail || r.message).slice(0, 140)}` : ''}`);
  // Their own pending work.
  if (p.areas.records) {
    const scope = p.allProvinces ? {} : { 'location.province': { $in: p.provinces.view } };
    const flagged = await settle(() => getDb().collection('erms-records').countDocuments({ 'dataQuality.clean': false, ...scope }), null);
    if (flagged) out.push(`- ${fmt(flagged)} record(s) in your provinces need review (ERMS › Records, "Needs review").`);
  }
  if (p.areas.intake) {
    const scope = p.allProvinces ? {} : { province: { $in: p.provinces.view } };
    const intake = await settle(() => getDb().collection('ucds-register-intake').countDocuments({ status: 'pending', ...scope }), null);
    if (intake) out.push(`- ${fmt(intake)} ECC(s) from Records wait in Register intake.`);
  }
  if (p.areas.portal) {
    const portal = require('../../modules/portal/services/portalService');
    const user = { username: p.username, permission: p.role, ermsUnit: p.unit, domains: p.domains };
    const sources = portal.sourcesFor(user);
    const pending = sources.length ? await settle(() => getDb().collection('portal-requests').countDocuments({ status: 'pending', ...portal.inReach(sources) }), null) : null;
    if (pending) out.push(`- ${fmt(pending)} Document Portal request(s) wait for your unit's decision.`);
  }
  if (out.length === 1) out.push('- Nothing found that affects your work right now.');
  out.push('- Anything else that looks wrong (an error on a screen, something missing) is for the Developer: say what the screen showed.');
  return out;
}

/** The block for a question about problems, at the account's depth; null when it asks about none. */
async function problemsFor(message, p) {
  if (!p || !wantsProblems(message)) return null;
  const lines = p.role === 'developer' ? await developerBlock() : await staffBlock(p);
  return lines.join('\n');
}

module.exports = { wantsProblems, problemsFor, failures };
