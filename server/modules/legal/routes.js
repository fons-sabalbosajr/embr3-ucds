const express = require('express');
const multer = require('multer');
const { authenticateSession, requireDomain, resolveYearContext, principalOf } = require('../../middleware/auth');
const jsonAnswer = require('../../shared/services/jsonAnswer');
const { DOMAINS, LEGAL_ACCESS, hasLegalAccess, legalAccessOf } = require('../../services/authorization');
const { expensiveLimiter } = require('../../config/security');
const { logActivity } = require('../../middleware/activityLog');
const schema = require('./services/schema');
const store = require('./services/store');
const caseService = require('./services/caseService');
const importService = require('./services/importService');
const reports = require('./services/reports');
const check = require('./services/check');
const tables = require('./services/tables');
const matchService = require('./services/matchService');
const { connectToMongo, collections, ObjectId } = require('../../config/db');
const { badRequest } = require('../../shared/middleware/errorHandler');

// ---------------------------------------------------------------------------
// The Legal Docket's API (3 Dec 2026), under /api/legal.
//
// Everything needs the Legal Docket (an account's Legal Docket access, see
// services/authorization.js legalAccessOf); writing a case needs Encode, and
// settings, imports, VERA's fixes, year containers and the tables' shape
// need Manage. The year is in the address and must be one of the docket's
// containers (store.yearOf).
// ---------------------------------------------------------------------------

const router = express.Router();
const base = [authenticateSession, requireDomain(DOMAINS.LEGAL)];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } }).single('file');

const LEVEL_WORDS = { edit: 'encode in', manage: 'manage' };
const level = (wanted) => (req, res, next) =>
  hasLegalAccess(principalOf(req), wanted) ? next() : res.status(403).json({ code: 'LEGAL_ACCESS', message: `Your account may not ${LEVEL_WORDS[wanted] || 'use'} the Legal Docket. Ask the administrator for access.` });
const withYear = async (req, res, next) => {
  try {
    req.legalYear = await store.yearOf(req.params.year);
    next();
  } catch (error) {
    next(error);
  }
};
const year = [...base, withYear];
const edit = level(LEGAL_ACCESS.EDIT);
const manage = level(LEGAL_ACCESS.MANAGE);
const wrap = (fn) => async (req, res, next) => {
  try {
    const out = await fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (error) {
    next(error);
  }
};
const me = (req) => principalOf(req);
// A write that succeeded tells every open Legal Docket screen (services/legalLive.js).
const legalLive = require('./services/legalLive');
const live = (what) => (req, res, next) => {
  res.on('finish', () => {
    if (res.statusCode < 400) legalLive.changed(Number(req.params.year) || null, what);
  });
  next();
};

// The Google account a legal user opens the case folders with (3 Dec 2026):
// kept on their own account, so Drive opens as that account (authuser=…).
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
// The legal user's own settings on their account: the Google account for the
// case folders, and the name they preside under at technical conferences (the
// TC alarm rings for their conferences only; their account name when unset).
async function accountOf(req) {
  const id = me(req)?.userId;
  if (!id || !ObjectId.isValid(String(id))) return {};
  await connectToMongo();
  return (await collections.users.findOne({ _id: new ObjectId(String(id)) }, { projection: { googleDriveEmail: 1, legalOfficerName: 1, name: 1 } })) || {};
}

// ── What the screens are drawn from ────────────────────────────────────────
router.get('/api/legal/meta', base, wrap(async (req) => {
  const years = await store.listYears();
  const settings = await store.readSettings();
  const latest = years[years.length - 1]?.year;
  return {
    provinces: schema.PROVINCES,
    sections: schema.SECTIONS,
    tabs: schema.TABS,
    merges: schema.MERGES,
    fields: schema.FIELDS,
    listLabels: schema.LIST_LABELS,
    settings,
    // The days the days processed skips: Data References' holidays with the docket's own.
    holidays: latest ? await store.holidaysFor(latest, settings) : settings.holidays,
    years,
    // Requests for approval waiting, per year (Register matches).
    pendingMatches: Object.fromEntries(await Promise.all(years.map(async (y) => [y.year, (await matchService.counts(y.year)).pending]))),
    access: legalAccessOf(me(req)),
    ...(await (async () => {
      const a = await accountOf(req);
      return { driveEmail: a.googleDriveEmail || '', me: { name: a.name || me(req)?.name || '', officerName: a.legalOfficerName || '' } };
    })()),
  };
}));

router.put('/api/legal/me/officer', base, wrap(async (req) => {
  const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const id = me(req)?.userId;
  if (!id || !ObjectId.isValid(String(id))) throw badRequest('Sign in again to set your name.', 'NO_ACCOUNT');
  await connectToMongo();
  await collections.users.updateOne({ _id: new ObjectId(String(id)) }, name ? { $set: { legalOfficerName: name } } : { $unset: { legalOfficerName: '' } });
  return { officerName: name };
}));

router.put('/api/legal/me/drive-email', base, wrap(async (req) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  if (email && !EMAIL_RE.test(email)) throw badRequest('That is not an email address.', 'EMAIL_INVALID');
  const id = me(req)?.userId;
  if (!id || !ObjectId.isValid(String(id))) throw badRequest('Sign in again to set your Google account.', 'NO_ACCOUNT');
  await connectToMongo();
  await collections.users.updateOne({ _id: new ObjectId(String(id)) }, email ? { $set: { googleDriveEmail: email } } : { $unset: { googleDriveEmail: '' } });
  return { driveEmail: email };
}));

router.get('/api/legal/years', base, wrap(async () => ({ years: await store.listYears() })));
router.post('/api/legal/years', base, manage, live('years'), logActivity, wrap(async (req) => ({ years: await store.addYear(req.body?.year, me(req)) })));

router.get('/api/legal/settings', base, wrap(async () => ({ settings: await store.readSettings() })));
router.put('/api/legal/settings', base, manage, live('settings'), logActivity, wrap(async (req) => ({ settings: await store.saveSettings(req.body || {}, me(req)) })));

// Who holds the Legal Docket (Settings › Access): every account with its level and
// where the level comes from. Read by whoever manages the docket; changed by the
// Developer or an Administrator (PUT /api/users/:id/legal-access), as in User Accounts.
router.get('/api/legal/access', base, manage, wrap(async (req) => {
  const { canAccessAllYears, roleOf, ermsUnitOf } = require('../../services/authorization');
  await connectToMongo();
  const users = await collections.users.find({}, { projection: { name: 1, username: 1, email: 1, permission: 1, ermsUnit: 1, legalAccess: 1, division: 1 } }).toArray();
  return {
    canGrant: canAccessAllYears(me(req)),
    accounts: users
      .map((u) => ({ id: String(u._id), name: u.name || '', username: u.username, email: u.email || '', division: u.division || '', type: roleOf(u), ermsUnit: ermsUnitOf(u), level: legalAccessOf(u), set: u.legalAccess || null, byType: canAccessAllYears(u) }))
      .sort((a, b) => ['manage', 'edit', 'view', 'none'].indexOf(a.level) - ['manage', 'edit', 'view', 'none'].indexOf(b.level) || a.name.localeCompare(b.name)),
  };
}));

// ── Cases ────────────────────────────────────────────────────────────────
router.get('/api/legal/:year/cases', year, wrap(async (req, res) => {
  await jsonAnswer.send(req, res, await caseService.listAnswer(req.legalYear, { province: req.query.province }));
}));
router.get('/api/legal/:year/cases/:id', year, wrap(async (req) => ({ case: await caseService.get(req.legalYear, req.params.id) })));
router.get('/api/legal/:year/cases/:id/history', year, wrap(async (req) => ({ history: await caseService.history(req.legalYear, req.params.id) })));
// The documents ERMS Legal filed under the case's docket number (services/ermsLink.js).
router.get('/api/legal/:year/cases/:id/erms-documents', year, wrap(async (req) => require('./services/ermsLink').documentsFor(me(req), req.legalYear, req.params.id)));
router.post('/api/legal/:year/cases', year, edit, live('cases'), logActivity, wrap(async (req) => ({ case: await caseService.create(me(req), req.legalYear, req.body || {}) })));
router.patch('/api/legal/:year/cases/:id', year, edit, live('cases'), wrap(async (req) => caseService.update(me(req), req.legalYear, req.params.id, req.body?.values || {})));
router.delete('/api/legal/:year/cases/:id', year, manage, live('cases'), logActivity, wrap(async (req) => caseService.remove(me(req), req.legalYear, req.params.id)));
router.get('/api/legal/:year/next-docket', year, edit, wrap(async (req) => caseService.nextDocket(me(req), req.legalYear, String(req.query.province || ''))));
router.get('/api/legal/:year/suggest', year, wrap(async (req) => ({ items: await caseService.suggest(req.legalYear, { field: String(req.query.field || ''), q: req.query.q, province: req.query.province }) })));
router.get('/api/legal/:year/activity', year, wrap(async (req) => ({ items: await caseService.activity(req.legalYear, { limit: req.query.limit, by: req.query.by, action: req.query.action }) })));

// ── Reports ──────────────────────────────────────────────────────────────
router.get('/api/legal/:year/summary', year, wrap(async (req) => reports.summary(req.legalYear)));
router.get('/api/legal/:year/dashboard', year, wrap(async (req) => reports.dashboard(req.legalYear)));
router.get('/api/legal/:year/tc', year, wrap(async (req) => ({ items: await reports.tcSchedule(req.legalYear, { from: req.query.from, to: req.query.to, province: req.query.province }) })));

// ── The workbook: in and out ─────────────────────────────────────────────
// GET: a province's docket (or all); POST { ids }: the cases ticked in a table, in the same layout.
const exportDocket = wrap(async (req, res) => {
  const province = String(req.query.province || req.body?.province || 'all');
  const ids = Array.isArray(req.body?.ids) ? new Set(req.body.ids.map(String)) : null;
  let list = await caseService.list(req.legalYear, { province: ids ? 'all' : province });
  if (ids) list = list.filter((c) => ids.has(c.id));
  const buffer = importService.workbookOf(list, { province: ids ? 'all' : province });
  const name = `${req.legalYear} DOCKETING SYSTEM${ids ? ` - ${list.length} selected` : province !== 'all' ? ` - ${schema.provinceOf(province)?.label || province}` : ''}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('X-Export-Rows', String(list.length));
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Rows');
  res.send(buffer);
});
router.get('/api/legal/:year/export.xlsx', year, expensiveLimiter, exportDocket);
router.post('/api/legal/:year/export.xlsx', year, expensiveLimiter, exportDocket);
router.get('/api/legal/workbooks', base, manage, wrap(async () => ({ workbooks: importService.listWorkbooks() })));
router.post('/api/legal/:year/import', base, manage, expensiveLimiter, upload, live('import'), logActivity, wrap(async (req) => {
  // The year need not exist yet: importing a year's workbook makes its container.
  const y = Number(req.params.year);
  const provinces = req.body?.provinces ? String(req.body.provinces).split(',').filter(Boolean) : undefined;
  return importService.importWorkbook(me(req), y, { file: req.body?.file, buffer: req.file?.buffer, mode: req.body?.mode === 'update' ? 'update' : 'new', provinces });
}));

// ── VERA's check ─────────────────────────────────────────────────────────
router.get('/api/legal/:year/check', year, wrap(async (req) => ({ report: await check.latest(req.legalYear), groups: check.GROUPS })));
router.post('/api/legal/:year/check', year, edit, expensiveLimiter, wrap(async (req) => ({ report: await check.run(me(req), req.legalYear) })));
router.post('/api/legal/:year/check/apply', year, manage, live('cases'), logActivity, wrap(async (req) => check.apply(me(req), req.legalYear, req.body || {})));
router.post('/api/legal/:year/check/undo', year, manage, live('cases'), logActivity, wrap(async (req) => check.undo(me(req), req.legalYear, req.body || {})));

// ── Matches with the Universe Central DB, for a legal user's approval ────
router.get('/api/legal/:year/matches', year, wrap(async (req) => ({ items: await matchService.list(req.legalYear, { status: req.query.status, caseId: req.query.caseId }), counts: await matchService.counts(req.legalYear) })));
router.post('/api/legal/:year/matches/scan', year, edit, expensiveLimiter, live('matches'), logActivity, wrap(async (req) => matchService.scan(me(req), req.legalYear)));
router.post('/api/legal/:year/matches/:id/decide', year, edit, live('matches'), logActivity, wrap(async (req) => matchService.decide(me(req), req.legalYear, req.params.id, req.body || {})));
router.post('/api/legal/:year/cases/:id/unlink', year, edit, live('matches'), logActivity, wrap(async (req) => matchService.unlink(me(req), req.legalYear, req.params.id)));

// The Universe Central DB's side: an establishment's record lists the Legal
// Docket cases linked to it (approved matches), and detected (the same docket,
// PAB case, IIS report, or firm in the town). Read with the register's own
// access, year and provinces. An account without the Legal Docket is told only
// that there is an NOV, never the case (services/legalNov.js).
const legalNov = require('./services/legalNov');
const register = [authenticateSession, requireDomain(DOMAINS.UCDS), resolveYearContext];
const novView = (req) => ({ allowed: req.provinceKeys, full: hasLegalAccess(me(req), LEGAL_ACCESS.VIEW) });
router.get('/api/ucds/legal-cases', register, wrap(async (req) => {
  const view = novView(req);
  return { cases: await legalNov.forEstablishment(req.activeYear, req.query.serial, view), canOpen: view.full };
}));
// A province's establishments with a case (an NOV) in the Legal Docket: { serial: cases }.
router.get('/api/ucds/legal-nov', register, wrap(async (req, res) => {
  await jsonAnswer.send(req, res, await legalNov.provinceAnswer(req.activeYear, String(req.query.province || ''), novView(req)));
}));

// ── The year's own tables ────────────────────────────────────────────────
router.get('/api/legal/:year/tables', year, wrap(async (req) => ({ items: await tables.list(req.legalYear) })));
router.post('/api/legal/:year/tables', year, manage, logActivity, wrap(async (req) => ({ item: await tables.create(req.legalYear, req.body || {}, me(req)) })));
router.patch('/api/legal/:year/tables/:id', year, manage, logActivity, wrap(async (req) => ({ item: await tables.update(req.legalYear, req.params.id, req.body || {}, me(req)) })));
router.delete('/api/legal/:year/tables/:id', year, manage, logActivity, wrap(async (req) => tables.remove(req.legalYear, req.params.id, { actor: me(req), anyone: true })));
router.get('/api/legal/:year/tables/:id/content', year, wrap(async (req) => {
  const t = await tables.read(req.legalYear, req.params.id);
  return { ...t, canEdit: hasLegalAccess(me(req), LEGAL_ACCESS.EDIT), canExport: true };
}));
router.put('/api/legal/:year/tables/:id/columns', year, edit, logActivity, wrap(async (req) => ({ columns: await tables.saveColumns(req.legalYear, req.params.id, req.body?.columns, me(req)) })));
router.post('/api/legal/:year/tables/:id/rows', year, edit, logActivity, wrap(async (req) => tables.addRows(req.legalYear, req.params.id, req.body?.rows, me(req))));
router.patch('/api/legal/:year/tables/:id/rows/:rowId', year, edit, wrap(async (req) => ({ row: await tables.updateRow(req.legalYear, req.params.id, req.params.rowId, req.body?.values, me(req)) })));
router.post('/api/legal/:year/tables/:id/rows/delete', year, edit, logActivity, wrap(async (req) => tables.deleteRows(req.legalYear, req.params.id, req.body?.ids)));
router.post('/api/legal/:year/tables/:id/export.xlsx', year, expensiveLimiter, wrap(async (req, res) => {
  const item = (await tables.list(req.legalYear)).find((t) => t.id === req.params.id && t.kind === 'table');
  if (!item) return res.status(404).json({ message: 'No such table in this year.' });
  const { buffer, rows } = tables.workbookOf({ ...req.body, title: item.label });
  const name = `Legal-${req.legalYear}-${item.label}`.replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(0, 80) || 'table';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
  res.setHeader('X-Export-Rows', String(rows));
  res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Rows');
  return res.send(buffer);
}));

module.exports = router;
