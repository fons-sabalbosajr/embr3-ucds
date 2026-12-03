const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { connectToMongo, getDb, ObjectId } = require('../config/db');
const datasetSettings = require('./datasetSettings');
const datasetLive = require('./datasetLive');
const shortCache = require('../shared/services/shortCache');

// ---------------------------------------------------------------------------
// UCDS datasets: the spreadsheets each year's folder actually holds.
//
// The Bureau keeps its yearly working files under data/ucd <year>/ — the
// monitoring plan per province, the survey, complaints, CNC validation, ESWM
// accomplishment and so on. Which datasets exist for a year is read from that
// folder, not from a list in code, so a new spreadsheet appears in the sidebar
// the next time the folder is scanned and nobody has to invent a menu entry.
//
// The monitoring plan is the register the Province screens already edit
// (ucds-data); its entry links there. Every other spreadsheet is imported by
// the Developer into one generic collection, ucds-dataset-rows, where each row
// is a document {year, dataset, sheet, n, data}. One table screen serves all
// of them with server-side paging, search and sort, so a dataset with eleven
// columns and a dataset with forty use the same code.
//
// Year scoping is the session's active year, applied here to every query —
// never a year from the URL — so a request for another year's rows returns
// nothing rather than something.
// ---------------------------------------------------------------------------

const DATA_DIR = process.env.UCDS_DATA_DIR || path.join(__dirname, '..', '..', 'data');
const FOLDER_PATTERN = /^ucd\s+(\d{4})$/i;
const MONITORING_PATTERN = /monitoring/i;
const SKIP_PATTERN = /outdated|^~\$/i;
// What the Universe Central DB keeps for a year: the Monitoring Plan and the
// Survey. The year folders still hold the Bureau's other working files
// (complaints, ESWM, CNC validation…); they are not UCDS menus or data any
// more — their imported rows were backed up to backups/ucd and removed on
// 15 Oct 2026. UCDS_DATASETS (a regular expression) can widen it again.
// The Monitoring Plan is the year's monitoring folder; the Survey, its survey
// spreadsheet. ("2025-ECPs MONITORING.xlsx" is a file, not the plan.)
const KEEP_FILES = new RegExp(process.env.UCDS_DATASETS || 'survey', 'i');
// From 2026 every spreadsheet in the year's folder, and every folder of them,
// is a menu of its own (1 Dec 2026: the Planning Unit's 2026 and 2027 files —
// CNC validation, complaints, delisting, ECP, ESWM, GES sampling…). The years
// before keep the Monitoring Plan and the Survey only.
const EVERY_FILE_FROM = 2026;
const keep = (item, year) => {
  if (MONITORING_PATTERN.test(item.name) && item.isDirectory()) return true;
  if (year >= EVERY_FILE_FROM) return item.isDirectory() || /\.xlsx?$/i.test(item.name);
  return !item.isDirectory() && KEEP_FILES.test(item.name);
};

const ROWS = 'ucds-dataset-rows';
const REGISTRY = 'ucds-dataset-registry';

const MAX_PAGE_SIZE = 200;
const SCAN_TTL_MS = 60 * 1000;

const rows = async () => {
  await connectToMongo();
  return getDb().collection(ROWS);
};
const registry = async () => {
  await connectToMongo();
  return getDb().collection(REGISTRY);
};

/**
 * Indexes the row queries rely on. Idempotent; called at startup.
 *
 * No text index: search is a regex over the _search field within one
 * (year, dataset), which the compound index narrows first. A text index
 * over the same field cost 37 MB for 28,000 rows on a cluster with a 512 MB
 * cap and was never consulted.
 */
async function ensureIndexes() {
  const col = await rows();
  await col.createIndex({ year: 1, dataset: 1, sheet: 1, n: 1 });
  const reg = await registry();
  await reg.createIndex({ year: 1, key: 1 }, { unique: true });
}

// --- the folder -------------------------------------------------------------

/** "2025-CNC VALIDATION.xlsx" -> "cnc-validation"; "Complaints 2024" -> "complaints". */
function keyFor(name, year) {
  return String(name)
    .replace(/\.xlsx?$/i, '')
    // Ranges first, then the bare year; a year glued to an underscore
    // (2026_ECP) has no word boundary, so the check is for non-alphanumerics.
    .replace(/(19|20)\d{2}\s*[-–]\s*(19|20)\d{2}/g, '')
    .replace(new RegExp(`(?<![A-Za-z0-9])${year}(?![A-Za-z0-9])`, 'g'), '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40);
}

const SMALL_WORDS = new Set(['and', 'of', 'the', 'for', 'to', 'in', 'on']);
// Short capitalised words that are words, not acronyms ("GES SAMPLING LIST").
const PLAIN_WORDS = new Set(['LIST', 'DATA', 'FILE', 'LOG', 'MAIN', 'NEW', 'OLD', 'ALL']);

/** "2025-CNC VALIDATION.xlsx" -> "CNC Validation"; "ESWM UNIVERSE 2026" -> "ESWM Universe". */
function labelFor(name, year) {
  const words = String(name)
    .replace(/\.xlsx?$/i, '')
    .replace(/(19|20)\d{2}\s*[-–]\s*(19|20)\d{2}/g, '')
    .replace(new RegExp(`(?<![A-Za-z0-9])${year}(?![A-Za-z0-9])`, 'g'), '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((w, i) => {
      // Short words joining a title ("Cases and Complaints"), not acronyms.
      if (i > 0 && SMALL_WORDS.has(w.toLowerCase())) return w.toLowerCase();
      if (w.length <= 4 && w === w.toUpperCase() && !PLAIN_WORDS.has(w)) return w;
      return w[0].toUpperCase() + w.slice(1).toLowerCase();
    });
  return words.join(' ') || name;
}

let scanCache = { at: 0, value: null };

/**
 * Every year folder and what it holds. Cached briefly: the sidebar asks for
 * this on every load and the folder changes a few times a year.
 */
async function scanFolders() {
  if (scanCache.value && Date.now() - scanCache.at < SCAN_TTL_MS) return scanCache.value;

  const out = {};
  let entries = [];
  try {
    entries = await fsp.readdir(DATA_DIR, { withFileTypes: true });
  } catch {
    scanCache = { at: Date.now(), value: out };
    return out;
  }

  for (const entry of entries) {
    const m = entry.isDirectory() && FOLDER_PATTERN.exec(entry.name);
    if (!m) continue;
    const year = Number(m[1]);
    const dir = path.join(DATA_DIR, entry.name);
    const datasets = [];
    for (const item of await fsp.readdir(dir, { withFileTypes: true })) {
      if (SKIP_PATTERN.test(item.name) || !keep(item, year)) continue;
      if (item.isDirectory()) {
        const files = (await walk(path.join(dir, item.name))).filter((f) => /\.xlsx?$/i.test(f) && !SKIP_PATTERN.test(f));
        if (!files.length) continue;
        const monitoring = MONITORING_PATTERN.test(item.name);
        datasets.push({
          key: monitoring ? 'monitoring-plan' : keyFor(item.name, year),
          label: monitoring ? 'Monitoring Plan' : labelFor(item.name, year),
          kind: monitoring ? 'monitoring-plan' : 'table',
          folder: item.name,
          files: files.map((f) => path.relative(dir, f)),
        });
      } else if (/\.xlsx?$/i.test(item.name)) {
        datasets.push({
          key: keyFor(item.name, year),
          label: labelFor(item.name, year),
          kind: 'table',
          folder: null,
          files: [item.name],
        });
      }
    }
    // Monitoring plan first, then alphabetical: it is the register everything
    // else refers back to.
    datasets.sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === 'monitoring-plan' ? -1 : 1));
    out[year] = { year, dir, datasets };
  }
  scanCache = { at: Date.now(), value: out };
  return out;
}

async function walk(dir) {
  const found = [];
  for (const d of await fsp.readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) found.push(...(await walk(full)));
    else found.push(full);
  }
  return found;
}

/**
 * The registry for the sidebar: for each year the caller may enter, its
 * datasets and whether each has been imported. Names only — no paths.
 *
 * An imported dataset lives in the database, not the folder: it is listed
 * whether or not its spreadsheet is still there (1 Dec 2026: the 2026 and
 * 2027 workbooks were imported to be kept in MongoDB, the files no longer
 * needed). A spreadsheet in the folder that is not imported yet is listed
 * too, for the Developer to import.
 */
async function registryFor(years) {
  const scan = await scanFolders();
  const reg = await registry();
  // The registry's entries for these years, kept 30 seconds (every page asks:
  // the sidebar, each table's page) and dropped by any change (changed()).
  const imported = await shortCache.cached(`${CACHE}registry:${[...years].sort().join(',')}`, 30 * 1000, () =>
    reg
      .find({ year: { $in: years } }, { projection: { year: 1, key: 1, label: 1, labelSet: 1, source: 1, removed: 1, rowCount: 1, importedAt: 1, sheets: 1, files: 1, dataVersion: 1, settingsVersion: 1 } })
      .toArray()
  );
  const byKey = new Map(imported.map((r) => [`${r.year}:${r.key}`, r]));
  const entry = (year, key, label, kind, fileCount) => {
    const r = byKey.get(`${year}:${key}`);
    return {
      key,
      // A name given in the table's settings wins over the file's.
      label: r?.labelSet && r.label ? r.label : label,
      kind,
      fileCount,
      source: r?.source || (kind === 'table' ? 'folder' : undefined),
      // Removed by the Developer: not on the menu, listed in Data Management to bring back.
      removed: Boolean(r?.removed),
      imported: Boolean(r) && !r.removed,
      // Raised by every change to the rows / to the settings: what a screen
      // keys its copies by, so it reads again only when something changed.
      dataVersion: r?.dataVersion || 0,
      settingsVersion: r?.settingsVersion || 0,
      rowCount: r?.rowCount || 0,
      importedAt: r?.importedAt || null,
      sheets: (r?.sheets || []).map((s) => ({ name: s.name, rows: s.rows, columns: s.columns })),
    };
  };

  return years.map((year) => {
    const inFolder = scan[year]?.datasets || [];
    const listed = inFolder.map((d) => entry(year, d.key, d.label, d.kind, d.files.length));
    const seen = new Set(inFolder.map((d) => d.key));
    for (const r of imported.filter((x) => x.year === year && !seen.has(x.key) && !x.removed)) {
      listed.push(entry(year, r.key, r.label || labelFor(r.key, year), 'table', (r.files || []).length));
    }
    // Monitoring plan first, then alphabetical, as scanFolders orders them.
    listed.sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === 'monitoring-plan' ? -1 : 1));
    return { year, datasets: listed };
  });
}

async function describe(year, key) {
  const [entry] = await registryFor([year]);
  return entry?.datasets.find((d) => d.key === key) || null;
}

// --- import -------------------------------------------------------------------

const cellToValue = (v) => {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (v == null) return null;
  return typeof v === 'string' ? v.trim() : v;
};

// Sheets that hold no records of their own: the dropdowns' sources (sections,
// holidays, addresses, PSIC codes…), the template's instructions, and the
// tallies worked out from the records (SUMMARY, COUNT, IPCR, accomplishment).
const NOT_RECORDS = /^(industry_classification|unit ?sections|holidays(_suspensions)?|address( data)?|psic_code|project ?type|protected[_ ]areas?|zip code|data validation|instructions.*|notes|summary.*|count|ipcr.*|accomplishment.*|summary of .*)$/i;

/**
 * The sheets a workbook shows: not the hidden ones (the Planning Unit hides its
 * working copies and lookups — 1 Dec 2026, the CNC validation's hidden sheet
 * was an older copy of 33,586 rows), nor the ones that hold no records.
 */
function sheetsToImport(wb) {
  const hidden = new Set((wb.Workbook?.Sheets || []).filter((s) => s.Hidden).map((s) => s.name));
  return wb.SheetNames.filter((name) => !hidden.has(name) && !NOT_RECORDS.test(name.trim()));
}

const filled = (c) => c != null && String(c).trim() !== '';
// A heading is words: a row of numbers or dates is data, not a header.
const isHeading = (c) => typeof c === 'string' && c.trim() !== '' && c.trim().length <= 150 && !/^[\d.,\s/-]+$/.test(c.trim());
// The template's notes to whoever fills it in, not part of the column's name.
const TEMPLATE_HINT = /\s*\((formula in place|drop ?down|input data|input)\)/gi;

/** "NO. (Formula in Place)" -> "NO"; "Lat." -> "Lat": a name MongoDB and the editor keep. */
function columnName(raw) {
  return String(raw ?? '')
    .replace(TEMPLATE_HINT, '')
    .replace(/\s+/g, ' ')
    .replace(/\./g, '')
    .replace(/^\$+/, '')
    .trim()
    .slice(0, 120);
}

/**
 * A sheet's columns and its rows of records.
 *
 * The header is the row, among the first twenty, with the most headings: the
 * workbooks put a title above it, or a band ("GENERAL INFORMATION",
 * "APPLICABLE LAWS") over the column names. A heading the band row holds
 * and the header row does not (a cell merged down over both, like "No.") is
 * taken from the band. Rows with nothing but a running number (a template's
 * prepared, unfilled lines) are not records.
 */
function readSheet(XLSX, ws) {
  if (!ws || !ws['!ref']) return { columns: [], body: [] };
  // Blank rows kept, so a grid index is a sheet row (less where the sheet's
  // range starts), as the merges count them.
  const grid = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true, blankrows: true });
  const origin = XLSX.utils.decode_range(ws['!ref']).s;
  let headerAt = -1;
  let best = 1;
  grid.slice(0, 20).forEach((r, i) => {
    const score = r.filter(isHeading).length;
    if (score > best) {
      best = score;
      headerAt = i;
    }
  });
  if (headerAt < 0) return { columns: [], body: [] };

  const above = headerAt > 0 ? grid[headerAt - 1] : [];
  const merges = (ws['!merges'] || []).map((m) => ({
    s: { r: m.s.r - origin.r, c: m.s.c - origin.c },
    e: { r: m.e.r - origin.r, c: m.e.c - origin.c },
  }));
  const width = Math.max(0, ...grid.slice(headerAt, headerAt + 200).map((r) => r.length));
  const headings = Array.from({ length: width }, (_, i) => {
    if (filled(grid[headerAt][i])) return grid[headerAt][i];
    // Merged down from the band row over this one.
    const m = merges.find((x) => x.s.c <= i && i <= x.e.c && x.s.r < headerAt && headerAt <= x.e.r);
    if (m) return grid[m.s.r]?.[m.s.c];
    return isHeading(above?.[i]) ? above[i] : null;
  });

  const body = grid.slice(headerAt + 1);
  const seen = new Map();
  // A column with no header and nothing under it is spreadsheet padding
  // ("Column 20" and friends): it is not imported at all. A headed column is
  // kept even when empty, because someone named it for a reason.
  const columns = headings.map((h, i) => {
    const name = columnName(h);
    if (!name && !body.some((r) => filled(r[i]))) return null;
    const base = name || `Column ${i + 1}`;
    const count = (seen.get(base) || 0) + 1;
    seen.set(base, count);
    return count > 1 ? `${base} (${count})` : base;
  });

  // The running-number column ("No.", "#"), which a template fills in ahead.
  const numbering = new Set(columns.map((c, i) => (c && /^(no|#|count|item)$/i.test(c) ? i : -1)).filter((i) => i >= 0));
  const records = body.filter((r) => r.some((c, i) => filled(c) && columns[i] && !numbering.has(i)));
  // The header bands over the columns ("GENERAL INFORMATION", "APPLICABLE
  // LAWS"): a cell merged across columns in one of the three rows above the
  // header. They name the record window's tabs (datasetSettings.autoSheet).
  const bands = {};
  columns.forEach((c, i) => {
    if (!c) return;
    for (let r = headerAt - 1; r >= Math.max(0, headerAt - 3); r -= 1) {
      const m = merges.find((x) => x.s.r === r && x.e.r === r && x.s.c !== x.e.c && x.s.c <= i && i <= x.e.c);
      const text = m && String(grid[m.s.r]?.[m.s.c] ?? '').replace(/\s+/g, ' ').trim();
      if (text) {
        bands[c] = text;
        break;
      }
    }
  });
  return { columns, body: records, bands };
}

/**
 * Import one dataset's spreadsheet(s) for a year, replacing what was there.
 *
 * Each sheet the workbook shows becomes rows tagged with the sheet name (see
 * sheetsToImport and readSheet). Columns are kept as headed — the screen shows
 * the Bureau's own column names — with duplicates suffixed so nothing is
 * silently overwritten. A search field of the row's text is stored alongside.
 */
async function importDataset(year, key, actor) {
  const scan = await scanFolders();
  const dataset = scan[year]?.datasets.find((d) => d.key === key);
  if (!dataset) return { ok: false, status: 404, message: 'No such dataset in this year\'s folder.' };
  if (dataset.kind !== 'table') {
    return { ok: false, status: 400, message: 'The monitoring plan is edited on the Province screens, not imported here.' };
  }
  const XLSX = require('xlsx');
  const books = dataset.files.map((rel) => ({ wb: XLSX.readFile(path.join(scan[year].dir, rel), { cellDates: true }), name: rel }));
  return storeDataset(year, key, { ...rowsOfWorkbooks(XLSX, books, year, key), label: dataset.label, files: dataset.files, source: 'folder' }, actor);
}

const MAX_UPLOAD_ROWS = 100000;

/**
 * A spreadsheet uploaded from the screen: a new table in a year's menu, or
 * the rows of an existing one replaced (`key`). The workbook is read in
 * memory and never written to disk; the data lives in the database only.
 */
async function importUpload(year, { buffer, filename, label, key }, actor) {
  const XLSX = require('xlsx');
  let wb;
  try {
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  } catch {
    return { ok: false, status: 400, message: 'The file could not be read as an Excel workbook (.xlsx or .xls).' };
  }
  const reg = await registry();
  let target = key;
  let name = String(label || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (target) {
    const existing = await reg.findOne({ year, key: target });
    const inFolder = (await scanFolders())[year]?.datasets.some((d) => d.key === target);
    if (!existing && !inFolder) return { ok: false, status: 404, message: 'No such table in this year to replace.' };
    name = name || existing?.label || labelFor(target, year);
  } else {
    name = name || labelFor(filename || 'Imported table', year);
    target = keyFor(name, year) || 'table';
    // A new table never takes over another's key: "complaints-2", "complaints-3"…
    const taken = new Set([...(await reg.find({ year }, { projection: { key: 1, removed: 1 } }).toArray()).filter((r) => !r.removed).map((r) => r.key), ...((await scanFolders())[year]?.datasets || []).map((d) => d.key)]);
    let n = 1;
    const base = target;
    while (taken.has(target) || target === 'monitoring-plan') target = `${base}-${++n}`;
  }
  const read = rowsOfWorkbooks(XLSX, [{ wb, name: filename || 'upload.xlsx' }], year, target);
  if (read.docs.length > MAX_UPLOAD_ROWS) return { ok: false, status: 413, message: `The workbook has ${read.docs.length.toLocaleString()} rows; a table holds at most ${MAX_UPLOAD_ROWS.toLocaleString()}.` };
  const r = await storeDataset(year, target, { ...read, label: name, files: [filename || 'upload.xlsx'], source: 'upload', labelSet: !key }, actor);
  return r.ok ? { ...r, key: target, label: name } : r;
}

/** The rows and sheets of one or more workbooks: [{ wb, name }]. */
function rowsOfWorkbooks(XLSX, books, year, key) {
  const docs = [];
  const sheets = [];
  for (const { wb, name: rel } of books) {
    const prefix = books.length > 1 ? `${path.basename(rel, path.extname(rel))} / ` : '';
    for (const sheetName of sheetsToImport(wb)) {
      const { columns, body, bands } = readSheet(XLSX, wb.Sheets[sheetName]);
      if (!columns.length) continue;

      const label = `${prefix}${sheetName}`;
      let n = 0;
      for (const r of body) {
        const data = {};
        columns.forEach((c, i) => {
          if (c) data[c] = cellToValue(r[i]);
        });
        n += 1;
        docs.push({
          year,
          dataset: key,
          sheet: label,
          n,
          data,
          _search: Object.values(data).filter((v) => v != null).join(' ').toLowerCase(),
        });
      }
      if (n) sheets.push({ name: label, columns: columns.filter(Boolean), rows: n, ...(Object.keys(bands || {}).length ? { bands } : {}) });
    }
  }
  return { docs, sheets };
}

/**
 * Replace a dataset's rows and registry entry with what was read, keeping the
 * settings made for it (datasetSettings.settingsFor) and a menu name someone
 * gave it. A removed dataset that is imported again comes back.
 */
async function storeDataset(year, key, { docs, sheets, label, files, source, labelSet }, actor) {
  if (!docs.length) return { ok: false, status: 422, message: 'No rows were found in the spreadsheet.' };
  const col = await rows();
  const reg = await registry();
  const before = await reg.findOne({ year, key });
  const settingsDoc = await datasetSettings.settingsFor(sheets, (name) => docs.filter((d) => d.sheet === name).slice(0, 2000), before?.removed ? null : before?.settings);

  await col.deleteMany({ year, dataset: key });
  try {
    for (let i = 0; i < docs.length; i += 1000) await col.insertMany(docs.slice(i, i + 1000), { ordered: false });
  } catch (err) {
    // A half-imported dataset is worse than none: the rows would show with no
    // registry entry and no way to tell they are partial. Undo, then say why.
    await col.deleteMany({ year, dataset: key }).catch(() => {});
    // A table that was there before keeps its entry (and settings), marked empty.
    if (before) await reg.updateOne({ year, key }, { $set: { rowCount: 0, sheets: [] } }).catch(() => {});
    else await reg.deleteOne({ year, key }).catch(() => {});
    const message = /space quota|storage/i.test(err.message)
      ? 'The database cluster is out of storage; the import was rolled back. Free space or raise the cluster tier.'
      : `Import failed and was rolled back: ${err.message}`;
    return { ok: false, status: 507, message };
  }

  // A name given in the settings (or to an uploaded table) is kept over the file's.
  const keepLabel = before?.labelSet && !before?.removed;
  await reg.updateOne(
    { year, key },
    {
      $set: {
        year,
        key,
        label: keepLabel ? before.label : label,
        labelSet: keepLabel || Boolean(labelSet),
        source: source || 'folder',
        files,
        sheets,
        settings: settingsDoc,
        rowCount: docs.length,
        importedAt: new Date(),
        importedBy: actor?.username || 'unknown',
      },
      $unset: { removed: '', removedAt: '', removedBy: '' },
    },
    { upsert: true }
  );
  await changed(year, key, 'import');
  return { ok: true, rowCount: docs.length, sheets };
}

// --- settings and removal -----------------------------------------------------------

/**
 * A dataset's display settings ({ label, source, sheets }), worked out from a
 * sample of its rows and kept, the first time they are asked for (datasets
 * imported before settings existed).
 */
async function getSettings(year, key) {
  const reg = await registry();
  const entry = await shortCache.cached(`${CACHE}entry:${year}:${key}`, 30 * 1000, () => reg.findOne({ year, key }));
  if (!entry || entry.removed || !entry.sheets?.length) return null;
  let settingsDoc = entry.settings;
  if (!settingsDoc?.sheets?.length) {
    const col = await rows();
    settingsDoc = await datasetSettings.settingsFor(
      entry.sheets,
      (name) => col.find({ year, dataset: key, sheet: name }, { projection: { data: 1 } }).limit(500).toArray(),
      null
    );
    await reg.updateOne({ year, key }, { $set: { settings: settingsDoc } });
    shortCache.invalidate(`${CACHE}entry:${year}:${key}`);
  }
  return { key, label: entry.label, source: entry.source || 'folder', sheets: settingsDoc.sheets };
}

/** Save a dataset's settings (checked against its sheets) and, if given, its menu name. */
async function saveSettings(year, key, input, actor) {
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  if (!entry || entry.removed) return { ok: false, status: 404, message: 'Import the table before changing its settings.' };
  const clean = datasetSettings.cleanSettings(input, entry.sheets || []);
  const set = { settings: clean, settingsUpdatedAt: new Date(), settingsUpdatedBy: actor?.username || 'unknown' };
  const label = String(input?.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (label && label !== entry.label) Object.assign(set, { label, labelSet: true });
  await reg.updateOne({ year, key }, { $set: set });
  await changed(year, key, 'settings');
  return { ok: true, settings: { key, label: label || entry.label, source: entry.source || 'folder', sheets: clean.sheets } };
}

/**
 * Remove a table from a year: its rows go, and its registry entry stays as a
 * marker so a spreadsheet still in the data folder is not listed again. An
 * import brings it back.
 */
async function removeDataset(year, key, actor) {
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  const inFolder = (await scanFolders())[year]?.datasets.find((d) => d.key === key);
  if ((!entry || entry.removed) && !inFolder) return { ok: false, status: 404, message: 'No such table in this year.' };
  if (inFolder?.kind === 'monitoring-plan' || key === 'monitoring-plan') return { ok: false, status: 400, message: 'The Monitoring Plan is the register; it is not removed here.' };
  const col = await rows();
  const { deletedCount } = await col.deleteMany({ year, dataset: key });
  await reg.updateOne(
    { year, key },
    {
      $set: { year, key, label: entry?.label || inFolder?.label || key, removed: true, removedAt: new Date(), removedBy: actor?.username || 'unknown', rowCount: 0, sheets: [], settings: null },
    },
    { upsert: true }
  );
  await changed(year, key, 'removed');
  return { ok: true, deletedRows: deletedCount };
}

/** Every row of one sheet, in order, for the spreadsheet view (bounded). */
async function allRows(year, key, sheet, limit = 60000) {
  if (sheet) {
    const cache = await sheetRows(year, key, sheet);
    return { items: cache.rows.slice(0, limit).map((r) => ({ _id: r._id, n: r.n, sheet, data: r.data })), truncated: cache.rows.length > limit, version: cache.version };
  }
  const col = await rows();
  const items = await col.find({ year, dataset: key }, { projection: { data: 1, n: 1, sheet: 1 } }).sort({ sheet: 1, n: 1 }).limit(limit + 1).toArray();
  return { items: items.slice(0, limit), truncated: items.length > limit };
}

/**
 * Every row of a sheet for the spreadsheet view, compact: the column names
 * once, then each row as [id, n, ...values] — a third of the size of the
 * rows as objects (16 MB to about 5 MB for the 2026 CNC validation's
 * Bulacan, before gzip), from the sheet memory.
 */
async function allRowsCompact(year, key, sheet, limit = 60000) {
  const cache = await sheetRows(year, key, sheet);
  const columns = [];
  const seen = new Set();
  for (const r of cache.rows) for (const c of Object.keys(r.data || {})) if (!seen.has(c)) seen.add(c) && columns.push(c);
  const list = cache.rows.slice(0, limit).map((r) => [String(r._id), r.n, ...columns.map((c) => (r.data?.[c] === undefined ? null : r.data[c]))]);
  return { columns, rows: list, truncated: cache.rows.length > limit, version: cache.version };
}

// --- a sheet's establishments on the map (3 Dec 2026) ----------------------------
//
// The columns holding a row's place — latitude and longitude, or one column
// with both ("15.07, 120.62") — and its name and address, found by heading.
// Each row with a readable point is sent as [id, lat, lng, name, address,
// province, outside]: a few hundred kilobytes for the largest sheet, where the
// whole sheet is several megabytes. A pair typed the wrong way round is read
// the right way; one outside Region III is kept and marked.

const MAP_REGION = { lat: [14.3, 16.7], lng: [119.5, 122.4] };
const plainHeading = (c) => String(c).replace(/_/g, ' ').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
const LAT_HEADING = /^(lat|latitude)$/i;
const LNG_HEADING = /^(long|longitude|longtitude|lng|lon)$/i;
const BOTH_HEADING = /^(coordinates|coordinate|gps|gps coordinates|geo ?location|location|lat ?, ?long)$/i;
const mapNumber = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/\s+/g, '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};
const within = (v, [lo, hi]) => v != null && v >= lo && v <= hi;

/** [lat, lng, outside] for a pair, swapped back if typed the wrong way round; null if none. */
function mapPoint(a, b) {
  if (a == null || b == null || (a === 0 && b === 0)) return null;
  if (within(a, MAP_REGION.lat) && within(b, MAP_REGION.lng)) return [a, b, 0];
  if (within(b, MAP_REGION.lat) && within(a, MAP_REGION.lng)) return [b, a, 0];
  return Math.abs(a) <= 90 && Math.abs(b) <= 180 ? [a, b, 1] : null;
}

/** A sheet's map columns, from its headings: { lat, lng } or { both }, with its name, address, city and province; null if it has none. */
function mapColumns(columns) {
  const find = (re) => columns.find((c) => re.test(plainHeading(c)));
  const lat = find(LAT_HEADING);
  const lng = find(LNG_HEADING);
  const both = lat && lng ? null : find(BOTH_HEADING);
  if (!(lat && lng) && !both) return null;
  const pair = datasetSettings.nameAndAddress(columns);
  const name = pair?.name || columns.find((c) => /name|firm|company|proponent|project|establishment|lgu|municipality/i.test(c) && !/inspector|handler|staff|enmo|focal/i.test(c)) || null;
  // "Location" holding the coordinates is no address.
  const address = pair?.address && pair.address !== both ? pair.address : null;
  return { lat: lat || null, lng: lng || null, both: both || null, name, address, province: find(/^province$/i) || null, city: find(/^(city|municipality|city\/municipality)$/i) || null };
}

/** A sheet's rows that have a place: { columns, points: [[id, lat, lng, name, address, province, outside]], total }. */
async function sheetPoints(year, key, sheet) {
  const cache = await sheetRows(year, key, sheet);
  const headings = [];
  const seen = new Set();
  for (const r of cache.rows) for (const c of Object.keys(r.data || {})) if (!seen.has(c)) seen.add(c) && headings.push(c);
  const cols = mapColumns(headings);
  if (!cols) return { columns: null, points: [], total: cache.rows.length, version: cache.version };
  const round = (n) => Math.round(n * 1e6) / 1e6;
  const text = (v) => (v == null ? '' : String(v).replace(/_/g, ' ').trim());
  const points = [];
  for (const r of cache.rows) {
    const d = r.data || {};
    let p;
    if (cols.lat) p = mapPoint(mapNumber(d[cols.lat]), mapNumber(d[cols.lng]));
    else {
      const parts = String(d[cols.both] ?? '').split(/[,;/]/).map(mapNumber).filter((n) => n != null);
      p = parts.length === 2 ? mapPoint(parts[0], parts[1]) : null;
    }
    if (!p) continue;
    const address = cols.address ? text(d[cols.address]) : [text(d[cols.city]), text(d[cols.province])].filter(Boolean).join(', ');
    points.push([String(r._id), round(p[0]), round(p[1]), text(cols.name ? d[cols.name] : '') || `Row ${r.n}`, address, text(cols.province ? d[cols.province] : ''), p[2]]);
  }
  return { columns: cols, points, total: cache.rows.length, version: cache.version };
}

// --- caching: the sheet memory, versions, and telling open screens (1 Dec 2026) ---
//
// A year table is read far more than it is written. So:
//   - each table carries a dataVersion and a settingsVersion, raised by every
//     write (changed()); screens key their copies by them and the browser may
//     keep a page as long as the version holds;
//   - recently opened sheets are held whole in memory, most recently used
//     first (at most SHEET_MAX of them, SHEET_MAX_ROWS rows in all, for up to
//     SHEET_TTL_MS): any page, sort or search is then answered from it;
//   - the registry's listing, a table's entry and its version are kept 30
//     seconds (shortCache), dropped at once by a write through the application.
// A write by a script in another process (an import) is seen within the 30
// seconds the version is kept; the sheet memory is keyed by that version.

const CACHE = 'datasets:';
const SHEET_TTL_MS = 10 * 60 * 1000;
const SHEET_MAX = 6;
const SHEET_MAX_ROWS = 150000;
const sheetMemory = new Map(); // "year|key|sheet" -> { version, at, rows?, sorted?, loading? }

/** A table's dataVersion, kept 30 seconds. */
function versionOf(year, key) {
  return shortCache.cached(`${CACHE}version:${year}:${key}`, 30 * 1000, async () => {
    const r = await (await registry()).findOne({ year, key }, { projection: { dataVersion: 1 } });
    return r?.dataVersion || 0;
  });
}

function trimSheets() {
  let total = 0;
  for (const e of sheetMemory.values()) total += e.rows?.length || 0;
  while (sheetMemory.size > 1 && (sheetMemory.size > SHEET_MAX || total > SHEET_MAX_ROWS)) {
    const [oldest, e] = sheetMemory.entries().next().value;
    total -= e.rows?.length || 0;
    sheetMemory.delete(oldest);
  }
}

/**
 * A sheet's rows in memory ({ version, rows: [{ _id, n, data, _search }] } in
 * row order), read from the database the first time. `wait: false` starts
 * the read and returns null rather than waiting for it.
 */
async function sheetRows(year, key, sheet, { wait = true } = {}) {
  const id = `${year}|${key}|${sheet}`;
  const version = await versionOf(year, key);
  const held = sheetMemory.get(id);
  if (held && held.version === version && Date.now() - held.at < SHEET_TTL_MS) {
    sheetMemory.delete(id);
    sheetMemory.set(id, held); // most recently used
    if (held.loading) return wait ? held.loading : null;
    return held;
  }
  const marker = { version, at: Date.now() };
  marker.loading = (async () => {
    const list = await (await rows())
      .find({ year, dataset: key, sheet }, { projection: { data: 1, n: 1, _search: 1 } })
      .sort({ n: 1 })
      .toArray();
    const entry = { version, at: Date.now(), rows: list, sorted: new Map() };
    // Only if nothing newer took its place while it was being read.
    if (sheetMemory.get(id) === marker) {
      sheetMemory.set(id, entry);
      trimSheets();
    }
    return entry;
  })();
  marker.loading.catch(() => sheetMemory.get(id) === marker && sheetMemory.delete(id));
  sheetMemory.set(id, marker);
  return wait ? marker.loading : null;
}

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const isBlankValue = (v) => v == null || String(v).trim() === '';

/** A sheet's rows in an order, worked out once per column and direction and kept with the sheet. */
function sortedRows(entry, sortBy, dir) {
  if (!sortBy) return entry.rows;
  const id = `${sortBy}|${dir}`;
  if (entry.sorted.has(id)) return entry.sorted.get(id);
  let list;
  if (sortBy === '__n') {
    list = dir < 0 ? [...entry.rows].reverse() : entry.rows;
  } else {
    list = [...entry.rows].sort((x, y) => {
      const a = x.data?.[sortBy];
      const b = y.data?.[sortBy];
      const ab = isBlankValue(a);
      const bb = isBlankValue(b);
      // Blanks last, whichever way the column is sorted.
      if (ab || bb) return ab === bb ? x.n - y.n : ab ? 1 : -1;
      const c = typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(String(a), String(b));
      return c ? c * dir : x.n - y.n;
    });
  }
  entry.sorted.set(id, list);
  return list;
}

/**
 * A table changed: raise its version, forget what is held of it, and tell
 * the open screens (services/datasetLive). `what`: 'rows', 'import',
 * 'removed' raise the dataVersion; 'settings' the settingsVersion.
 */
async function changed(year, key, what = 'rows') {
  const field = what === 'settings' ? 'settingsVersion' : 'dataVersion';
  await (await registry()).updateOne({ year, key }, { $inc: { [field]: 1 } }).catch(() => {});
  if (field === 'dataVersion') for (const id of [...sheetMemory.keys()]) if (id.startsWith(`${year}|${key}|`)) sheetMemory.delete(id);
  shortCache.invalidate(CACHE);
  datasetLive.changed(year, key, what);
}

/**
 * The values a column already holds, for the record window's suggestions
 * (1 Dec 2026): those starting with `q` first, then those containing it,
 * each group most used first. Worked out once per column from the sheet
 * memory and kept with it, so typing costs no database read.
 */
async function columnValues(year, key, sheet, column, q = '', limit = 20) {
  const entry = await sheetRows(year, key, sheet);
  if (!entry.values) entry.values = new Map();
  let list = entry.values.get(column);
  if (!list) {
    const counts = new Map();
    for (const r of entry.rows) {
      const v = r.data?.[column];
      if (v == null || typeof v === 'boolean' || typeof v === 'object') continue;
      const text = String(v).trim();
      if (!text || text.length > 200) continue;
      counts.set(text, (counts.get(text) || 0) + 1);
    }
    list = [...counts].sort((a, b) => b[1] - a[1] || collator.compare(a[0], b[0])).slice(0, 5000);
    entry.values.set(column, list);
  }
  const needle = String(q || '').trim().toLowerCase();
  const max = Math.min(Math.max(Number(limit) || 20, 1), 50);
  const starts = [];
  const contains = [];
  for (const [value, count] of list) {
    if (needle) {
      const at = value.toLowerCase().indexOf(needle);
      if (at < 0) continue;
      (at === 0 ? starts : contains).push({ value, count });
    } else starts.push({ value, count });
    if (starts.length >= max) break;
  }
  return { items: [...starts, ...contains].slice(0, max), version: entry.version };
}

// --- rows -----------------------------------------------------------------------

const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * One page of rows. `q` uses the text index when it is a word or more;
 * a sort names a column of the sheet. Everything is bounded: page size is
 * capped and the filter always carries the year and dataset.
 */
async function listRows(year, key, { sheet, page = 1, pageSize = 25, q = '', sortBy = null, sortDir = 'asc' } = {}) {
  const col = await rows();
  const size = Math.min(Math.max(parseInt(pageSize, 10) || 25, 1), MAX_PAGE_SIZE);
  const pageNo = Math.max(parseInt(page, 10) || 1, 1);

  // A sheet in memory answers any page, sort or search in milliseconds. A
  // sort by a column waits for it (the database sorts the whole sheet for
  // every page: 0.4 s for 15,000 rows); otherwise the database answers this
  // page while the sheet is read in behind it, for the next ones.
  if (sheet) {
    const byColumn = Boolean(sortBy && sortBy !== '__n');
    const cache = await sheetRows(year, key, sheet, { wait: byColumn });
    if (cache) {
      const dir = sortDir === 'desc' ? -1 : 1;
      let list = sortedRows(cache, sortBy, dir);
      const term = String(q || '').trim().toLowerCase();
      if (term) list = list.filter((r) => r._search && r._search.includes(term));
      const items = list.slice((pageNo - 1) * size, pageNo * size).map((r) => ({ _id: r._id, year, dataset: key, sheet, n: r.n, data: r.data }));
      return { total: list.length, page: pageNo, pageSize: size, items, version: cache.version };
    }
  }

  const filter = { year, dataset: key };
  if (sheet) filter.sheet = sheet;
  const term = String(q || '').trim();
  if (term) {
    // Prefix and partial matches matter for permit numbers and names, which
    // the text index does not do; a regex over the search field does, and the
    // year+dataset prefix of the compound index keeps the scan to one dataset.
    filter._search = new RegExp(escapeRegex(term.toLowerCase()));
  }

  const dir = sortDir === 'desc' ? -1 : 1;
  // "__n": the row's place in its sheet (the Serial No of a sheet without one of its own).
  const sort = sortBy === '__n' ? { sheet: 1, n: dir } : sortBy ? { [`data.${sortBy}`]: dir, n: 1 } : { sheet: 1, n: 1 };
  const [total, items] = await Promise.all([
    col.countDocuments(filter),
    col.find(filter, { projection: { _search: 0 } }).sort(sort).skip((pageNo - 1) * size).limit(size).toArray(),
  ]);
  return { total, page: pageNo, pageSize: size, items };
}

async function getRow(year, key, id) {
  if (!ObjectId.isValid(String(id))) return null;
  const col = await rows();
  return col.findOne({ _id: new ObjectId(String(id)), year, dataset: key }, { projection: { _search: 0 } });
}

const searchable = (data) => Object.values(data || {}).filter((v) => v != null && v !== '').join(' ').toLowerCase();

async function updateRow(year, key, id, data, actor) {
  if (!ObjectId.isValid(String(id))) return { ok: false, status: 400, message: 'Invalid row id.' };
  const clean = sanitizeData(data);
  const col = await rows();
  const result = await col.updateOne(
    { _id: new ObjectId(String(id)), year, dataset: key },
    { $set: { data: clean, _search: searchable(clean), updatedAt: new Date(), updatedBy: actor?.username || 'unknown' } }
  );
  if (!result.matchedCount) return { ok: false, status: 404, message: 'Row not found in this year\'s dataset.' };
  await changed(year, key, 'rows');
  return { ok: true };
}

async function addRow(year, key, sheet, data, actor) {
  const col = await rows();
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  if (!entry) return { ok: false, status: 404, message: 'Import the dataset before adding rows.' };
  const target = entry.sheets.find((s) => s.name === sheet) || entry.sheets[0];
  if (!target) return { ok: false, status: 400, message: 'The dataset has no sheet to add to.' };

  const clean = sanitizeData(data);
  const last = await col.find({ year, dataset: key, sheet: target.name }).sort({ n: -1 }).limit(1).next();
  const doc = {
    year,
    dataset: key,
    sheet: target.name,
    n: (last?.n || 0) + 1,
    data: clean,
    _search: searchable(clean),
    createdAt: new Date(),
    createdBy: actor?.username || 'unknown',
  };
  const { insertedId } = await col.insertOne(doc);
  await reg.updateOne({ year, key, 'sheets.name': target.name }, { $inc: { rowCount: 1, 'sheets.$.rows': 1 } });
  await changed(year, key, 'rows');
  return { ok: true, id: insertedId };
}

/**
 * Add a column to a sheet: it appears on every row of that sheet (empty)
 * and on the edit form from then on. Names follow the same rules as headers.
 */
async function addColumn(year, key, sheet, name, actor) {
  const col = await rows();
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  if (!entry) return { ok: false, status: 404, message: 'Import the dataset before adding columns.' };
  const target = entry.sheets.find((s) => s.name === sheet) || entry.sheets[0];
  if (!target) return { ok: false, status: 400, message: 'The dataset has no sheet to add to.' };
  const clean = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!clean || clean.startsWith('$') || clean.includes('.')) {
    return { ok: false, status: 400, message: 'Give the column a name without dots or a leading $.' };
  }
  if (target.columns.some((c) => c.toLowerCase() === clean.toLowerCase())) {
    return { ok: false, status: 409, message: 'That column already exists on this sheet.' };
  }
  await reg.updateOne(
    { year, key, 'sheets.name': target.name },
    { $push: { 'sheets.$.columns': clean }, $set: { updatedAt: new Date(), updatedBy: actor?.username || 'unknown' } }
  );
  // And in the table's settings, shown as text under the name given.
  await reg.updateOne(
    { year, key, 'settings.sheets.name': target.name },
    { $push: { 'settings.sheets.$.columns': { key: clean, label: clean, format: 'text', hidden: false } } }
  );
  await col.updateMany({ year, dataset: key, sheet: target.name }, { $set: { [`data.${clean}`]: null } });
  await changed(year, key, 'rows');
  return { ok: true, column: clean };
}

/** Rewrite one sheet's settings (read, change, write): for adding and deleting columns. */
async function editSheetSettings(year, key, sheet, change) {
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  if (!entry?.settings?.sheets) return;
  const sheets = entry.settings.sheets.map((s) => (s.name === sheet ? change({ ...s, columns: [...(s.columns || [])], merges: [...(s.merges || [])] }) : s));
  await reg.updateOne({ year, key }, { $set: { 'settings.sheets': sheets } });
}

/**
 * A column added from Table settings: on every row of the sheet, empty, with
 * the label, format and tab given (1 Dec 2026).
 */
async function addSettingsColumn(year, key, sheet, { name, label, format, group } = {}, actor) {
  const r = await addColumn(year, key, sheet, name, actor);
  if (!r.ok) return r;
  // Settings changes below are announced with it.
  const done = editSheetSettings(year, key, sheet, (s) => ({
    ...s,
    columns: s.columns.map((c) =>
      c.key === r.column
        ? {
            ...c,
            label: String(label || '').replace(/\s+/g, ' ').trim().slice(0, 120) || r.column,
            format: datasetSettings.FORMATS.includes(format) ? format : 'text',
            group: String(group || '').replace(/\s+/g, ' ').trim().slice(0, 40) || datasetSettings.groupOf(r.column),
          }
        : c
    ),
  }));
  await done;
  await changed(year, key, 'settings');
  return r;
}

/**
 * A column deleted from Table settings: gone from the sheet, its settings and
 * merges, and from every row of the sheet — its values are lost (1 Dec 2026).
 */
async function deleteColumn(year, key, sheet, column, actor) {
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  if (!entry || entry.removed) return { ok: false, status: 404, message: 'No such table in this year.' };
  const target = (entry.sheets || []).find((s) => s.name === sheet);
  if (!target || !target.columns.includes(column)) return { ok: false, status: 404, message: 'That column is not on this sheet.' };
  if (target.columns.length <= 1) return { ok: false, status: 400, message: 'A sheet keeps at least one column.' };
  if (String(column).startsWith('$') || String(column).includes('.')) return { ok: false, status: 400, message: 'That column cannot be deleted here.' };
  await reg.updateOne(
    { year, key, 'sheets.name': sheet },
    { $pull: { 'sheets.$.columns': column }, $set: { updatedAt: new Date(), updatedBy: actor?.username || 'unknown' } }
  );
  await editSheetSettings(year, key, sheet, (s) => ({
    ...s,
    serial: s.serial === column ? '' : s.serial,
    columns: s.columns.filter((c) => c.key !== column),
    merges: s.merges.map((m) => ({ ...m, columns: m.columns.filter((c) => c !== column) })).filter((m) => m.columns.length >= 2),
  }));
  const col = await rows();
  const { modifiedCount } = await col.updateMany({ year, dataset: key, sheet }, { $unset: { [`data.${column}`]: '' } });
  await changed(year, key, 'rows');
  return { ok: true, column, rows: modifiedCount };
}

async function deleteRow(year, key, id) {
  if (!ObjectId.isValid(String(id))) return { ok: false, status: 400, message: 'Invalid row id.' };
  const col = await rows();
  const doc = await col.findOneAndDelete({ _id: new ObjectId(String(id)), year, dataset: key });
  const deleted = doc && (doc.value || doc);
  if (!deleted || !deleted.sheet) return { ok: false, status: 404, message: 'Row not found in this year\'s dataset.' };
  const reg = await registry();
  await reg.updateOne({ year, key, 'sheets.name': deleted.sheet }, { $inc: { rowCount: -1, 'sheets.$.rows': -1 } });
  await changed(year, key, 'rows');
  return { ok: true };
}

/** Only plain scalar values, under the column names the sheet already has. */
function sanitizeData(data) {
  const out = {};
  for (const [k, v] of Object.entries(data && typeof data === 'object' ? data : {})) {
    const name = String(k).slice(0, 120);
    if (!name || name.startsWith('$') || name.includes('.')) continue;
    if (v == null || ['string', 'number', 'boolean'].includes(typeof v)) out[name] = typeof v === 'string' ? v.slice(0, 5000) : v;
  }
  return out;
}

/** Streams the dataset as CSV, one sheet or all, in row order. */
async function* exportCsv(year, key, sheet) {
  const reg = await registry();
  const entry = await reg.findOne({ year, key });
  if (!entry) return;
  const col = await rows();
  const targets = sheet ? entry.sheets.filter((s) => s.name === sheet) : entry.sheets;
  const cell = (v) => {
    if (v == null) return '';
    const s = String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  for (const s of targets) {
    if (targets.length > 1) yield `# ${s.name}\r\n`;
    yield `${s.columns.map(cell).join(',')}\r\n`;
    const cursor = col.find({ year, dataset: key, sheet: s.name }, { projection: { data: 1 } }).sort({ n: 1 });
    for await (const doc of cursor) yield `${s.columns.map((c) => cell(doc.data?.[c])).join(',')}\r\n`;
  }
}

module.exports = {
  DATA_DIR,
  ensureIndexes,
  scanFolders,
  registryFor,
  describe,
  importDataset,
  listRows,
  getRow,
  updateRow,
  addRow,
  addColumn,
  deleteRow,
  exportCsv,
  keyFor,
  labelFor,
  readSheet,
  sheetsToImport,
  columnName,
  importUpload,
  getSettings,
  saveSettings,
  removeDataset,
  allRows,
  allRowsCompact,
  sheetPoints,
  mapColumns,
  columnValues,
  versionOf,
  changed,
  addSettingsColumn,
  deleteColumn,
};
