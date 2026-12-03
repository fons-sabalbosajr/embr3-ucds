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

// ── Columns that read better as one (3 Dec 2026) ─────────────────────────────
//
// The year tables carry the same families of columns side by side: latitude
// and longitude, the section and its inspector, a permit's number and its
// dates, the run of report dates with the days between them, a checklist of
// TRUE/FALSE columns, the address split into its parts. Each family is
// suggested as one merged column; a column goes into one merge at most, and
// nothing is suggested from hidden columns or the numbering column. A person
// takes them or leaves them in Table settings; a new import starts with them.

// The heading without its notes in brackets, underscores as spaces ("TOTAL_NUMBER_OF_DAYS").
const plainOf = (c) => String(c).replace(/_/g, ' ').replace(/\s*\(.*?\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
const spaced = (c) => String(c).replace(/_/g, ' ');
// "Date Report signed (Date forwarded to Focal person) (mm/dd/yyyy)" -> "Date report signed".
const shortLabel = (c) => headerLabel(plainOf(c)) || headerLabel(c);
const DAY_COUNT = /total (number|no) of days|prescribed days/i;
const LAT = /^(lat|latitude)$/i;
const LONG = /^(long|longitude|longtitude|lng)$/i;
const SECTION = /section|unit in[ -]?charge|in-?charged/i;
const INSPECTOR = /inspector|handler|enmo assigned/i;
const PERMIT_NO = /(reference|permit|clearance|ecc|cnc|wwdp|pto)\s*(no|number)|^referenceno$|^(ecc|cnc|wwdp|pto)\b.*\breference/i;
const PERMIT_TYPE = /^type of (permit|clearance)|^category$/i;
const PERMIT_DATE = /date (permit |ecc |cnc )?(issued|of issuance|approved)|^decisiondate$|^date (ecc|cnc) issued$|permit validity|^validity|expir/i;
const ADDRESS_PART = /^(street|barangay|brgy|city|municipality|city\/municipality|covered municipality\/ies|province)$/i;
const INDUSTRY = /industry|psic|project type|sub-?type/i;
const NOV = /docket|pab case|nov issued|issuance of nov|recommendation for nov/i;
const YES_NO = /\(y\/n\)/i;

/**
 * Merges suggested for a sheet's columns. `columns`: [{ key, format, hidden,
 * group }] in the sheet's order; `taken`: column keys already in a merge.
 */
function suggestMerges(columns, { taken = [], serial = '', year = null } = {}) {
  const used = new Set([...taken, serial].filter(Boolean));
  const open = columns.filter((c) => !c.hidden && !used.has(c.key));
  const free = (c) => c && !used.has(c.key);
  const out = [];
  const add = (id, label, cols, separator, description) => {
    const keys = [...new Set(cols.filter(free).map((c) => c.key))];
    if (keys.length < 2) return;
    keys.forEach((k) => used.add(k));
    out.push({ id: `auto-${id}`, label, columns: keys, separator, description });
  };
  const find = (re, test = plainOf) => open.find((c) => free(c) && re.test(test(c.key)));
  const all = (re, test = plainOf) => open.filter((c) => free(c) && re.test(test(c.key)));

  // A checklist: three or more TRUE/FALSE columns (the laws a survey covers).
  const checks = all(/./).filter((c) => c.format === 'checkbox');
  if (checks.length >= 3) {
    const group = checks[0].group && !/^other details$/i.test(checks[0].group) ? checks[0].group : 'Checklist';
    add('checklist', group, checks, 'chips', `${checks.length} checkboxes in one, one line each, ticked or not.`);
  }

  // The coordinates, latitude first — unless the sheet already has them in one column.
  if (!open.some((c) => /^coordinates$/i.test(plainOf(c.key)))) {
    const lat = find(LAT);
    const long = find(LONG);
    if (lat && long) add('coordinates', 'Coordinates', [lat, long], 'comma', 'Latitude, longitude.');
  }

  // The section and who handles the firm. Of several section columns ("2025
  // SECTION", "2026 SECTION"), the year's own, else the last.
  // By the heading without its notes: "Tracking of reports (… Planning Section)" is no section.
  const sections = all(SECTION);
  const section = sections.find((c) => year && String(c.key).includes(String(year))) || sections[sections.length - 1];
  const inspector = find(INSPECTOR);
  if (section && inspector) add('section-inspector', 'Section and inspector', [section, inspector], 'line', 'The section or unit in charge, its inspector or handler under it.');

  // A permit: its number, and its kind and dates written next to it (three
  // columns either side) — not another date further along ("Advise letter/
  // notice date issued").
  const permitNo = find(PERMIT_NO, spaced);
  if (permitNo && permitNo.format !== 'iis') {
    const at = open.indexOf(permitNo);
    const near = open.filter((c, i) => Math.abs(i - at) <= 3 && free(c) && c !== permitNo && !NOV.test(c.key) && !/advise|notice|letter/i.test(c.key));
    const parts = [permitNo, near.find((c) => PERMIT_TYPE.test(plainOf(c.key))), ...near.filter((c) => PERMIT_DATE.test(spaced(c.key)))].filter(Boolean);
    const name = /^referenceno$/i.test(permitNo.key) ? 'Reference no' : shortLabel(permitNo.key);
    add('permit', `${name} and dates`, parts, 'labels', 'The permit or clearance number, its kind and its dates, each named.');
  }

  // The notice of violation: docket, case number, date issued.
  add('nov', 'Notice of violation', all(NOV, (k) => k), 'labels', 'The docket and case numbers and the date the NOV was issued, each named.');

  // The industry: type, sub-type, classification and PSIC code.
  add('industry', 'Industry', all(INDUSTRY, (k) => k), 'line', 'Project type, sub-type, classification and PSIC code, one under the other.');

  // The address in its parts: barangay, city, province.
  add('location', 'Location', all(ADDRESS_PART), 'comma', 'Street, barangay, city or municipality and province.');

  // Yes/no requirements: "With letter? (Y/N)".
  add('requirements', 'Requirements', all(YES_NO, (k) => k), 'labels', 'Each yes/no requirement, named.');

  // Pairs written side by side: an amount and its share ("Biodegradable (kg/day)",
  // "Bio (%)"), the month and quarter reported, the source of a complaint and its details.
  open.forEach((c, i) => {
    const next = open[i + 1];
    if (free(c) && free(next) && /\(kg\/day\)\s*$/i.test(c.key) && /\(%\)\s*$/i.test(next.key)) {
      add(`share-${i}`, shortLabel(c.key), [c, next], 'line', `${shortLabel(c.key)} in kg/day, its share under it.`);
    }
  });
  add('reported-co', 'Reported to CO', all(/^reported to co/i, (k) => k), 'comma', 'The month and the quarter reported to the Central Office.');
  add('complaint-source', 'Source of complaint', all(/^source of complaints?/i, (k) => k), 'line', 'How the complaint came in, who sent it under it.');

  // The report's dates and the days between them: each unbroken run of
  // three or more (two dates at least) as one, each line named. A run of
  // more than six is two: the dates, and the days.
  // By the heading without its notes ("Status (… with date of last updates)"
  // is no date), and never a link, a number or a checkbox ("Signed document").
  const isCount = (c) => DAY_COUNT.test(spaced(c.key));
  const isDate = (c) => !isCount(c) && (c.format === 'date' || (isDateHeader(plainOf(c.key)) && !['url', 'iis', 'checkbox', 'amount', 'number'].includes(c.format)));
  let run = [];
  const flush = () => {
    const dates = run.filter(isDate);
    if (run.length >= 3 && dates.length >= 2) {
      const counts = run.filter(isCount);
      const name = `${shortLabel(dates[0].key)} to ${shortLabel(dates[dates.length - 1].key).replace(/^date (of )?/i, '')}`;
      if (run.length > 6 && counts.length >= 2) {
        add(`dates-${out.length}`, name, dates, 'labels', 'The report dates, each named.');
        add(`days-${out.length}`, 'Days taken', counts, 'labels', 'The days between the report dates, each named.');
      } else {
        add(`dates-${out.length}`, name, run, 'labels', 'The report dates and the days between them, each named.');
      }
    }
    run = [];
  };
  for (const c of columns) {
    if (c.hidden || c.key === serial) continue;
    if (free(c) && (isDate(c) || isCount(c))) run.push(c);
    else flush();
  }
  flush();

  return out;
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
  const serial = serialColumn(sheet.columns);
  // The families of columns that read better as one (suggestMerges).
  merges.push(...suggestMerges(columns, { taken: merges.flatMap((m) => m.columns), serial, year: sheet.year }));
  return { name: sheet.name, label: sheet.name, hidden: false, serial, columns, merges };
}

/**
 * The merges suggested for each sheet of saved settings, from the columns not
 * merged yet: { [sheet name]: merges }. Table settings offers them.
 */
function suggestionsFor(settings, year) {
  const out = {};
  for (const s of settings?.sheets || []) {
    const list = suggestMerges(s.columns || [], { taken: (s.merges || []).flatMap((m) => m.columns), serial: s.serial, year });
    if (list.length) out[s.name] = list;
  }
  return out;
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
// 'labels': one under the other, each part after its column's name ("Date routed: 01/07/2026").
const SEPARATORS = ['line', 'labels', 'comma', 'dash', 'space', 'chips'];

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

module.exports = { FORMATS, ALIGNS, SEPARATORS, headerLabel, guessFormat, nameAndAddress, serialColumn, groupOf, defaultAlign, widthOf, autoSheet, suggestMerges, suggestionsFor, settingsFor, cleanSettings };
