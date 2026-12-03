const datasets = require('../services/datasetService');
const datasetSettings = require('../services/datasetSettings');
const { principalOf } = require('../middleware/auth');
const { authorizedYears, hasCapability, isDeveloper, roleOf } = require('../services/authorization');
const settings = require('../services/ucdsSettings');

// ---------------------------------------------------------------------------
// UCDS datasets — the yearly spreadsheets, served as tables.
//
// Every row route is year-scoped by resolveYearContext: the year is
// req.activeYear from the session, never from the request, so a URL for
// another year's rows answers with that year's nothing. The registry route is
// the exception — the sidebar needs every year the account may enter at once
// — and it returns names only.
// ---------------------------------------------------------------------------

/** For the sidebar: each authorized year with its datasets. */
async function registry(req, res, next) {
  try {
    const years = await authorizedYears(principalOf(req));
    res.json({ years: await datasets.registryFor(years) });
  } catch (error) {
    next(error);
  }
}

/** The active year's datasets, with import state. */
async function listForActiveYear(req, res, next) {
  try {
    const [entry] = await datasets.registryFor([req.activeYear]);
    res.json({ year: req.activeYear, datasets: entry?.datasets || [] });
  } catch (error) {
    next(error);
  }
}

async function describe(req, res, next) {
  try {
    const d = await datasets.describe(req.activeYear, req.params.key);
    if (!d || d.removed) return res.status(404).json({ code: 'DATASET_NOT_FOUND', message: 'No such dataset for this year.' });
    const shown = d.imported ? await datasets.getSettings(req.activeYear, req.params.key) : null;
    return res.json({ year: req.activeYear, dataset: { ...d, settings: shown }, canManage: canManageDatasets(req), canRemove: isDeveloper(principalOf(req)) });
  } catch (error) {
    return next(error);
  }
}

/**
 * A request naming the table's version (?v=, from its describe) may be kept by
 * the browser: the rows of a version never change — a write raises it — so the
 * same address always answers the same. Without it, nothing is kept.
 */
async function cacheByVersion(req, res) {
  const asked = req.query.v;
  if (asked === undefined) return res.setHeader('Cache-Control', 'no-store');
  const current = await datasets.versionOf(req.activeYear, req.params.key);
  res.setHeader('Cache-Control', String(current) === String(asked) ? 'private, max-age=600' : 'no-store');
}

async function rowsPage(req, res, next) {
  try {
    const { sheet, page, pageSize, q, sortBy, sortDir } = req.query;
    await cacheByVersion(req, res);
    res.json(await datasets.listRows(req.activeYear, req.params.key, { sheet, page, pageSize, q, sortBy, sortDir }));
  } catch (error) {
    next(error);
  }
}

const canEdit = (req) => hasCapability(principalOf(req), 'canManageData');
// Removing a year menu's folders and tables whoever made them (User Accounts › Access Settings).
const canRemoveAny = (req) => hasCapability(principalOf(req), 'canRemoveMenuItems');

/** Editing can be switched off for everyone from Universe Central DB settings. */
async function editingAllowed(req, res) {
  if (!canEdit(req)) {
    res.status(403).json({ message: 'Your account cannot change data.' });
    return false;
  }
  if ((await settings.read()).datasets.editing === false) {
    res.status(403).json({ code: 'EDITING_OFF', message: 'Dataset editing is switched off in Universe Central DB settings.' });
    return false;
  }
  return true;
}

async function createRow(req, res, next) {
  try {
    if (!(await editingAllowed(req, res))) return undefined;
    const r = await datasets.addRow(req.activeYear, req.params.key, req.body?.sheet, req.body?.data, principalOf(req));
    return r.ok ? res.status(201).json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** One row, to open its record (from a dot on the map). */
async function getRow(req, res, next) {
  try {
    const row = await datasets.getRow(req.activeYear, req.params.key, req.params.id);
    return row ? res.json({ row }) : res.status(404).json({ message: 'That row is no longer in the table.' });
  } catch (error) {
    return next(error);
  }
}

async function updateRow(req, res, next) {
  try {
    if (!(await editingAllowed(req, res))) return undefined;
    const r = await datasets.updateRow(req.activeYear, req.params.key, req.params.id, req.body?.data, principalOf(req));
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

async function createColumn(req, res, next) {
  try {
    if (!(await editingAllowed(req, res))) return undefined;
    const r = await datasets.addColumn(req.activeYear, req.params.key, req.body?.sheet, req.body?.name, principalOf(req));
    return r.ok ? res.status(201).json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

async function deleteRow(req, res, next) {
  try {
    if (!(await editingAllowed(req, res))) return undefined;
    const r = await datasets.deleteRow(req.activeYear, req.params.key, req.params.id);
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** Developer only: (re)load the spreadsheet into the table. */
async function importDataset(req, res, next) {
  try {
    if (!isDeveloper(principalOf(req))) return res.status(403).json({ message: 'Developer access required' });
    const r = await datasets.importDataset(req.activeYear, req.params.key, principalOf(req));
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

async function exportCsv(req, res, next) {
  try {
    if ((await settings.read()).datasets.export === false) {
      return res.status(403).json({ code: 'EXPORT_OFF', message: 'Export is switched off in Universe Central DB settings.' });
    }
    const d = await datasets.describe(req.activeYear, req.params.key);
    if (!d || !d.imported) return res.status(404).json({ message: 'Nothing to export: the dataset has not been imported.' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${req.activeYear}-${req.params.key}.csv"`);
    res.write('﻿');
    for await (const chunk of datasets.exportCsv(req.activeYear, req.params.key, req.query.sheet)) res.write(chunk);
    return res.end();
  } catch (error) {
    return next(error);
  }
}

/** GET /api/ucds/settings — effective settings, for every UCDS screen. */
async function getSettings(req, res, next) {
  try {
    res.json(await settings.read());
  } catch (error) {
    next(error);
  }
}

/** PUT /api/ucds/settings — Developer or Administrator. */
async function putSettings(req, res, next) {
  try {
    res.json(await settings.save(req.body || {}, principalOf(req)));
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/ucds/datasets/import-year — Developer only. Imports one or all
 * of a year's spreadsheets without switching the session's container, for the
 * Data Management tab. The year must be one the caller may enter.
 */
async function importForYear(req, res, next) {
  try {
    const user = principalOf(req);
    if (!isDeveloper(user)) return res.status(403).json({ message: 'Developer access required' });
    const year = Number(req.body?.year);
    if (!(await authorizedYears(user)).includes(year)) return res.status(403).json({ message: 'That year container is not available to you.' });
    const [entry] = await datasets.registryFor([year]);
    const wanted = req.body?.key ? [String(req.body.key)] : (entry?.datasets || []).filter((d) => d.kind === 'table' && !d.removed && d.source !== 'upload').map((d) => d.key);
    const results = [];
    for (const key of wanted) {
      const r = await datasets.importDataset(year, key, user);
      results.push({ key, ok: r.ok, rowCount: r.rowCount || 0, message: r.message || null });
    }
    return res.json({ year, results });
  } catch (error) {
    return next(error);
  }
}

// --- user-added menu items (see services/menuItems.js) -----------------------------

const menuItems = require('../services/menuItems');
const audit = require('../shared/services/audit');

/** Every year the account may enter, with the items people added under each. */
async function listMenuItems(req, res, next) {
  try {
    const years = await authorizedYears(principalOf(req));
    res.json({
      years: await menuItems.forYears(years),
      canManage: canEdit(req),
      // Removing what others made (see menuItems.remove); without it, only one's own.
      canRemoveAny: canRemoveAny(req),
      me: principalOf(req)?.username || null,
    });
  } catch (error) {
    next(error);
  }
}

async function getMenuItem(req, res, next) {
  try {
    const item = await menuItems.get(req.activeYear, req.params.id);
    if (!item) return res.status(404).json({ code: 'ITEM_NOT_FOUND', message: 'No such item in this year.' });
    const [entry] = await menuItems.forYears([req.activeYear]);
    const children = (entry?.items || []).filter((i) => i.parent === item.id);
    return res.json({ year: req.activeYear, item, children });
  } catch (error) {
    return next(error);
  }
}

function requireMenuEdit(req, res, next) {
  if (!canEdit(req)) {
    return res.status(403).json({ code: 'CAPABILITY_REQUIRED', message: 'Adding items to the menu needs the Manage Data capability.' });
  }
  return next();
}

async function createMenuItem(req, res, next) {
  try {
    const item = await menuItems.create(req.activeYear, req.body || {}, principalOf(req));
    await audit.record(req, { domain: 'ucds', action: 'menu-item-create', label: `menu item added: ${item.label}`, collection: menuItems.COLLECTION, documentId: item.id });
    res.status(201).json({ item });
  } catch (error) {
    next(error);
  }
}

async function updateMenuItem(req, res, next) {
  try {
    const item = await menuItems.update(req.activeYear, req.params.id, req.body || {}, principalOf(req));
    await audit.record(req, { domain: 'ucds', action: 'menu-item-update', label: `menu item changed: ${item.label}`, collection: menuItems.COLLECTION, documentId: item.id });
    res.json({ item });
  } catch (error) {
    next(error);
  }
}

async function deleteMenuItem(req, res, next) {
  try {
    const result = await menuItems.remove(req.activeYear, req.params.id, { actor: principalOf(req), anyone: canRemoveAny(req) });
    await audit.record(req, { domain: 'ucds', action: 'menu-item-delete', label: `menu item removed: ${result.label} (${result.removed})`, collection: menuItems.COLLECTION, documentId: req.params.id });
    res.json(result);
  } catch (error) {
    next(error);
  }
}

// --- the Planning Unit's own tables (see services/customTables.js) ---------------------

const customTables = require('../services/customTables');

/** The table's design and rows, and whether this account may change them. */
async function readCustomTable(req, res, next) {
  try {
    const t = await customTables.read(req.activeYear, req.params.id);
    const editing = (await settings.read()).datasets.editing !== false;
    res.json({ ...t, canEdit: canEdit(req) && editing, canExport: (await settings.read()).datasets.export !== false });
  } catch (error) {
    next(error);
  }
}

async function saveCustomColumns(req, res, next) {
  try {
    const columns = await customTables.saveColumns(req.activeYear, req.params.id, req.body?.columns, principalOf(req));
    await audit.record(req, { domain: 'ucds', action: 'custom-table-columns', label: `table columns saved (${columns.length})`, collection: menuItems.COLLECTION, documentId: req.params.id });
    res.json({ columns });
  } catch (error) {
    next(error);
  }
}

async function addCustomRows(req, res, next) {
  try {
    res.status(201).json(await customTables.addRows(req.activeYear, req.params.id, req.body?.rows, principalOf(req)));
  } catch (error) {
    next(error);
  }
}

async function updateCustomRow(req, res, next) {
  try {
    res.json({ row: await customTables.updateRow(req.activeYear, req.params.id, req.params.rowId, req.body?.values, principalOf(req)) });
  } catch (error) {
    next(error);
  }
}

async function deleteCustomRows(req, res, next) {
  try {
    const r = await customTables.deleteRows(req.activeYear, req.params.id, req.body?.ids);
    await audit.record(req, { domain: 'ucds', action: 'custom-table-rows-delete', label: `table rows deleted (${r.deleted})`, collection: customTables.ROWS, documentId: req.params.id });
    res.json(r);
  } catch (error) {
    next(error);
  }
}

/** The table as shown on the page (filtered, sorted, formulas worked out), as .xlsx. */
async function exportCustomTable(req, res, next) {
  try {
    if ((await settings.read()).datasets.export === false) {
      return res.status(403).json({ code: 'EXPORT_OFF', message: 'Export is switched off in Universe Central DB settings.' });
    }
    const item = await menuItems.get(req.activeYear, req.params.id);
    if (!item || item.kind !== 'table') return res.status(404).json({ message: 'No such table in this year.' });
    const { buffer, rows } = customTables.workbookOf({ ...req.body, title: item.label });
    const name = `${req.activeYear}-${item.label}`.replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '-').slice(0, 80) || 'table';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}.xlsx"`);
    res.setHeader('X-Export-Rows', String(rows));
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Rows');
    return res.send(buffer);
  } catch (error) {
    return next(error);
  }
}

// ── VERA's table builder (services/vera/tableBuilder.js) ─────────────────────
// The register's fields to build from, VERA's draft of a spec from a
// sentence, a preview of a spec, and the table filled from it. All on the
// active year's register, within the person's provinces.
const tableBuilder = require('../services/vera/tableBuilder');
const { registerOf } = require('../services/yearScope');

const builderTarget = (req) => ({ col: registerOf(req), user: principalOf(req), container: req.yearContainer });

async function veraTableCatalog(req, res, next) {
  try {
    res.json({ fields: await tableBuilder.catalog(registerOf(req)), operators: tableBuilder.OPS, maxRows: tableBuilder.MAX_ROWS });
  } catch (error) {
    next(error);
  }
}

/** A spec checked, and the first rows it gives. */
async function previewOf(req, input) {
  const { spec, notes } = tableBuilder.cleanSpec(input);
  if (!spec.columns.length && !spec.group) return { spec, notes, columns: [], rows: [], total: 0 };
  const out = await tableBuilder.run(spec, builderTarget(req));
  return { spec, notes: [...notes, ...out.notes], columns: out.columns, rows: out.rows.slice(0, tableBuilder.PREVIEW), total: out.total, truncated: out.truncated };
}

async function veraTableDraft(req, res, next) {
  try {
    const request = String(req.body?.request || '').trim();
    if (request.length < 4) return res.status(400).json({ message: 'Describe the table you need, e.g. "every poultry farm in Bulacan with its permits and their expiry".' });
    const vera = require('./veraController');
    const veraPolicy = require('../services/vera/policy');
    const { roleOf } = require('../services/authorization');
    const cfg = await vera.loadConfig();
    if (veraPolicy.accessFor(cfg, roleOf(principalOf(req))).model === false) return res.status(403).json({ message: "VERA's AI model is not open to your account type. Build the table with the form instead." });
    const drafted = await tableBuilder.draft(request, { cfg, col: registerOf(req) });
    if (!drafted.ok) return res.status(drafted.status).json({ message: drafted.message });
    const preview = await previewOf(req, drafted.spec);
    await vera.log(req, 'vera:table-draft', { table: req.params.id, columns: preview.spec.columns.length, rows: preview.total, model: drafted.model || null });
    return res.json({ ...preview, notes: [...drafted.notes, ...preview.notes] });
  } catch (error) {
    // The model router's own words (quota, overloaded…), never the vendor's.
    if (error?.sanitized) return res.status(503).json({ code: error.code, message: `${error.message} You can still build the table with the form.` });
    return next(error);
  }
}

async function veraTablePreview(req, res, next) {
  try {
    res.json(await previewOf(req, req.body?.spec));
  } catch (error) {
    next(error);
  }
}

/** Fill the table from a spec (or refresh it from the one it was built with). */
async function veraTableBuild(req, res, next) {
  try {
    const item = await menuItems.get(req.activeYear, req.params.id);
    if (!item || item.kind !== 'table') return res.status(404).json({ message: 'No such table in this year.' });
    const input = req.body?.refresh ? item.table?.source?.spec : req.body?.spec;
    if (!input) return res.status(400).json({ message: req.body?.refresh ? 'This table was not built by VERA, so there is nothing to refresh it from.' : 'Send the spec to build from.' });
    const { spec, notes } = tableBuilder.cleanSpec(input);
    if (!spec.columns.length && !spec.group) return res.status(400).json({ message: notes.join(' ') || 'The table needs at least one column.' });
    const out = await tableBuilder.run(spec, builderTarget(req));
    const result = await customTables.replaceFromBuild(
      req.activeYear,
      req.params.id,
      { columns: out.columns, rows: out.rows, source: { spec, register: registerOf(req).collectionName, total: out.total, truncated: out.truncated } },
      principalOf(req)
    );
    await require('./veraController').log(req, 'vera:table-build', { table: req.params.id, rows: result.rowCount, of: out.total, refresh: Boolean(req.body?.refresh) });
    return res.json({ ...result, total: out.total, truncated: out.truncated, notes });
  } catch (error) {
    return next(error);
  }
}

/** Changing a table: canManageData, and editing not switched off in the settings. */
async function requireTableEdit(req, res, next) {
  try {
    if (await editingAllowed(req, res)) return next();
    return undefined;
  } catch (error) {
    return next(error);
  }
}

// --- a table's settings, uploads and removal (1 Dec 2026) -------------------------------

/**
 * Who shapes the year tables — their columns' names and formats, merged
 * columns, tab and menu names — and adds tables from Excel: the Developer,
 * an Administrator, and the Planning Unit's admin. Removing one is the
 * Developer's alone.
 */
const canManageDatasets = (req) => ['developer', 'admin', 'planning'].includes(roleOf(principalOf(req)));

/**
 * The year a table's settings or removal is for: the session's container, or
 * the one Data Management names (?year= or body.year) when the account may
 * enter it. Null when it may not.
 */
async function targetYear(req) {
  const asked = Number(req.query?.year || req.body?.year);
  if (!asked || asked === req.activeYear) return req.activeYear;
  return (await authorizedYears(principalOf(req))).includes(asked) ? asked : null;
}
const yearRefused = (res) => res.status(403).json({ message: 'That year container is not available to you.' });

async function getDatasetSettings(req, res, next) {
  try {
    const year = await targetYear(req);
    if (!year) return yearRefused(res);
    const s = await datasets.getSettings(year, req.params.key);
    // With the merges suggested for the columns not merged yet (datasetSettings.suggestMerges).
    return s
      ? res.json({ settings: s, suggested: datasetSettings.suggestionsFor(s, year), canManage: canManageDatasets(req), canRemove: isDeveloper(principalOf(req)) })
      : res.status(404).json({ message: 'Import the table before changing its settings.' });
  } catch (error) {
    return next(error);
  }
}

async function putDatasetSettings(req, res, next) {
  try {
    if (!canManageDatasets(req)) return res.status(403).json({ message: 'Only the Developer, an Administrator or the Planning Admin changes table settings.' });
    const year = await targetYear(req);
    if (!year) return yearRefused(res);
    const r = await datasets.saveSettings(year, req.params.key, req.body, principalOf(req));
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** Table settings: a column added to a sheet, empty on every row, with its label, format and tab. */
async function addSettingsColumn(req, res, next) {
  try {
    if (!canManageDatasets(req)) return res.status(403).json({ message: 'Only the Developer, an Administrator or the Planning Admin adds columns.' });
    const year = await targetYear(req);
    if (!year) return yearRefused(res);
    const { sheet, name, label, format, group } = req.body || {};
    const r = await datasets.addSettingsColumn(year, req.params.key, sheet, { name, label, format, group }, principalOf(req));
    return r.ok ? res.status(201).json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** Table settings: a column deleted from a sheet, with its values on every row. */
async function deleteSettingsColumn(req, res, next) {
  try {
    if (!canManageDatasets(req)) return res.status(403).json({ message: 'Only the Developer, an Administrator or the Planning Admin deletes columns.' });
    const year = await targetYear(req);
    if (!year) return yearRefused(res);
    const r = await datasets.deleteColumn(year, req.params.key, req.body?.sheet, req.body?.column, principalOf(req));
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

const isWorkbook = (file) => file && /\.(xlsx|xlsm|xls)$/i.test(file.originalname || '') && file.buffer?.length;

/** A new table in a year's menu from an Excel file (Data Management, or the menu's +). */
async function uploadDataset(req, res, next) {
  try {
    const user = principalOf(req);
    if (!canManageDatasets(req)) return res.status(403).json({ message: 'Only the Developer, an Administrator or the Planning Admin adds tables from Excel.' });
    const year = Number(req.body?.year);
    if (!(await authorizedYears(user)).includes(year)) return res.status(403).json({ message: 'That year container is not available to you.' });
    if (!isWorkbook(req.file)) return res.status(400).json({ message: 'Choose an Excel workbook (.xlsx or .xls).' });
    const r = await datasets.importUpload(year, { buffer: req.file.buffer, filename: req.file.originalname, label: req.body?.label }, user);
    return r.ok ? res.status(201).json({ ...r, year }) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** Replace a table's rows from an Excel file (its Re-import, for a table with no file in the folder). */
async function replaceFromUpload(req, res, next) {
  try {
    if (!canManageDatasets(req)) return res.status(403).json({ message: 'Only the Developer, an Administrator or the Planning Admin re-imports tables.' });
    if (!isWorkbook(req.file)) return res.status(400).json({ message: 'Choose an Excel workbook (.xlsx or .xls).' });
    const r = await datasets.importUpload(req.activeYear, { buffer: req.file.buffer, filename: req.file.originalname, key: req.params.key }, principalOf(req));
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** Developer only: take a table off the year (its rows go; an import brings it back). */
async function removeDataset(req, res, next) {
  try {
    if (!isDeveloper(principalOf(req))) return res.status(403).json({ message: 'Only the Developer removes tables.' });
    const year = await targetYear(req);
    if (!year) return yearRefused(res);
    const r = await datasets.removeDataset(year, req.params.key, principalOf(req));
    return r.ok ? res.json(r) : res.status(r.status).json(r);
  } catch (error) {
    return next(error);
  }
}

/** Every row of a sheet, for the spreadsheet view: compact, from the sheet memory, kept by version. */
async function allRows(req, res, next) {
  try {
    if (!req.query.sheet) return res.status(400).json({ message: 'Name the sheet.' });
    await cacheByVersion(req, res);
    return res.json(await datasets.allRowsCompact(req.activeYear, req.params.key, String(req.query.sheet)));
  } catch (error) {
    return next(error);
  }
}

/** A sheet's establishments with a place, for the map (?sheet=): only the points, not the rows. */
async function sheetPoints(req, res, next) {
  try {
    if (!req.query.sheet) return res.status(400).json({ message: 'Name the sheet.' });
    await cacheByVersion(req, res);
    return res.json(await datasets.sheetPoints(req.activeYear, req.params.key, String(req.query.sheet)));
  } catch (error) {
    return next(error);
  }
}

/** A column's values as suggestions for the record window: ?sheet=&column=&q=. */
async function columnValues(req, res, next) {
  try {
    const { sheet, column, q, limit } = req.query;
    if (!sheet || !column) return res.status(400).json({ message: 'Name the sheet and the column.' });
    await cacheByVersion(req, res);
    return res.json(await datasets.columnValues(req.activeYear, req.params.key, String(sheet), String(column), String(q || '').slice(0, 120), limit));
  } catch (error) {
    return next(error);
  }
}

/** The table as Excel, as the screen shows it: its labels, its formats, its shown columns. */
async function exportXlsx(req, res, next) {
  try {
    if ((await settings.read()).datasets.export === false) {
      return res.status(403).json({ code: 'EXPORT_OFF', message: 'Export is switched off in Universe Central DB settings.' });
    }
    const shown = await datasets.getSettings(req.activeYear, req.params.key);
    if (!shown) return res.status(404).json({ message: 'Nothing to export: the dataset has not been imported.' });
    const buffer = await require('../services/datasetExport').workbook(req.activeYear, req.params.key, shown, {
      sheet: req.query.sheet || null,
      ids: Array.isArray(req.body?.ids) ? req.body.ids : null,
      columns: Array.isArray(req.body?.columns) ? req.body.columns : null,
    });
    const name = `${req.activeYear}-${req.params.key}${req.query.sheet ? `-${String(req.query.sheet).replace(/[^A-Za-z0-9]+/g, '-')}` : ''}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    return res.send(buffer);
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  getDatasetSettings, putDatasetSettings, addSettingsColumn, deleteSettingsColumn, uploadDataset, replaceFromUpload, removeDataset, allRows, sheetPoints, getRow, columnValues, exportXlsx, canManageDatasets,
  getSettings, putSettings, importForYear, registry, listForActiveYear, describe, rowsPage, createRow, createColumn, updateRow, deleteRow, importDataset, exportCsv,
  listMenuItems, getMenuItem, requireMenuEdit, createMenuItem, updateMenuItem, deleteMenuItem,
  readCustomTable, saveCustomColumns, addCustomRows, updateCustomRow, deleteCustomRows, exportCustomTable, requireTableEdit,
  veraTableCatalog, veraTableDraft, veraTablePreview, veraTableBuild,
};
