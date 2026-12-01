const express = require('express');
const multer = require('multer');
const { authenticateSession, resolveYearContext, requireDomain, principalOf } = require('../middleware/auth');
const { logActivity } = require('../middleware/activityLog');
const { expensiveLimiter } = require('../config/security');
const { DOMAINS, roleOf } = require('../services/authorization');
const yearService = require('../services/yearService');
const refs = require('../modules/ucds/services/dataReferences');
const audit = require('../shared/services/audit');

// ---------------------------------------------------------------------------
// Universe Central DB › Settings › Data references (1 Dec 2026): each year
// container's reference lists and holidays, where they came from, and how the
// "Total no. of days" fields count (modules/ucds/services/dataReferences).
//
// Every UCDS account reads them (the record windows count days with them);
// the Developer, an Administrator or the Planning Admin imports and edits.
// ---------------------------------------------------------------------------

const router = express.Router();
const ucds = [authenticateSession, requireDomain(DOMAINS.UCDS)];
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } }).single('file');

const canManage = (req) => ['developer', 'admin', 'planning'].includes(roleOf(principalOf(req)));
const actorOf = (req) => {
  const p = principalOf(req) || {};
  return p.username || p.email || p.name || null;
};
const refuse = (res) => res.status(403).json({ message: 'Only the Developer, an Administrator or the Planning Admin changes the data references.' });

/** :year, a year container that exists. */
async function yearParam(req, res, next) {
  const year = Number(req.params.year);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return res.status(400).json({ message: 'Name a year.' });
  if (!(await yearService.getYear(year))) return res.status(404).json({ message: `There is no ${year} container.` });
  req.refYear = year;
  return next();
}

const send = (handler) => async (req, res, next) => {
  try {
    await handler(req, res);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    return next(error);
  }
};

// What the record windows count days with: the active year's rules, every year's holidays.
router.get('/api/ucds/data-references/calendar', ucds, resolveYearContext, send(async (req, res) => res.json(await refs.calendar(req.activeYear))));

// The active year's lists, for the dropdowns.
router.get('/api/ucds/data-references/lists', ucds, resolveYearContext, send(async (req, res) => res.json({ year: req.activeYear, lists: await refs.lists(req.activeYear) })));

// Every year container and what its references hold.
router.get('/api/ucds/data-references', ucds, send(async (req, res) => res.json({ years: await refs.overview(), canManage: canManage(req), defaults: refs.DEFAULT_DAY_COUNT })));

// One year's references in full, and the workbooks they can be read from.
router.get(
  '/api/ucds/data-references/:year',
  ucds,
  yearParam,
  send(async (req, res) => {
    const [references, sources] = await Promise.all([refs.forYear(req.refYear), refs.sourcesFor(req.refYear)]);
    res.json({ references, sources, canManage: canManage(req) });
  })
);

// Save the year's holidays and day-count rules.
router.put(
  '/api/ucds/data-references/:year',
  ucds,
  yearParam,
  logActivity,
  send(async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const references = await refs.save(req.refYear, { holidays: req.body?.holidays, dayCount: req.body?.dayCount }, actorOf(req));
    await audit.record(req, { domain: 'ucds', action: 'data-references', label: `Data references for ${req.refYear} saved`, collection: 'ucds-data-references', documentId: `refs:${req.refYear}` }).catch(() => {});
    return res.json({ references });
  })
);

// Read the year's references from a workbook in the data folder…
router.post(
  '/api/ucds/data-references/:year/import',
  ucds,
  yearParam,
  expensiveLimiter,
  logActivity,
  send(async (req, res) => {
    if (!canManage(req)) return refuse(res);
    const id = String(req.body?.source || '');
    const offered = (await refs.sourcesFor(req.refYear)).find((s) => s.id === id);
    if (!offered) return res.status(400).json({ message: 'Choose one of the workbooks offered.' });
    const result = await refs.importInto(req.refYear, { file: offered.file, files: offered.files, kind: 'folder' }, actorOf(req));
    await audit.record(req, { domain: 'ucds', action: 'data-references-import', label: `Data references for ${req.refYear} read from ${offered.file}`, collection: 'ucds-data-references', documentId: `refs:${req.refYear}` }).catch(() => {});
    return res.json(result);
  })
);

// …or from an uploaded one.
router.post(
  '/api/ucds/data-references/:year/upload',
  ucds,
  yearParam,
  expensiveLimiter,
  upload,
  logActivity,
  send(async (req, res) => {
    if (!canManage(req)) return refuse(res);
    if (!req.file?.buffer) return res.status(400).json({ message: 'Attach an Excel workbook.' });
    if (!/\.xlsx?$/i.test(req.file.originalname || '')) return res.status(400).json({ message: 'Only Excel workbooks (.xlsx, .xls).' });
    const result = await refs.importInto(req.refYear, { buffer: req.file.buffer, file: req.file.originalname, kind: 'upload' }, actorOf(req));
    await audit.record(req, { domain: 'ucds', action: 'data-references-import', label: `Data references for ${req.refYear} read from an upload (${req.file.originalname})`, collection: 'ucds-data-references', documentId: `refs:${req.refYear}` }).catch(() => {});
    return res.json(result);
  })
);

module.exports = router;
