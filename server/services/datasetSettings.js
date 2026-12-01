// ---------------------------------------------------------------------------
// How a year spreadsheet is shown: its menu name, its sheets' tab names, and
// per column the label, the format and whether it is shown, plus columns
// merged into one (1 Dec 2026).
//
// Kept on the dataset's registry entry ({ settings }), edited in Universe
// Central DB > Data Management (or the table's own Settings button) by a
// Developer, Administrator or Planning Admin. Worked out from the data the
// first time, so a new import reads well before anyone touches it:
//
//   - headers in sentence case ("NAME OF FIRM" -> "Name of firm"), keeping
//     the Bureau's acronyms (IIS, ECC, CNC, PD, RA, LGU…);
//   - the sheet's own running number ("No.") hidden: the table's row
//     number is the one number column;
//   - the firm's / project's name merged with its address;
//   - IIS reference numbers as links to the One EMB document tracker,
//     dates as MM/DD/YYYY, TRUE/FALSE as checkboxes (Excel's checkboxes),
//     web addresses as links, amounts in pesos.
//
// A re-import keeps what was set for the columns still there and works out
// the new ones; nothing here changes a row.
// ---------------------------------------------------------------------------

const FORMATS = ['text', 'number', 'date', 'checkbox', 'iis', 'url', 'amount'];

const ACRONYMS = new Set(
  'IIS ECC CNC PTO WWDP PCO LGU LGUS MBA ENMO ESWM SLF MRF ODS RA PD DENR EMB NOV OR ID PSIC BOD SWM TSD TRC HWG CMR SMR POA ECP EIA EIS IEE GES PAB TC WFP PDS RCA CEPA CO PEMU CPD WAQMS TCHWMS AWECMES PISMU IPCR NCR CAR DPWH NGO HUC GPS URL QR SEC DTI BIR PHP ICIR MC DAO DOH FDA CHED DEPED LTO PNP BFP MENRO PENRO CENRO PENR EMS EMP ISO NA ECA CRS AQMS PETC PMVIS WQM DS DP WWTF STP MOA MOU II III IV VI VII VIII IX XI XII'.split(' ')
);

/** "NAME OF FIRM (Input data)" -> "Name of firm"; "ECC REFERENCE NO" -> "ECC reference no". */
function headerLabel(name) {
  let first = true;
  return String(name ?? '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[A-Za-z][A-Za-z']*/g, (word, at, whole) => {
      // "1ST", "2ND": an ordinal's letters, in lower case, never the capital word.
      if (at > 0 && /\d/.test(whole[at - 1])) {
        first = false;
        return word.toLowerCase();
      }
      const upper = word.toUpperCase();
      const out = ACRONYMS.has(upper) ? upper : first ? word[0].toUpperCase() + word.slice(1).toLowerCase() : word.toLowerCase();
      first = false;
      return out;
    });
}

const blank = (v) => v == null || String(v).trim() === '';
const share = (values, test) => (values.length ? values.filter(test).length / values.length : 0);

// An IIS transaction number: "R3-2026-034995". Not an ECC code ("ECC-R03-1311-0463").
const IIS_NO = /(?<![A-Za-z0-9-])R\d-20\d{2}-\d{5,7}\b/i;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const SLASH_DAY = /^\d{1,2}\/\d{1,2}\/(\d{2}|\d{4})$/;
const isSerialDay = (v) => typeof v === 'number' && v > 20000 && v < 80000;
const looksLikeDay = (v) => isSerialDay(v) || ISO_DAY.test(String(v).trim()) || SLASH_DAY.test(String(v).trim());
const DATE_HEADER = /date|issued|approved|expir|monitored|routed|signed|validity|deadline|received|conducted|installed|inspected|released|submitted|filed|scheduled/i;
// "Total number of days (date monitored vs date submitted)": a count, not a day.
const COUNT_HEADER = /\bdays\b|number of|\bno\.? of\b|\bcount\b|\btotal\b/i;
const isDateHeader = (column) => DATE_HEADER.test(column) && !COUNT_HEADER.test(column);
const isBool = (v) => typeof v === 'boolean' || /^(true|false)$/i.test(String(v).trim());

/** A column's format, from its heading and its values. */
function guessFormat(column, values) {
  const filled = values.filter((v) => !blank(v));
  const iisHeader = /\biis\b/i.test(column) && !DATE_HEADER.test(column);
  if (!filled.length) return isDateHeader(column) ? 'date' : iisHeader ? 'iis' : 'text';
  if (share(filled, isBool) === 1) return 'checkbox';
  // Dates first: "Date routed to IIS" holds days, not IIS numbers.
  if ((isDateHeader(column) && share(filled, looksLikeDay) >= 0.6) || share(filled, (v) => ISO_DAY.test(String(v).trim())) >= 0.8) return 'date';
  if (share(filled, (v) => IIS_NO.test(String(v))) >= 0.5 || (iisHeader && filled.some((v) => IIS_NO.test(String(v))))) return 'iis';
  if (share(filled, (v) => /^https?:\/\//i.test(String(v).trim())) >= 0.6) return 'url';
  if (/amount|penalty|fee|fine|cost|price/i.test(column) && share(filled, (v) => typeof v === 'number' || /^[\d,.\s₱]+$/.test(String(v))) >= 0.8) return 'amount';
  return 'text';
}

// The running-number column a template fills in ahead ("No.", "#").
const NUMBERING = /^(no|#|item|item no|count|seq|sequence)$/i;
// A sheet's own serial ("Serial_No", "Serial No.").
const SERIAL = /^serial[\s_]*(no|number)?\.?$/i;

/**
 * The column a sheet is numbered by (shown first, as "Serial No"): its serial
 * column, else its running number ("No."), else none — the row's place.
 */
function serialColumn(columns) {
  return columns.find((c) => SERIAL.test(String(c).trim())) || columns.find((c) => NUMBERING.test(String(c).trim())) || '';
}

// The record window's tabs, when the workbook has no header band to say:
// a column goes with the others of its kind (front-end datasetFormat.groupOf
// does the same for settings saved before tabs existed).
const GROUPS = [
  ['Permits and clearances', /\b(ecc|cnc|pto|wwdp|haz|hwg|pco|permit|clearance|certificate|accreditation|licen[cs]e|reference code|decision)\b/i],
  ['Monitoring', /\b(iis|monitor|inspect|inspector|handler|section|unit|routed|signed|schedule|days|survey|status|remarks?|recommend|finding|complian|nov|violation|validated|accomplish|target|report|focal|staff|enmo)\b|date/i],
  ['General information', /\b(name|firm|company|proponent|project|establishment|address|location|barangay|brgy|municipality|city|province|district|region|lgu|contact|lat|long|coordinates|mba|manila bay|waterbody|classification|category|type|psic|industry|zip|area|population)\b/i],
];
function groupOf(column) {
  for (const [name, re] of GROUPS) if (re.test(String(column))) return name;
  return 'Other details';
}
// Whose name a row is about, in the order the Bureau's sheets prefer.
const NAME_COLUMNS = [
  /^name of (the )?(firm|establishment|company)$/i,
  /^(firm|establishment|company)( name)?$/i,
  /^(project title|project name|name of (the )?project)$/i,
  /^(proponent|proponent name|name of proponent)$/i,
  /^(lgu|municipality|name)$/i,
];
const ADDRESS = /^(address|complete address|specific address|project location|location|location of the facility)$/i;

/** The name column and the address column a sheet's default merge joins, or null. */
function nameAndAddress(columns) {
  const plain = (c) => String(c).replace(/\s*\(.*?\)\s*/g, ' ').trim();
  let name = null;
  for (const re of NAME_COLUMNS) {
    name = columns.find((c) => re.test(plain(c)));
    if (name) break;
  }
  const address = columns.find((c) => ADDRESS.test(plain(c))) || columns.find((c) => /address/i.test(c) && !/mailing|e-?mail/i.test(c));
  return name && address && name !== address ? { name, address } : null;
}

/** A sheet's settings worked out from its columns and some of its rows. */
function autoSheet(sheet, rows) {
  const columns = sheet.columns.map((key) => {
    const values = rows.map((r) => r.data?.[key]);
    // The tab: the workbook's own header band over the column ("GENERAL
    // INFORMATION"), when it has one; else the column's kind.
    const band = sheet.bands?.[key];
    const format = guessFormat(key, values);
    return {
      key,
      label: headerLabel(key),
      format,
      hidden: NUMBERING.test(String(key).trim()),
      group: band ? headerLabel(band).slice(0, 40) : groupOf(key),
      align: defaultAlign(format),
    };
  });
  const pair = nameAndAddress(sheet.columns);
  const merges = pair
    ? [
        {
          id: 'name-address',
          label: `${headerLabel(pair.name)} and address`,
          columns: [pair.name, pair.address],
          separator: 'line',
          description: `${headerLabel(pair.name)} in bold, its address under it.`,
        },
      ]
    : [];
  return { name: sheet.name, label: sheet.name, hidden: false, serial: serialColumn(sheet.columns), columns, merges };
}

/**
 * The settings for a dataset's sheets: what was set before, for the sheets
 * and columns still there, and worked out for the rest. `rowsOf(sheet)` gives
 * some of a sheet's rows (an import has them all; an older dataset reads a
 * sample).
 */
async function settingsFor(sheets, rowsOf, previous) {
  const before = new Map((previous?.sheets || []).map((s) => [s.name, s]));
  const out = [];
  for (const sheet of sheets) {
    const auto = autoSheet(sheet, await rowsOf(sheet.name));
    const kept = before.get(sheet.name);
    if (!kept) {
      out.push(auto);
      continue;
    }
    const keptCols = new Map((kept.columns || []).map((c) => [c.key, c]));
    out.push({
      name: sheet.name,
      label: kept.label || auto.label,
      hidden: Boolean(kept.hidden),
      // The numbering column chosen, while it is still on the sheet ('' is the row's place).
      serial: kept.serial === '' || sheet.columns.includes(kept.serial) ? kept.serial : auto.serial,
      columns: auto.columns.map((c) => (keptCols.has(c.key) ? { ...c, ...pick(keptCols.get(c.key)) } : c)),
      // A merge keeps only the columns still on the sheet; one left with fewer than two is dropped.
      merges: (kept.merges || [])
        .map((m) => ({ ...m, columns: m.columns.filter((c) => sheet.columns.includes(c)) }))
        .filter((m) => m.columns.length >= 2),
    });
  }
  return { sheets: out };
}
const pick = (c) => ({
  label: c.label,
  format: c.format,
  hidden: Boolean(c.hidden),
  ...(c.group ? { group: c.group } : {}),
  ...(ALIGNS.includes(c.align) ? { align: c.align } : {}),
  ...(widthOf(c.width) ? { width: widthOf(c.width) } : {}),
});

// A column's width in the table, in pixels (60 to 800); null is worked out
// from its heading and values.
const widthOf = (v) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= 60 && n <= 800 ? n : null;
};

// A column's alignment in the table: checkboxes centred, numbers and amounts
// to the right, the rest to the left — unless Table settings say otherwise.
const ALIGNS = ['left', 'center', 'right'];
function defaultAlign(format) {
  if (format === 'checkbox') return 'center';
  if (format === 'number' || format === 'amount') return 'right';
  return 'left';
}
// How a merged column's parts sit together: one under the other, joined by a
// comma, a dash or a space, or as tags side by side (checkboxes with their labels).
const SEPARATORS = ['line', 'comma', 'dash', 'space', 'chips'];

/**
 * Settings as sent by the editor, checked against the dataset's sheets:
 * known sheets and columns only, known formats, labels trimmed, merges of two
 * or more of the sheet's own columns. Anything else is dropped, not stored.
 */
function cleanSettings(input, sheets) {
  const byName = new Map(sheets.map((s) => [s.name, s]));
  const text = (v, max = 120) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  const out = [];
  for (const s of Array.isArray(input?.sheets) ? input.sheets : []) {
    const sheet = byName.get(s?.name);
    if (!sheet) continue;
    const given = new Map((Array.isArray(s.columns) ? s.columns : []).map((c) => [c?.key, c]));
    const columns = sheet.columns.map((key) => {
      const c = given.get(key) || {};
      const format = FORMATS.includes(c.format) ? c.format : 'text';
      return {
        key,
        label: text(c.label) || headerLabel(key),
        format,
        hidden: Boolean(c.hidden),
        group: text(c.group, 40) || groupOf(key),
        align: ALIGNS.includes(c.align) ? c.align : defaultAlign(format),
        width: widthOf(c.width),
      };
    });
    // The numbering column: one of the sheet's, or '' for the row's place.
    const serial = s.serial === '' || sheet.columns.includes(s.serial) ? s.serial : serialColumn(sheet.columns);
    const merges = (Array.isArray(s.merges) ? s.merges : [])
      .map((m, i) => ({
        id: text(m?.id, 40) || `merge-${i + 1}`,
        label: text(m?.label) || 'Merged',
        columns: [...new Set((Array.isArray(m?.columns) ? m.columns : []).filter((c) => sheet.columns.includes(c)))],
        separator: SEPARATORS.includes(m?.separator) ? m.separator : 'line',
        // What the merged column holds, shown on hover over its heading.
        description: text(m?.description, 240),
        align: ALIGNS.includes(m?.align) ? m.align : 'left',
        width: widthOf(m?.width),
      }))
      .filter((m) => m.columns.length >= 2)
      .slice(0, 20);
    out.push({ name: sheet.name, label: text(s.label, 60) || sheet.name, hidden: Boolean(s.hidden), serial, columns, merges });
  }
  // Every sheet keeps an entry, so a sheet left out by the editor is not lost.
  for (const sheet of sheets) if (!out.some((s) => s.name === sheet.name)) out.push(autoSheet(sheet, []));
  return { sheets: out };
}

module.exports = { FORMATS, ALIGNS, SEPARATORS, headerLabel, guessFormat, nameAndAddress, serialColumn, groupOf, defaultAlign, widthOf, autoSheet, settingsFor, cleanSettings };
