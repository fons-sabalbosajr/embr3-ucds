const XLSX = require('xlsx');
const datasets = require('./datasetService');

// ---------------------------------------------------------------------------
// A year table as an Excel workbook, as the screen shows it: one worksheet per
// sheet (or the one asked for), the columns that are shown, under the labels
// the table's settings give, with dates written MM/DD/YYYY and checkboxes as
// TRUE/FALSE. The spreadsheet view's "Excel" sends the rows and columns it is
// showing (ids, columns); otherwise the whole sheet.
// ---------------------------------------------------------------------------

const pad = (n) => String(n).padStart(2, '0');

/** A register day as MM/DD/YYYY: ISO, m/d/yyyy or an Excel day number; anything else as written. */
function formatDay(v) {
  if (v == null || v === '') return v;
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (m) return `${m[2]}/${m[3]}/${m[1]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (m) return `${pad(m[1])}/${pad(m[2])}/${m[3].length === 2 ? `20${m[3]}` : m[3]}`;
  return s;
}

const asBool = (v) => (typeof v === 'boolean' ? v : /^true$/i.test(String(v).trim()) ? true : /^false$/i.test(String(v).trim()) ? false : v);

function cellOf(v, format) {
  if (v == null || v === '') return '';
  if (format === 'date') return formatDay(v);
  if (format === 'checkbox') return asBool(v);
  if (format === 'amount' || format === 'number') {
    const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.-]/g, ''));
    return Number.isFinite(n) && /\d/.test(String(v)) ? n : v;
  }
  return v;
}

async function workbook(year, key, shown, { sheet = null, ids = null, columns = null } = {}) {
  const wb = XLSX.utils.book_new();
  const sheets = shown.sheets.filter((s) => (sheet ? s.name === sheet : !s.hidden));
  const wanted = ids ? new Set(ids.map(String)) : null;
  for (const s of sheets) {
    const byKey = new Map(s.columns.map((c) => [c.key, c]));
    const cols = (columns ? columns.map((k) => byKey.get(k)).filter(Boolean) : s.columns.filter((c) => !c.hidden));
    const { items } = await datasets.allRows(year, key, s.name);
    const rows = (wanted ? items.filter((r) => wanted.has(String(r._id))) : items).map((r) => cols.map((c) => cellOf(r.data?.[c.key], c.format)));
    const ws = XLSX.utils.aoa_to_sheet([cols.map((c) => c.label), ...rows]);
    ws['!cols'] = cols.map((c, i) => ({ wch: Math.min(48, Math.max(10, c.label.length + 2, ...rows.slice(0, 300).map((r) => String(r[i] ?? '').length))) }));
    if (rows.length) ws['!autofilter'] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length, c: Math.max(0, cols.length - 1) } }) };
    // Worksheet names: 31 characters, none of []:*?/\ , and unique.
    let name = (s.label || s.name).replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet';
    for (let n = 2; wb.SheetNames.includes(name); n += 1) name = `${name.slice(0, 28)} (${n})`;
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  if (!wb.SheetNames.length) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['No rows']]), 'Sheet1');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

module.exports = { workbook, formatDay };
