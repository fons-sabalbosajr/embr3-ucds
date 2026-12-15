const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const { badRequest, notFoundError } = require('../../../shared/middleware/errorHandler');
const schema = require('./schema');
const store = require('./store');

// ---------------------------------------------------------------------------
// The Legal unit's docketing workbook into the Legal Docket (3 Dec 2026).
//
// Each province sheet (AURORA … ZAMBALES): the bands on row 1, the headings on
// row 2, a case per row from row 3, its docket number linked to the case's
// folder on Google Drive. Read by the template's columns (schema.js `col`);
// the days processed is worked out, not read; the other sheets are worked out
// from these and are the docket's own pages here.
//
// The workbook is read with its numbers as numbers, so days and times are
// converted exactly (a time is a fraction of a day; read as a date it came
// out in Manila's 1899 local time, 16:55:25). A docket already in the year
// is left alone ("new"), or given the workbook's values ("update") with each
// change written to its history. Nothing is ever removed by an import.
// ---------------------------------------------------------------------------

const DATA_DIR = process.env.UCDS_DATA_DIR || path.join(__dirname, '..', '..', '..', '..', 'data');
const LEGAL_DIR = path.join(DATA_DIR, 'legal');
const FIRST_ROW = 2; // row 3, zero-based
const COLUMNS = schema.FIELDS.filter((f) => f.col && f.type !== 'computed');

/** The docketing workbooks in data/legal, with the year each names. */
function listWorkbooks() {
  if (!fs.existsSync(LEGAL_DIR)) return [];
  return fs
    .readdirSync(LEGAL_DIR)
    .filter((f) => /\.xlsx$/i.test(f) && !/^~\$/.test(f))
    .map((f) => {
      const stat = fs.statSync(path.join(LEGAL_DIR, f));
      return { file: f, year: Number((/(20\d{2})/.exec(f) || [])[1]) || null, size: stat.size, modifiedAt: stat.mtime };
    })
    .sort((a, b) => (b.year || 0) - (a.year || 0));
}

const text = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
const isDrive = (u) => /^https:\/\/(drive|docs)\.google\.com\//i.test(String(u || ''));

/** A cell's value for a field, as the docket keeps it. */
function valueOf(field, cell) {
  if (!cell || cell.v == null || cell.v === '') return '';
  const v = cell.v;
  if (field.type === 'date') return typeof v === 'number' ? store.toDay(v) || '' : store.normalize(field, v);
  if (field.type === 'time') return store.toTime(v);
  if (field.type === 'amount' || field.type === 'coord') return typeof v === 'number' ? String(v) : text(v);
  if (typeof v === 'number' && field.key === 'payOr') return String(v);
  // A formula's error ("#N/A", "#REF!") is nothing to keep.
  if (cell.t === 'e' || /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?)$/.test(String(v))) return '';
  return store.normalize(field, typeof v === 'number' ? String(v) : v);
}

/** A province sheet's cases: [{ docketNo, seq, driveUrl, ...fields }]. */
function readProvince(ws, province) {
  if (!ws || !ws['!ref']) return { rows: [], problem: 'empty' };
  const heading = text(ws.C2?.v).toUpperCase();
  if (!/DOCKET/.test(heading)) return { rows: [], problem: `column C, row 2 is "${heading || 'empty'}", not DOCKET NUMBER` };
  const range = XLSX.utils.decode_range(ws['!ref']);
  const rows = [];
  for (let r = FIRST_ROW; r <= range.e.r; r += 1) {
    const at = (col) => ws[`${col}${r + 1}`];
    const docketCell = at('C');
    const row = { province };
    for (const f of COLUMNS) row[f.key] = f.type === 'docket' ? text(docketCell?.v) : valueOf(f, at(f.col));
    // The sheets number their rows ahead (Aurora: 1,169 numbers for some 250
    // cases): a number with nothing else on its row is not a case yet.
    if (!COLUMNS.some((f) => f.type !== 'docket' && row[f.key])) continue;
    row.docketNo = row.docketNo ? row.docketNo.toUpperCase().replace(/\s+/g, '') : null;
    row.seq = row.docketNo ? Number((/-(\d+)(-[A-Z]+)?\s*$/.exec(row.docketNo) || [])[1]) || null : null;
    row.driveUrl = isDrive(docketCell?.l?.Target) ? docketCell.l.Target : '';
    rows.push(row);
  }
  return { rows, problem: null };
}

/**
 * Import a year's docket from its workbook in data/legal (`file`) or one sent
 * (`buffer`). `mode`: "new" adds the dockets not yet in the year; "update"
 * also gives the ones there the workbook's values. `provinces`: limit to these.
 */
async function importWorkbook(user, year, { file, buffer, mode = 'new', provinces } = {}) {
  let wb;
  if (buffer) {
    wb = XLSX.read(buffer, { type: 'buffer', cellDates: false, cellFormula: false, cellStyles: false });
  } else {
    const list = listWorkbooks();
    const chosen = file ? list.find((w) => w.file === file) : list.find((w) => w.year === year);
    if (!chosen) throw notFoundError(file ? `No workbook named ${file} in data/legal.` : `No ${year} workbook in data/legal.`, 'NO_WORKBOOK');
    wb = XLSX.readFile(path.join(LEGAL_DIR, chosen.file), { cellDates: false, cellFormula: false, cellStyles: false });
  }
  await store.ready();
  await store.addYear(year, user);
  const by = user?.username || 'unknown';
  const wanted = Array.isArray(provinces) && provinces.length ? schema.PROVINCES.filter((p) => provinces.includes(p.key)) : schema.PROVINCES;
  const sheetFor = (p) => wb.SheetNames.find((n) => n.replace(/[\s_]/g, '').toUpperCase() === p.sheet);
  const report = [];
  const existing = new Map((await store.cases().find({ year }, { projection: { docketNo: 1, province: 1, company: 1, dateDocketed: 1, ...Object.fromEntries(schema.EDITABLE.map((k) => [k, 1])) } }).toArray()).map((d) => [d.docketNo || `~${d.province}|${d.company}|${d.dateDocketed}`, d]));
  const logs = [];
  for (const p of wanted) {
    const name = sheetFor(p);
    if (!name) {
      report.push({ province: p.key, sheet: p.sheet, problem: 'no such sheet', read: 0, inserted: 0, updated: 0, unchanged: 0 });
      continue;
    }
    const { rows, problem } = readProvince(wb.Sheets[name], p.key);
    // `duplicates`: docket numbers on two rows — the first is kept; VERA's check and the list here name the rest.
    const line = { province: p.key, sheet: name, problem, read: rows.length, inserted: 0, updated: 0, unchanged: 0, duplicates: 0, duplicateDockets: [] };
    const inserts = [];
    const updates = [];
    const seen = new Set();
    for (const row of rows) {
      const key = row.docketNo || `~${p.key}|${row.company}|${row.dateDocketed}`;
      if (seen.has(key)) {
        line.duplicates += 1;
        if (row.docketNo) line.duplicateDockets.push(`${row.docketNo} (${row.company || 'no company'})`);
        continue;
      }
      seen.add(key);
      const before = existing.get(key);
      if (!before) {
        inserts.push({ year, ...row, ...Object.fromEntries(schema.EDITABLE.map((k) => [k, row[k] ?? ''])), source: 'import', createdAt: new Date(), createdBy: by, updatedAt: null, updatedBy: null });
        continue;
      }
      if (mode !== 'update') {
        line.unchanged += 1;
        continue;
      }
      const changes = schema.EDITABLE.filter((k) => k !== 'remarks' && row[k] !== undefined && String(before[k] ?? '') !== String(row[k] ?? '') && !(k === 'driveUrl' && !row[k])).map((k) => ({ field: k, from: before[k] ?? '', to: row[k] }));
      if (!changes.length) {
        line.unchanged += 1;
        continue;
      }
      updates.push({ updateOne: { filter: { _id: before._id }, update: { $set: { ...Object.fromEntries(changes.map((c) => [c.field, c.to])), updatedAt: new Date(), updatedBy: by } } } });
      logs.push({ at: new Date(), year, caseId: String(before._id), docketNo: before.docketNo, province: p.key, by, action: 'imported', changes });
    }
    if (inserts.length) {
      const res = await store.cases().insertMany(inserts, { ordered: false });
      line.inserted = res.insertedCount;
      Object.values(res.insertedIds).forEach((id, i) => logs.push({ at: new Date(), year, caseId: String(id), docketNo: inserts[i].docketNo, province: p.key, by, action: 'imported', changes: [] }));
    }
    if (updates.length) line.updated = (await store.cases().bulkWrite(updates, { ordered: false })).modifiedCount;
    report.push(line);
    if (inserts.length || updates.length) store.changed();
  }
  for (let i = 0; i < logs.length; i += 1000) await store.log().insertMany(logs.slice(i, i + 1000), { ordered: false });
  if (logs.length) store.changed();
  const totals = report.reduce((a, l) => ({ read: a.read + l.read, inserted: a.inserted + l.inserted, updated: a.updated + l.updated, unchanged: a.unchanged + l.unchanged }), { read: 0, inserted: 0, updated: 0, unchanged: 0 });
  if (!totals.read && report.every((l) => l.problem)) throw badRequest('No province sheet of the docketing workbook was found in that file.', 'NOT_A_DOCKET');
  return { year, mode, sheets: report, totals };
}

// ── The docket as a workbook, in the template's layout ────────────────────────

const colIndex = (letters) => XLSX.utils.decode_col(letters);

/** One sheet in the template's layout: bands on row 1, headings on row 2, a case per row from row 3. */
function sheetOf(rows, { withProvince = false } = {}) {
  const fields = schema.FIELDS.filter((f) => f.col);
  const shift = withProvince ? 1 : 0; // the consolidated sheet leads with the province
  const ws = {};
  const put = (r, c, cell) => {
    ws[XLSX.utils.encode_cell({ r, c })] = cell;
  };
  if (withProvince) put(1, 0, { t: 's', v: 'PROVINCE' });
  const bands = new Map();
  for (const f of fields) {
    const c = colIndex(f.col) + shift;
    put(1, c, { t: 's', v: f.label.toUpperCase() });
    if (f.band) {
      const b = bands.get(f.band) || { from: c, to: c };
      b.from = Math.min(b.from, c);
      b.to = Math.max(b.to, c);
      bands.set(f.band, b);
    }
  }
  const merges = [];
  for (const [label, b] of bands) {
    put(0, b.from, { t: 's', v: label });
    if (b.to > b.from) merges.push({ s: { r: 0, c: b.from }, e: { r: 0, c: b.to } });
  }
  rows.forEach((row, i) => {
    const r = i + 2;
    if (withProvince) put(r, 0, { t: 's', v: schema.provinceOf(row.province)?.label || row.province });
    for (const f of fields) {
      const c = colIndex(f.col) + shift;
      const v = f.type === 'computed' ? row.daysProcessed : row[f.key];
      if (v == null || v === '') continue;
      if (f.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
        put(r, c, { t: 'd', v: new Date(`${v}T00:00:00Z`), z: 'mm/dd/yyyy' });
      } else if (typeof v === 'number') {
        put(r, c, { t: 'n', v });
      } else {
        const cell = { t: 's', v: String(v) };
        if (f.type === 'docket' && row.driveUrl) cell.l = { Target: row.driveUrl, Tooltip: 'Open the case folder on Google Drive' };
        put(r, c, cell);
      }
    }
  });
  const last = Math.max(...fields.map((f) => colIndex(f.col))) + shift;
  ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(rows.length + 1, 1), c: last } });
  ws['!merges'] = merges;
  ws['!cols'] = Array.from({ length: last + 1 }, (_, c) => {
    const f = fields.find((x) => colIndex(x.col) + shift === c);
    return { wch: f ? Math.max(10, Math.round((f.width || 120) / 7)) : withProvince && c === 0 ? 14 : 4 };
  });
  ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 1, c: 0 }, e: { r: Math.max(rows.length + 1, 1), c: last } }) };
  return ws;
}

/** The year's docket as a workbook: a sheet per province (and CONSOLIDATED when all are asked for). */
function workbookOf(cases, { province } = {}) {
  const wb = XLSX.utils.book_new();
  const provinces = province && province !== 'all' ? schema.PROVINCES.filter((p) => p.key === province) : schema.PROVINCES;
  for (const p of provinces) XLSX.utils.book_append_sheet(wb, sheetOf(cases.filter((c) => c.province === p.key)), p.sheet);
  if (!province || province === 'all') XLSX.utils.book_append_sheet(wb, sheetOf(cases, { withProvince: true }), 'CONSOLIDATED');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', cellDates: true });
}

module.exports = { LEGAL_DIR, listWorkbooks, readProvince, importWorkbook, workbookOf };
