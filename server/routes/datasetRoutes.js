const express = require('express');
const router = express.Router();
const { authenticateSession, resolveYearContext, requireDomain } = require('../middleware/auth');
const { logActivity } = require('../middleware/activityLog');
const { expensiveLimiter } = require('../config/security');
const { DOMAINS } = require('../services/authorization');
const ctrl = require('../controllers/datasetController');
const multer = require('multer');

// An Excel workbook uploaded to make or refill a year table: held in memory,
// read, and dropped (services/datasetService.importUpload). 40 MB covers the
// largest of the Planning Unit's workbooks (17 MB, the 2026 CNC validation).
const workbookUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 40 * 1024 * 1024, files: 1 } }).single('file');

// ---------------------------------------------------------------------------
// UCDS datasets: the year folder's spreadsheets as tables.
//
// The registry is the one route without a year context — the sidebar needs
// every year the account may enter, and it carries names only. Everything
// else is scoped to the session's active year by resolveYearContext, so no
// URL can name a year the account did not select through /api/years/select.
// ---------------------------------------------------------------------------

const ucds = [authenticateSession, requireDomain(DOMAINS.UCDS)];
const scoped = [...ucds, resolveYearContext];

router.get('/api/ucds/datasets/registry', ucds, ctrl.registry);

// Universe Central DB settings: read by every UCDS screen, written by a
// Developer or Administrator, and enforced on the server where they matter.
const { requireRole } = require('../middleware/auth');
router.get('/api/ucds/settings', authenticateSession, ctrl.getSettings);
router.put('/api/ucds/settings', authenticateSession, requireRole('developer', 'admin'), logActivity, ctrl.putSettings);

// Import a chosen year's spreadsheets from the Data Management tab.
router.post('/api/ucds/datasets/import-year', ucds, expensiveLimiter, logActivity, ctrl.importForYear);
// A new table from an Excel file, into a year the account may enter (body: year, label, file).
router.post('/api/ucds/datasets/upload', ucds, expensiveLimiter, workbookUpload, logActivity, ctrl.uploadDataset);
router.get('/api/ucds/datasets', scoped, ctrl.listForActiveYear);
router.get('/api/ucds/datasets/:key', scoped, ctrl.describe);
// A table's settings: column names and formats, merged columns, tab and menu
// names (Developer, Administrator, Planning Admin); removing it (Developer).
router.get('/api/ucds/datasets/:key/settings', scoped, ctrl.getDatasetSettings);
router.put('/api/ucds/datasets/:key/settings', scoped, logActivity, ctrl.putDatasetSettings);
// Adding and deleting a sheet's columns from Table settings (a deleted column's values go with it).
router.post('/api/ucds/datasets/:key/settings/columns', scoped, logActivity, ctrl.addSettingsColumn);
router.post('/api/ucds/datasets/:key/settings/columns/delete', scoped, logActivity, ctrl.deleteSettingsColumn);
router.delete('/api/ucds/datasets/:key', scoped, logActivity, ctrl.removeDataset);
router.get('/api/ucds/datasets/:key/rows', scoped, ctrl.rowsPage);
router.get('/api/ucds/datasets/:key/values', scoped, ctrl.columnValues);
router.post('/api/ucds/datasets/:key/rows', scoped, logActivity, ctrl.createRow);
router.post('/api/ucds/datasets/:key/columns', scoped, logActivity, ctrl.createColumn);
router.get('/api/ucds/datasets/:key/rows/:id', scoped, ctrl.getRow);
router.put('/api/ucds/datasets/:key/rows/:id', scoped, logActivity, ctrl.updateRow);
router.delete('/api/ucds/datasets/:key/rows/:id', scoped, logActivity, ctrl.deleteRow);

// Items people add to the year's branch of the menu: folders, and tables of
// their own (see services/menuItems.js). Listed for every year the account
// may enter; changed only in the active year, with the Manage Data capability.
router.get('/api/ucds/menu-items', ucds, ctrl.listMenuItems);
router.get('/api/ucds/menu-items/:id', scoped, ctrl.getMenuItem);
router.post('/api/ucds/menu-items', scoped, ctrl.requireMenuEdit, logActivity, ctrl.createMenuItem);
router.patch('/api/ucds/menu-items/:id', scoped, ctrl.requireMenuEdit, logActivity, ctrl.updateMenuItem);
router.delete('/api/ucds/menu-items/:id', scoped, ctrl.requireMenuEdit, logActivity, ctrl.deleteMenuItem);

// The Planning Unit's own tables: their design, rows and Excel export.
router.get('/api/ucds/custom-tables/:id', scoped, ctrl.readCustomTable);
router.put('/api/ucds/custom-tables/:id/columns', scoped, ctrl.requireTableEdit, logActivity, ctrl.saveCustomColumns);
router.post('/api/ucds/custom-tables/:id/rows', scoped, ctrl.requireTableEdit, logActivity, ctrl.addCustomRows);
router.patch('/api/ucds/custom-tables/:id/rows/:rowId', scoped, ctrl.requireTableEdit, ctrl.updateCustomRow);
router.post('/api/ucds/custom-tables/:id/rows/delete', scoped, ctrl.requireTableEdit, logActivity, ctrl.deleteCustomRows);
router.post('/api/ucds/custom-tables/:id/export.xlsx', scoped, expensiveLimiter, ctrl.exportCustomTable);
// VERA builds a table from the register: the fields, a draft from a sentence
// (one model call), a preview, and filling the table (services/vera/tableBuilder.js).
router.get('/api/ucds/custom-tables/:id/vera/catalog', scoped, ctrl.requireTableEdit, ctrl.veraTableCatalog);
router.post('/api/ucds/custom-tables/:id/vera/draft', scoped, ctrl.requireTableEdit, expensiveLimiter, ctrl.veraTableDraft);
router.post('/api/ucds/custom-tables/:id/vera/preview', scoped, ctrl.requireTableEdit, ctrl.veraTablePreview);
router.post('/api/ucds/custom-tables/:id/vera/build', scoped, ctrl.requireTableEdit, expensiveLimiter, logActivity, ctrl.veraTableBuild);

// Reading a whole spreadsheet or streaming a whole dataset is the expensive
// tier: a few a minute per person, not a few a second.
router.post('/api/ucds/datasets/:key/import', scoped, expensiveLimiter, logActivity, ctrl.importDataset);
router.get('/api/ucds/datasets/:key/export.csv', scoped, expensiveLimiter, ctrl.exportCsv);
router.get('/api/ucds/datasets/:key/export.xlsx', scoped, expensiveLimiter, ctrl.exportXlsx);
router.post('/api/ucds/datasets/:key/export.xlsx', scoped, expensiveLimiter, ctrl.exportXlsx);
// Every row of a sheet, for the spreadsheet view; and refilling a table from a new Excel file.
router.get('/api/ucds/datasets/:key/all', scoped, expensiveLimiter, ctrl.allRows);
// A sheet's establishments with a place, for the map: small, kept by version, so not rate-limited as the whole sheet is.
router.get('/api/ucds/datasets/:key/points', scoped, ctrl.sheetPoints);
router.post('/api/ucds/datasets/:key/upload', scoped, expensiveLimiter, workbookUpload, logActivity, ctrl.replaceFromUpload);

module.exports = router;
