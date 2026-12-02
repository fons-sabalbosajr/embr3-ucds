// ---------------------------------------------------------------------------
// VERA's further sources (2 Dec 2026), beside figures.js and lookup.js: the
// parts of E-Universe she could not read before, each for the person asking
// under services/vera/access:
//
//   me          "who am I", "what can I see", "my provinces" — the account
//   intake      ECCs waiting in Register intake, by province — Planning,
//               the Developer, an Administrator (their provinces)
//   activity    the audit trail: the person's own recent actions; anyone's
//               (named, or everyone's latest) for the admin domain
//   sign-ins    the person's own; anyone's for the admin domain
//   messages    the person's own unread ERMS messages
//
// Each block is plain lines VERA may quote, computed only when the question
// is about it. Nothing here is cached between people.
// ---------------------------------------------------------------------------

const { connectToMongo, getDb } = require('../../config/db');
const { PROVINCES } = require('../provinces');
const access = require('./access');

const fmt = (n) => new Intl.NumberFormat('en-PH').format(n ?? 0);
const when = (d) => (d ? new Date(d).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : '—');
const provinceLabel = (k) => PROVINCES.find((p) => p.key === k)?.label || k || 'no province';

const TOPICS = {
  me: /\b(who\s+am\s+i|my\s+(account|role|access|provinces?|unit|permissions?|rights)|what\s+(can|may)\s+i\s+(see|do|access|open)|am\s+i\s+allowed|do\s+i\s+have\s+access|what\s+is\s+my\s+(role|access))\b/i,
  intake: /\b(register\s+intake|intake|new\s+eccs?|amended\s+eccs?|eccs?\s+(from|filed\s+by)\s+records|to\s+add\s+to\s+the\s+register)\b/i,
  activity: /\b(what\s+did\s+(i|\S+)\s+(do|change|edit|add|delete)|my\s+(recent\s+)?(activity|actions|edits|changes)|activity|audit|history\s+of|who\s+(edited|changed|deleted|added|updated))\b/i,
  signIns: /\b(sign(ed)?[-\s]?ins?|log(ged)?[-\s]?ins?|last\s+(signed|logged)\s+in|who\s+(is|was|are|were)\s+(online|signed\s+in|logged\s+in))\b/i,
  messages: /\b(my\s+messages?|inbox|unread|any\s+messages?)\b/i,
  // "only 3 pages of the ECC", "adjust the 3 pages to make it 5 in the ERMS", "PDF viewing".
  pages: { test: (m) => /\bpdf\s+view(ing|er)?\b|\bpage\s+limit\b/i.test(m) || (/\bpages?\b/i.test(m) && /\b(pdf|scans?|ecc|cnc|documents?|view\w*|see|seen|shown|limit\w*|erms|portal|requesters?|adjust|increase|more|\d+)\b/i.test(m)) },
};

const UNIT_NAMES = { records: 'Records Unit', legal: 'Legal Services Unit', laboratory: 'Laboratory Unit' };

/** The page limits as set now: the person's units', their own account's; every account's for an administrator. */
async function pagesBlock(p) {
  const unitSettings = require('../../modules/erms/services/unitSettingsService');
  const documentPages = require('../documentPages');
  const units = p.areas.accounts || p.role === 'developer' ? ['records', 'legal', 'laboratory'] : p.units;
  const out = ['Document page limits, as set now:'];
  for (const u of units) {
    const cfg = await unitSettings.forUnit(u).catch(() => null);
    const limit = Number(cfg?.pdfViewing?.previewPageLimit) || 0;
    out.push(`- ${UNIT_NAMES[u]} — Pages shown to requesters (Settings › ERMS › PDF Viewing): ${limit ? `the first ${limit} page${limit === 1 ? '' : 's'}` : 'every page (0)'}`);
  }
  await connectToMongo();
  const me = await getDb().collection('users').findOne({ username: p.username }, { projection: { documentPages: 1, permission: 1 } });
  if (p.role === 'developer') out.push('- You (the Developer): every page, always — no limit applies to the Developer.');
  else {
    const s = me?.documentPages?.mode || 'all';
    out.push(`- Your account (User Accounts › Manage access › Document pages): ${s === 'custom' ? `${me.documentPages.count} pages` : s === 'limited' ? "Limited — your unit's number above" : 'All pages'}`);
    const mine = documentPages.pageLimitFor(me || {}, 0);
    if (!mine && s !== 'limited') out.push('- So in E-Universe you see every page; the limit above is for Document Portal requesters.');
  }
  if (p.areas.accounts) {
    const set = await getDb().collection('users').find({ 'documentPages.mode': { $in: ['limited', 'custom'] } }, { projection: { username: 1, name: 1, documentPages: 1 } }).toArray();
    out.push(`- Accounts with a page limit: ${set.length ? set.map((u) => `${u.name || u.username} (${u.documentPages.mode === 'custom' ? `${u.documentPages.count} pages` : 'Limited'})`).join(', ') : 'none — every account sees every page'}`);
  }
  return out;
}

/** Which of these sources the message is about. */
function topicsOf(message) {
  const m = String(message || '');
  return Object.fromEntries(Object.entries(TOPICS).map(([k, rx]) => [k, rx.test(m)]));
}

function meBlock(p) {
  return ['Your account (from your sign-in):', ...access.identityLines(p)];
}

async function intakeBlock(p) {
  const intake = require('./registerIntake');
  await connectToMongo();
  const col = getDb().collection(intake.COLLECTION);
  const scope = p.allProvinces ? {} : { province: { $in: p.provinces.view } };
  const [byProvince, latest] = await Promise.all([
    col.aggregate([{ $match: { status: 'pending', ...scope } }, { $group: { _id: { province: '$province', kind: '$kind' }, n: { $sum: 1 } } }]).toArray(),
    col.find({ status: 'pending', ...scope }, { projection: { serialNo: 1, kind: 1, permitNumber: 1, proponentName: 1, provinceLabel: 1, filedAt: 1 } }).sort({ filedAt: -1 }).limit(8).toArray(),
  ]);
  const total = byProvince.reduce((a, r) => a + r.n, 0);
  const per = new Map();
  for (const r of byProvince) {
    const k = provinceLabel(r._id.province);
    const e = per.get(k) || { new: 0, amended: 0 };
    e[r._id.kind === 'amended' ? 'amended' : 'new'] += r.n;
    per.set(k, e);
  }
  return [
    `Register intake (ECCs the Records Unit filed, waiting for Planning${p.allProvinces ? '' : ', your provinces'}):`,
    `- Waiting: ${fmt(total)}`,
    per.size ? `- By province: ${[...per].map(([k, e]) => `${k}: ${e.new} new, ${e.amended} amended`).join('; ')}` : '',
    ...latest.map((e) => `- ${e.kind === 'amended' ? 'Amended' : 'New'} ECC ${e.permitNumber || e.serialNo} — ${e.proponentName || '—'} (${e.provinceLabel || '—'}), filed ${when(e.filedAt)}`),
    total ? '- Review them in Universe Central DB › Register intake.' : '',
  ].filter(Boolean);
}

/** Recent audit entries for one account (or everyone), newest first, across the tabs. */
async function recentActivity(username, limit = 10) {
  const auditLog = require('../auditLog');
  const pages = await Promise.all(auditLog.CATEGORY_KEYS.map((k) => auditLog.list(k, { username: username || undefined, pageSize: limit }).catch(() => null)));
  return pages
    .flatMap((pg, i) => (pg?.items || []).map((it) => ({ ...it, tab: auditLog.CATEGORIES[auditLog.CATEGORY_KEYS[i]].label })))
    .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
    .slice(0, limit);
}

async function activityBlock(p, named) {
  const targets = p.areas.accounts ? (named.length ? named.slice(0, 2) : /\b(i|my|me)\b/i.test(String(p._message || '')) ? [{ username: p.username, name: p.name }] : [null]) : [{ username: p.username, name: p.name }];
  const out = [];
  for (const t of targets) {
    const rows = await recentActivity(t?.username || null, 10);
    out.push(`Recent activity in the audit trail — ${t ? `${t.name || t.username}${t.username === p.username ? ' (you)' : ''}` : 'everyone'}:`);
    if (!rows.length) out.push('- Nothing recorded.');
    for (const r of rows) out.push(`- ${when(r.timestamp)} · ${t ? '' : `${r.name || r.username} · `}${r.tab} · ${r.summary || r.actionLabel || r.actionType}${r.serialNo ? ` (${r.serialNo})` : ''}`);
  }
  return out;
}

async function signInsBlock(p, named) {
  const history = require('../signInHistory');
  const everyone = p.areas.accounts && !named.length && !/\b(i|my|me)\b/i.test(String(p._message || ''));
  const usernames = p.areas.accounts ? (named.length ? named.map((u) => u.username) : everyone ? null : [p.username]) : [p.username];
  const rows = await history.list({ usernames, limit: everyone ? 15 : 8 });
  const label = everyone ? 'everyone' : usernames.length === 1 && usernames[0] === p.username ? 'you' : named.map((u) => u.name || u.username).join(', ');
  const out = [`Sign-ins — ${label} (newest first):`];
  if (!rows.length) out.push('- None recorded.');
  for (const r of rows) out.push(`- ${when(r.at)} · ${everyone || usernames.length > 1 ? `${r.name || r.username} · ` : ''}${r.event || 'sign-in'}`);
  if (p.areas.accounts) {
    await connectToMongo();
    const online = await getDb().collection('users').find({ status: 'online' }, { projection: { username: 1, name: 1 } }).limit(30).toArray();
    out.push(`- Online now: ${online.length ? online.map((u) => u.name || u.username).join(', ') : 'no one'}`);
  }
  return out;
}

async function messagesBlock(p) {
  const messages = require('../../modules/erms/services/messageService');
  const unread = await messages.unreadCount({ username: p.username });
  return [`Your ERMS messages: ${fmt(unread)} unread. Open them from the envelope icon beside the bell.`];
}

/**
 * The lines for a question, or null when it is about none of these.
 * @param {object} p  access.profileOf(user)
 */
async function blocksFor(message, p) {
  if (!p) return null;
  const t = topicsOf(message);
  // "What are the problems?": at the account's depth (services/vera/diagnostics).
  const diagnostics = require('./diagnostics');
  t.problems = diagnostics.wantsProblems(message);
  if (!Object.values(t).some(Boolean)) return null;
  const named = t.activity || t.signIns ? (p.areas.accounts ? await access.othersNamed(message, p) : []) : [];
  const ctx = { ...p, _message: message };
  const jobs = [];
  if (t.me) jobs.push(Promise.resolve(meBlock(p)));
  if (t.intake && p.areas.intake) jobs.push(intakeBlock(p));
  if (t.activity) jobs.push(activityBlock(ctx, named));
  if (t.signIns) jobs.push(signInsBlock(ctx, named));
  if (t.messages && p.domains.includes('erms')) jobs.push(messagesBlock(p));
  if (t.pages && (p.domains.includes('erms') || p.areas.accounts)) jobs.push(pagesBlock(p));
  if (t.problems) jobs.push(diagnostics.problemsFor(message, p).then((text) => (text ? text.split('\n') : [])));
  if (!jobs.length) return null;
  const blocks = (await Promise.allSettled(jobs)).filter((r) => r.status === 'fulfilled' && r.value?.length).map((r) => r.value.join('\n'));
  return blocks.length ? blocks.join('\n\n') : null;
}

module.exports = { topicsOf, blocksFor, recentActivity };
