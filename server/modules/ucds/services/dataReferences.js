const fsp = require('fs/promises');
const path = require('path');
const { connectToMongo, getDb } = require('../../../config/db');
const shortCache = require('../../../shared/services/shortCache');
const yearService = require('../../../services/yearService');

// ---------------------------------------------------------------------------
// Data references, per year container (1 Dec 2026).
//
// The Central DB's dropdowns and its day counts come from the data center's
// reference workbook (data/1_DATA_CENTER_REFERENCE/CentralDataSet.xlsx — the
// same sheets every year's Monitoring Plan workbook carries: UnitSections,
// PSIC_Code, ProjectType, PA_Areas, Holidays_Suspensions). Each year container
// keeps its own copy here, with where it came from:
//
//   source     the workbook it was read from (the reference folder, the year's
//              own Monitoring Plan workbook, or an upload) and when, by whom
//   holidays   the year's national and local holidays and work suspensions,
//              editable — a suspension announced mid-year is added here
//   dayCount   how the "Total no. of days" fields count: weekends, which kinds
//              of holiday are skipped, and the workbook's rule
//   lists      sections and their staff, municipalities (ZIP, district,
//              receiving waterbody), project types by PSIC, protected areas
//
// The workbook's own rule (its Holiday_Dates and TOTAL_NUMBER_OF_DAYS
// columns) is the default: NETWORKDAYS(start, end, every listed date) less
// one unless the two dates are the same day, and never less than 1.
// ---------------------------------------------------------------------------

const COLLECTION = 'ucds-data-references';
const DATA_DIR = process.env.UCDS_DATA_DIR || path.join(__dirname, '..', '..', '..', '..', 'data');
const REFERENCE_DIR = '1_DATA_CENTER_REFERENCE';
const CACHE = 'ucds:refs:';
// The Legal Docket's days processed skip these holidays (modules/legal store.holidaysFor).
function referencesChanged() {
  shortCache.invalidate(CACHE);
  shortCache.invalidate('legal:docket:');
}

const KINDS = ['regular', 'special', 'working', 'local', 'suspension'];
const DEFAULT_DAY_COUNT = Object.freeze({
  weekends: true, // Saturdays and Sundays are not counted
  regular: true, // regular holidays are not counted
  special: true, // special non-working days are not counted
  working: true, // special *working* days: the workbook lists them with the holidays, so it skips them too
  local: 'all', // 'all' (as the workbook), 'place' (only for a record in that place), 'none'
  suspension: true, // work suspensions are not counted
  rule: 'workbook', // 'workbook': NETWORKDAYS − 1 unless the same day, at least 1; 'inclusive': NETWORKDAYS, at least 1
});

const col = async () => {
  await connectToMongo();
  return getDb().collection(COLLECTION);
};

// --- reading a workbook -----------------------------------------------------------

const clean = (v) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim());
const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** A cell as YYYY-MM-DD: a Date (read with cellDates), an Excel serial, or M/D/YY text. */
function dayOf(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // SheetJS gives the local midnight of the cell's day, sometimes a few
    // seconds short of it: half a day on, the date is the cell's either way.
    return isoDay(new Date(v.getTime() + 12 * 3600 * 1000));
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
  const m = String(v).trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  const iso = String(v).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[1]}-${iso[2]}-${iso[3]}` : null;
}

/** A national holiday's kind, from how the sheet names it. */
function nationalKind(name) {
  if (/special\s+working/i.test(name)) return 'working';
  if (/regular/i.test(name)) return 'regular';
  return 'special';
}

const sheetOf = (wb, re) => {
  const name = wb.SheetNames.find((n) => re.test(n));
  return name ? { name, ws: wb.Sheets[name] } : null;
};

/** The Holidays_Suspensions sheet: national (A–B), local (C–E) and suspensions (F–H). */
function readHolidays(XLSX, ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: true });
  const out = [];
  for (const r of rows.slice(2)) {
    const nat = dayOf(r[0]);
    if (nat && clean(r[1])) out.push({ date: nat, name: clean(r[1]), kind: nationalKind(clean(r[1])), location: '' });
    const loc = dayOf(r[2]);
    if (loc && (clean(r[4]) || clean(r[3]))) out.push({ date: loc, name: clean(r[4]) || 'Local holiday', kind: 'local', location: clean(r[3]) });
    const sus = dayOf(r[5]);
    if (sus) out.push({ date: sus, name: clean(r[7]) || 'Work suspension', kind: 'suspension', location: clean(r[6]) });
  }
  return out;
}

/** UnitSections: the section codes across the first row, their people under each. */
function readSections(XLSX, ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: false });
  const head = rows[0] || [];
  const out = [];
  for (let c = 1; c < head.length; c += 1) {
    const code = clean(head[c]);
    if (!code) continue;
    const staff = [...new Set(rows.slice(1).map((r) => clean(r[c])).filter(Boolean))];
    out.push({ code, staff });
  }
  // The first column's list names the sections the register uses.
  const listed = rows.slice(1).map((r) => clean(r[0])).filter(Boolean);
  for (const code of listed) if (!out.some((s) => s.code === code)) out.push({ code, staff: [] });
  return out;
}

/** PSIC_Code (the municipalities): name and ZIP (A–B), district (D–E), receiving waterbody (G–H), under a row naming each province. */
function readMunicipalities(XLSX, ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: false });
  const out = [];
  let province = '';
  for (const r of rows.slice(1)) {
    const name = clean(r[0]);
    if (!name) continue;
    if (!clean(r[1]) && !clean(r[4]) && !clean(r[7])) {
      province = name.replace(/_/g, ' ');
      continue;
    }
    const water = clean(r[7]);
    out.push({ province, name: name.replace(/_/g, ' '), zip: clean(r[1]), district: clean(r[4]), waterbody: water === '-' ? '' : water });
  }
  return out;
}

/** ProjectType: industry category, PSIC code, project type and subtype (MC 2014-005). */
function readProjectTypes(XLSX, ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: false });
  return rows
    .slice(1)
    .map((r) => ({ category: clean(r[0]), psic: clean(r[1]), type: clean(r[3]), subtype: clean(r[4]) }))
    .filter((r) => r.category);
}

/** PA_Areas / protected_areas: area, province, municipality, barangay. */
function readProtectedAreas(XLSX, ws) {
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null, raw: false });
  return rows
    .slice(1)
    .map((r) => ({ area: clean(r[0]), province: clean(r[1]), city: clean(r[2]), barangay: clean(r[3]) }))
    .filter((r) => r.area);
}

/** Everything a reference workbook holds, by list; the sheets it was read from. */
function readWorkbook(XLSX, wb) {
  const found = [];
  const take = (re, reader) => {
    const s = sheetOf(wb, re);
    if (!s) return null;
    found.push(s.name);
    return reader(XLSX, s.ws);
  };
  return {
    holidays: take(/^holidays/i, readHolidays),
    lists: {
      sections: take(/^unit ?sections$/i, readSections),
      municipalities: take(/^psic_code$/i, readMunicipalities),
      projectTypes: take(/^project ?type$/i, readProjectTypes),
      protectedAreas: take(/^(pa_areas|protected_areas?)$/i, readProtectedAreas),
    },
    sheets: found,
  };
}

// --- sources -------------------------------------------------------------------------

const insideData = (rel) => {
  const full = path.resolve(DATA_DIR, rel);
  if (!full.startsWith(path.resolve(DATA_DIR) + path.sep)) throw Object.assign(new Error('That file is not in the data folder.'), { status: 400 });
  return full;
};

/**
 * The workbooks a year's references can be read from: the reference folder's,
 * the year's Monitoring Plan workbooks all together (each province's carries
 * its own local holidays: their holidays are combined), and each of those on
 * its own. Only workbooks with a reference sheet are offered.
 */
async function sourcesFor(year) {
  const XLSX = require('xlsx');
  const out = [];
  const look = async (relDir, label) => {
    const dir = path.join(DATA_DIR, relDir);
    const names = await fsp.readdir(dir).catch(() => []);
    const found = [];
    for (const name of names.filter((n) => /\.xlsx?$/i.test(n) && !n.startsWith('~$')).slice(0, 40)) {
      const rel = path.posix.join(relDir.split(path.sep).join('/'), name);
      try {
        const wb = XLSX.readFile(path.join(dir, name), { bookSheets: true });
        const refs = wb.SheetNames.filter((n) => /^(holidays|unit ?sections|psic_code|project ?type|pa_areas|protected_areas?)/i.test(n));
        if (refs.length) found.push({ id: `folder:${rel}`, file: rel, label, sheets: refs });
      } catch {
        /* an unreadable file is not offered */
      }
    }
    return found;
  };
  out.push(...(await look(REFERENCE_DIR, 'Data center reference')));
  const yearDir = `ucd ${year}`;
  for (const sub of ['MONITORING_PLAN', `MONITORING-PLAN-${year}`, `${year} MONITORING`]) {
    const plans = await look(path.join(yearDir, sub), `${year} Monitoring Plan workbook`);
    if (plans.length > 1) {
      const folder = path.posix.join(yearDir, sub.split(path.sep).join('/'));
      out.push({ id: `all:${folder}`, file: `${folder}/ (${plans.length} workbooks)`, files: plans.map((p) => p.file), label: `Every ${year} Monitoring Plan workbook, holidays combined`, sheets: [...new Set(plans.flatMap((p) => p.sheets))] });
    }
    out.push(...plans);
  }
  return out;
}

// --- the year's document -----------------------------------------------------------

const idOf = (year) => `refs:${year}`;
const blankDoc = (year) => ({
  _id: idOf(year),
  year,
  source: { kind: 'none' },
  holidays: [],
  dayCount: { ...DEFAULT_DAY_COUNT },
  lists: { sections: [], municipalities: [], projectTypes: [], protectedAreas: [] },
});

const countsOf = (doc) => ({
  holidays: doc.holidays?.length || 0,
  sections: doc.lists?.sections?.length || 0,
  municipalities: doc.lists?.municipalities?.length || 0,
  projectTypes: doc.lists?.projectTypes?.length || 0,
  protectedAreas: doc.lists?.protectedAreas?.length || 0,
});

/** A year's references (a blank one until something is imported), with the day-count rules filled in. */
async function forYear(year) {
  const doc = (await (await col()).findOne({ _id: idOf(year) })) || blankDoc(year);
  return { ...doc, dayCount: { ...DEFAULT_DAY_COUNT, ...(doc.dayCount || {}) }, counts: countsOf(doc) };
}

/** Every year container, with what its references hold. */
async function overview() {
  const years = await yearService.listYears({ includeArchived: true });
  const docs = await (await col()).find({}, { projection: { holidays: 1, lists: 1, source: 1, year: 1, updatedAt: 1 } }).toArray();
  const byYear = new Map(docs.map((d) => [d.year, d]));
  return years
    .map((y) => {
      const d = byYear.get(y.year);
      return { year: y.year, label: y.label || String(y.year), status: y.status, source: d?.source || { kind: 'none' }, counts: d ? countsOf(d) : countsOf(blankDoc(y.year)), updatedAt: d?.updatedAt || null };
    })
    .sort((a, b) => b.year - a.year);
}

/**
 * Read a workbook into a year's references. Its lists replace the year's; its
 * holidays replace those of the kinds it lists dated in that year (dates of
 * another year are left out and counted), and holidays added here by hand are
 * kept.
 */
async function importInto(year, { buffer, file, files, kind }, actor) {
  const XLSX = require('xlsx');
  let read;
  if (files?.length) {
    // Several workbooks: every one's holidays, the lists of the first that has each.
    read = { holidays: null, lists: {}, sheets: [] };
    for (const one of files) {
      const r = readWorkbook(XLSX, XLSX.readFile(insideData(one), { cellDates: true }));
      if (r.holidays) read.holidays = [...(read.holidays || []), ...r.holidays];
      for (const [k, v] of Object.entries(r.lists)) if (v?.length && !read.lists[k]?.length) read.lists[k] = v;
      read.sheets = [...new Set([...read.sheets, ...r.sheets])];
    }
  } else {
    read = readWorkbook(XLSX, buffer ? XLSX.read(buffer, { type: 'buffer', cellDates: true }) : XLSX.readFile(insideData(file), { cellDates: true }));
  }
  if (!read.sheets.length) throw Object.assign(new Error('That workbook has none of the reference sheets (Holidays_Suspensions, UnitSections, PSIC_Code, ProjectType, PA_Areas).'), { status: 400 });

  const current = await forYear(year);
  const prefix = String(year);
  const fromFile = dedupe((read.holidays || []).filter((h) => h.date.startsWith(prefix)).map((h) => ({ ...h, id: holidayId(h) })));
  const otherYears = [...new Set((read.holidays || []).filter((h) => !h.date.startsWith(prefix)).map((h) => h.date.slice(0, 4)))];
  const manual = (current.holidays || []).filter((h) => h.manual);
  const holidays = read.holidays ? dedupe([...fromFile, ...manual]) : current.holidays;

  const lists = { ...current.lists };
  for (const [k, v] of Object.entries(read.lists)) if (v && v.length) lists[k] = v;

  const source = { kind, file: file || null, sheets: read.sheets, importedAt: new Date(), importedBy: actor || null };
  await (await col()).updateOne(
    { _id: idOf(year) },
    { $set: { year, source, holidays, lists, updatedAt: new Date(), updatedBy: actor || null }, $setOnInsert: { dayCount: { ...DEFAULT_DAY_COUNT } } },
    { upsert: true }
  );
  referencesChanged();
  const skipped = dedupe((read.holidays || []).filter((h) => !h.date.startsWith(prefix)).map((h) => ({ ...h, id: holidayId(h) }))).length;
  return { references: await forYear(year), skipped: { holidays: skipped, years: otherYears } };
}

const holidayId = (h) => `${h.date}|${h.kind}|${h.location || ''}|${h.name}`.toLowerCase().replace(/[^a-z0-9|-]+/g, '-').slice(0, 160);
function dedupe(list) {
  const seen = new Map();
  for (const h of list) seen.set(h.id || holidayId(h), h);
  return [...seen.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Validate the holidays and the day-count rules sent from the settings. */
function cleanHolidays(list) {
  if (!Array.isArray(list)) throw Object.assign(new Error('Holidays must be a list.'), { status: 400 });
  if (list.length > 400) throw Object.assign(new Error('At most 400 holidays a year.'), { status: 400 });
  return dedupe(
    list.map((h) => {
      const date = dayOf(h?.date);
      const name = clean(h?.name).slice(0, 160);
      if (!date || !name) throw Object.assign(new Error('Each holiday needs a date and a name.'), { status: 400 });
      const kind = KINDS.includes(h.kind) ? h.kind : 'special';
      const out = { date, name, kind, location: clean(h.location).slice(0, 160) };
      out.id = h.id && typeof h.id === 'string' ? h.id.slice(0, 160) : holidayId(out);
      if (h.manual) out.manual = true;
      return out;
    })
  );
}

function cleanDayCount(input = {}) {
  const out = { ...DEFAULT_DAY_COUNT };
  for (const k of ['weekends', 'regular', 'special', 'working', 'suspension']) if (typeof input[k] === 'boolean') out[k] = input[k];
  if (['all', 'place', 'none'].includes(input.local)) out.local = input.local;
  if (['workbook', 'inclusive'].includes(input.rule)) out.rule = input.rule;
  return out;
}

/** Save a year's holidays and day-count rules. */
async function save(year, { holidays, dayCount }, actor) {
  const set = { year, updatedAt: new Date(), updatedBy: actor || null };
  if (holidays !== undefined) set.holidays = cleanHolidays(holidays);
  if (dayCount !== undefined) set.dayCount = cleanDayCount(dayCount);
  await (await col()).updateOne({ _id: idOf(year) }, { $set: set, $setOnInsert: { source: { kind: 'manual' }, lists: blankDoc(year).lists } }, { upsert: true });
  referencesChanged();
  return forYear(year);
}

/**
 * What the record windows count days with: the active year's rules and every
 * year's holidays (a count can run from December into January). Kept five
 * minutes; dropped at once by a save or an import.
 */
function calendar(activeYear) {
  return shortCache.cached(`${CACHE}calendar:${activeYear}`, 5 * 60 * 1000, async () => {
    const docs = await (await col()).find({}, { projection: { year: 1, holidays: 1, dayCount: 1 } }).toArray();
    const own = docs.find((d) => d.year === Number(activeYear));
    const holidays = docs.flatMap((d) => (d.holidays || []).map((h) => ({ date: h.date, name: h.name, kind: h.kind, location: h.location || '' })));
    return { year: Number(activeYear), dayCount: { ...DEFAULT_DAY_COUNT, ...(own?.dayCount || {}) }, holidays: holidays.sort((a, b) => a.date.localeCompare(b.date)) };
  });
}

/** A year's reference lists, for the dropdowns. */
function lists(year) {
  return shortCache.cached(`${CACHE}lists:${year}`, 5 * 60 * 1000, async () => {
    const doc = await (await col()).findOne({ _id: idOf(year) }, { projection: { lists: 1 } });
    return doc?.lists || blankDoc(year).lists;
  });
}

module.exports = { DEFAULT_DAY_COUNT, KINDS, overview, forYear, sourcesFor, importInto, save, calendar, lists, readWorkbook, dayOf, nationalKind, cleanDayCount, cleanHolidays };
