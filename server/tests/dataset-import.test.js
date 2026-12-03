import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { templateFor } from '../../front-end/src/modules/ucds/province/spreadsheet/templateFields.js';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const { readSheet, sheetsToImport, columnName } = require('../services/datasetService');
const { templateColumns } = require('../modules/ucds/services/monitoringTemplate');

// ---------------------------------------------------------------------------
// The year folders' spreadsheets as they were imported on 1 Dec 2026, and the
// Monitoring Plan template as 2026 writes it. No database.
// ---------------------------------------------------------------------------

const sheet = (rows, merges) => {
  const ws = XLSX.utils.aoa_to_sheet(rows);
  if (merges) ws['!merges'] = merges;
  return ws;
};

describe('reading a year spreadsheet', () => {
  it('finds the header under a title and a band, taking a heading merged down from the band', () => {
    const ws = sheet(
      [
        ['EMB REGION III — SURVEY 2026'],
        ['No.', 'GENERAL INFORMATION', null, 'APPLICABLE LAWS', null],
        [null, 'Proponent', 'Address', 'PD 1586', 'RA 9275'],
        [1, 'Alpha Mill', 'San Fernando', 'Yes', null],
        [2, 'Beta Farm', 'Tarlac City', null, 'No'],
      ],
      [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }]
    );
    const { columns, body } = readSheet(XLSX, ws);
    expect(columns).toEqual(['No', 'Proponent', 'Address', 'PD 1586', 'RA 9275']);
    expect(body).toHaveLength(2);
  });

  it('leaves out a template\'s numbered, unfilled lines', () => {
    const ws = sheet([
      ['NO. (Formula in Place)', 'NAME OF FIRM (Input data)', 'ADDRESS (Input data)'],
      [1, 'Alpha Mill', 'Angeles'],
      [2, null, null],
      [3, null, null],
    ]);
    const { columns, body } = readSheet(XLSX, ws);
    expect(columns).toEqual(['NO', 'NAME OF FIRM', 'ADDRESS']);
    expect(body).toHaveLength(1);
  });

  it('names columns MongoDB and the row editor keep (no dots, no leading $)', () => {
    expect(columnName('Lat.')).toBe('Lat');
    expect(columnName('DOCKET NO./REFERENCE NO.')).toBe('DOCKET NO/REFERENCE NO');
    expect(columnName('$amount')).toBe('amount');
    expect(columnName('TYPE CASES / COMPLAINTS (Dropdown)')).toBe('TYPE CASES / COMPLAINTS');
  });

  it('imports the sheets the workbook shows, not hidden ones or lookups', () => {
    const wb = XLSX.utils.book_new();
    for (const name of ['CNC Validation 02-10-2026', 'BULACAN', 'UnitSections', 'Holidays_Suspensions', 'SUMMARY', 'Sheet1']) {
      XLSX.utils.book_append_sheet(wb, sheet([['a', 'b'], [1, 2]]), name);
    }
    wb.Workbook = { Sheets: wb.SheetNames.map((name) => ({ name, Hidden: name.startsWith('CNC') ? 1 : 0 })) };
    expect(sheetsToImport(wb)).toEqual(['BULACAN', 'Sheet1']);
  });
});

describe('the Monitoring Plan template by year', () => {
  it('is 2027\'s from 2027 on', () => {
    expect(templateColumns({ year: 2027 }).map((c) => c.key)).toEqual(templateColumns().map((c) => c.key));
    expect(templateFor(2027).fields.map((f) => f.key)).toEqual(templateColumns().map((c) => c.key));
  });

  it('writes 2026 a year earlier: its own IIS number leads its accomplishment, no 2027 column, no latest status', () => {
    const cols = templateColumns({ year: 2026 });
    const keys = cols.map((c) => c.key);
    expect(keys).not.toContain('iis_no_2027');
    expect(keys).not.toContain('latest_status');
    const own = cols.find((c) => c.key === 'iis_no_2026');
    expect(own.band).toBe('2026 ACCOMPLISHMENT');
    expect(own.group).toBe('2026 MONITORING PLAN');
    expect(cols.find((c) => c.key === 'iis_no_2025').group).toBe('MONITORING REFERENCE');
    expect(cols.filter((c) => /2027/.test(`${c.band} ${c.group}`))).toEqual([]);
  });

  it('is the same in the spreadsheet view as in the export, for 2026 and its healthcare list', () => {
    expect(templateFor(2026).fields.map((f) => f.key)).toEqual(templateColumns({ year: 2026 }).map((c) => c.key));
    expect(templateFor(2026, true).fields.map((f) => f.key)).toEqual(templateColumns({ year: 2026, genset: false }).map((c) => c.key));
    expect(templateFor(2026).groups.find((g) => g.key === 'accomplishment').label).toBe('2026 accomplishment');
    const known = new Set(templateFor(2026).fields.map((f) => f.key));
    expect(templateFor(2026).workingSet.filter((k) => !known.has(k))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// A year table's settings, worked out from its data (1 Dec 2026).
// ---------------------------------------------------------------------------

const ds = require('../services/datasetSettings');

describe('a year table\'s settings', () => {
  it('writes headers in sentence case, keeping the Bureau\'s acronyms', () => {
    expect(ds.headerLabel('NAME OF FIRM')).toBe('Name of firm');
    expect(ds.headerLabel('ECC REFERENCE NO')).toBe('ECC reference no');
    expect(ds.headerLabel('2026 (1ST SEM) IIS NO.')).toBe('2026 (1st sem) IIS no.');
    expect(ds.headerLabel('Type of Permit/Clearance')).toBe('Type of permit/clearance');
  });

  it('reads each column\'s format from its heading and values', () => {
    expect(ds.guessFormat('Date routed to IIS', ['2026-01-12', '2026-02-03'])).toBe('date');
    expect(ds.guessFormat('IIS NO', ['R3-2026-034995'])).toBe('iis');
    expect(ds.guessFormat('ECC Reference Code', ['ECC-R03-1311-0463'])).toBe('text');
    expect(ds.guessFormat('TOTAL NUMBER OF DAYS (Date monitored vs date submitted)', [5, 12])).toBe('text');
    expect(ds.guessFormat('Air survey', [true, false, 'TRUE'])).toBe('checkbox');
    expect(ds.guessFormat('Commitments', ['https://drive.google.com/x', 'https://drive.google.com/y'])).toBe('url');
    expect(ds.guessFormat('Amount', [19500, '10,000.00'])).toBe('amount');
  });

  it('merges the firm\'s or project\'s name with its address, and hides the running number', () => {
    expect(ds.nameAndAddress(['NO', 'NAME OF FIRM', 'ADDRESS'])).toEqual({ name: 'NAME OF FIRM', address: 'ADDRESS' });
    expect(ds.nameAndAddress(['No', 'PROPONENT', 'PROJECT NAME', 'SPECIFIC ADDRESS'])).toEqual({ name: 'PROJECT NAME', address: 'SPECIFIC ADDRESS' });
    const s = ds.autoSheet({ name: 'Sheet1', columns: ['NO', 'NAME OF FIRM', 'ADDRESS', 'IIS NO'] }, [{ data: { NO: 1, 'NAME OF FIRM': 'Alpha', ADDRESS: 'Angeles', 'IIS NO': 'R3-2026-000123' } }]);
    expect(s.columns.find((c) => c.key === 'NO').hidden).toBe(true);
    expect(s.merges[0]).toMatchObject({ label: 'Name of firm and address', columns: ['NAME OF FIRM', 'ADDRESS'] });
    expect(s.columns.find((c) => c.key === 'IIS NO').format).toBe('iis');
  });

  it('keeps what was set for the columns still there on a re-import', async () => {
    const before = { sheets: [{ name: 'S', label: 'Firms', hidden: false, columns: [{ key: 'A', label: 'Alpha', format: 'date', hidden: true }], merges: [{ id: 'm', label: 'AB', columns: ['A', 'B'] }] }] };
    const after = await ds.settingsFor([{ name: 'S', columns: ['A', 'C'] }], async () => [], before);
    expect(after.sheets[0].label).toBe('Firms');
    expect(after.sheets[0].columns[0]).toMatchObject({ key: 'A', label: 'Alpha', format: 'date', hidden: true });
    expect(after.sheets[0].columns[1].key).toBe('C');
    expect(after.sheets[0].merges).toEqual([]); // B is gone: one column is no merge
  });

  it('stores only known sheets, columns and formats from the editor', () => {
    const clean = ds.cleanSettings(
      { sheets: [{ name: 'S', label: '  Firms  ', columns: [{ key: 'A', label: 'Alpha', format: 'evil' }, { key: 'Z', label: 'nope' }], merges: [{ label: 'AB', columns: ['A', 'B', 'Z'] }, { label: 'one', columns: ['A'] }] }, { name: 'X' }] },
      [{ name: 'S', columns: ['A', 'B'] }]
    );
    expect(clean.sheets).toHaveLength(1);
    expect(clean.sheets[0].label).toBe('Firms');
    expect(clean.sheets[0].columns.map((c) => c.key)).toEqual(['A', 'B']);
    expect(clean.sheets[0].columns[0].format).toBe('text');
    expect(clean.sheets[0].merges).toHaveLength(1);
    expect(clean.sheets[0].merges[0].columns).toEqual(['A', 'B']);
  });
});

describe('the API on the office network in development', () => {
  const cors = require('../config/cors');
  it('lets in a dev server at a LAN or local address outside production, and only listed origins in production', () => {
    const env = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'development';
      expect(cors.isDevLanOrigin('http://192.168.0.101:5173')).toBe(true);
      expect(cors.isDevLanOrigin('http://localhost:4173')).toBe(true);
      expect(cors.isDevLanOrigin('http://192.168.0.101:3000')).toBe(false);
      expect(cors.isDevLanOrigin('http://evil.example.com:5173')).toBe(false);
      expect(cors.isDevLanOrigin('https://192.168.0.101:5173')).toBe(false);
      process.env.NODE_ENV = 'production';
      expect(cors.isDevLanOrigin('http://192.168.0.101:5173')).toBe(false);
    } finally {
      process.env.NODE_ENV = env;
    }
  });
});

describe('a year table\'s Serial No and record tabs', () => {
  it('numbers a sheet by its serial, else its running number, else the row\'s place', () => {
    expect(ds.serialColumn(['No', 'Serial_No', 'Name'])).toBe('Serial_No');
    expect(ds.serialColumn(['No', 'Name'])).toBe('No');
    expect(ds.serialColumn(['Province', 'Name'])).toBe('');
  });

  it('puts each column in a tab by its kind, or by the workbook\'s header band', () => {
    expect(ds.groupOf('NAME OF FIRM')).toBe('General information');
    expect(ds.groupOf('PTO CODE')).toBe('Permits and clearances');
    expect(ds.groupOf('Date monitored')).toBe('Monitoring');
    expect(ds.groupOf('Zebra')).toBe('Other details');
    const s = ds.autoSheet({ name: 'S', columns: ['No', 'Project Name'], bands: { 'Project Name': 'GENERAL INFORMATION' } }, []);
    expect(s.columns.find((c) => c.key === 'Project Name').group).toBe('General information');
    expect(s.serial).toBe('No');
  });

  it('reads the header bands from cells merged across the columns above the header', () => {
    const ws = XLSX.utils.aoa_to_sheet([
      ['GENERAL INFORMATION', null, 'LEGAL'],
      ['Name', 'Address', 'Docket no'],
      ['Alpha', 'Angeles', 'D-1'],
    ]);
    ws['!merges'] = [{ s: { r: 0, c: 0 }, e: { r: 0, c: 1 } }];
    const { bands } = readSheet(XLSX, ws);
    expect(bands).toEqual({ Name: 'GENERAL INFORMATION', Address: 'GENERAL INFORMATION' });
  });

  it('stores a Serial No that is one of the sheet\'s columns, or the row\'s place, and a tab per column', () => {
    const sheets = [{ name: 'S', columns: ['No', 'A'] }];
    expect(ds.cleanSettings({ sheets: [{ name: 'S', serial: 'A', columns: [{ key: 'A', group: 'Mine' }] }] }, sheets).sheets[0]).toMatchObject({ serial: 'A' });
    expect(ds.cleanSettings({ sheets: [{ name: 'S', serial: '', columns: [] }] }, sheets).sheets[0].serial).toBe('');
    const bad = ds.cleanSettings({ sheets: [{ name: 'S', serial: 'nope', columns: [{ key: 'A', group: 'Mine' }] }] }, sheets).sheets[0];
    expect(bad.serial).toBe('No');
    expect(bad.columns.find((c) => c.key === 'A').group).toBe('Mine');
  });
});

describe('a year table\'s alignment and merged columns', () => {
  it('aligns checkboxes centre, numbers and amounts right, the rest left, unless set', () => {
    const s = ds.autoSheet({ name: 'S', columns: ['Air survey', 'Amount', 'Name'] }, [{ data: { 'Air survey': true, Amount: 19500, Name: 'Alpha' } }]);
    expect(s.columns.map((c) => c.align)).toEqual(['center', 'right', 'left']);
    const clean = ds.cleanSettings({ sheets: [{ name: 'S', columns: [{ key: 'Name', align: 'right' }, { key: 'Amount', align: 'sideways', format: 'amount' }] }] }, [{ name: 'S', columns: ['Name', 'Amount'] }]);
    expect(clean.sheets[0].columns.map((c) => c.align)).toEqual(['right', 'right']);
  });

  it('keeps a merge\'s description and its tags style', () => {
    const clean = ds.cleanSettings(
      { sheets: [{ name: 'S', merges: [{ label: 'Applicable laws', columns: ['A', 'B'], separator: 'chips', description: 'The laws the survey covers.' }] }] },
      [{ name: 'S', columns: ['A', 'B'] }]
    );
    expect(clean.sheets[0].merges[0]).toMatchObject({ label: 'Applicable laws', separator: 'chips', description: 'The laws the survey covers.' });
    const auto = ds.autoSheet({ name: 'S', columns: ['NAME OF FIRM', 'ADDRESS'] }, []);
    expect(auto.merges[0].description).toMatch(/address/i);
  });
});

describe('a year table\'s column widths', () => {
  it('keeps a width from 60 to 800 pixels for a column or a merge, else works it out', () => {
    const clean = ds.cleanSettings(
      { sheets: [{ name: 'S', columns: [{ key: 'A', width: 250 }, { key: 'B', width: 5 }], merges: [{ label: 'M', columns: ['A', 'B'], width: 400 }] }] },
      [{ name: 'S', columns: ['A', 'B'] }]
    );
    expect(clean.sheets[0].columns.map((c) => c.width)).toEqual([250, null]);
    expect(clean.sheets[0].merges[0].width).toBe(400);
    expect(ds.widthOf('900')).toBeNull();
  });
});

describe('merges suggested for a year table (3 Dec 2026)', () => {
  const cols = (keys, formats = {}) => keys.map((key) => ({ key, format: formats[key] || 'text', hidden: false }));

  it('joins the families of columns the 2026 sheets carry side by side', () => {
    const list = ds.suggestMerges(
      cols(
        ['Serial_No', 'AIR SURVEY (8749)', 'WATER SURVEY (9275)', 'HAZWASTE SURVEY (6969)', 'Longitude', 'Latitude', 'Barangay', 'City', 'Province', 'SECTION/UNIT IN CHARGED', 'INSPECTOR / HANDLER', 'Date Surveyed (mm/dd/yyyy)', 'Date routed to IIS (mm/dd/yyyy)', 'Date Report signed (mm/dd/yyyy)', 'TOTAL NUMBER OF DAYS (Date surveyed VS Date routed)'],
        { 'AIR SURVEY (8749)': 'checkbox', 'WATER SURVEY (9275)': 'checkbox', 'HAZWASTE SURVEY (6969)': 'checkbox' }
      ),
      { serial: 'Serial_No' }
    );
    const by = Object.fromEntries(list.map((m) => [m.id, m]));
    expect(by['auto-checklist']).toMatchObject({ separator: 'chips', columns: ['AIR SURVEY (8749)', 'WATER SURVEY (9275)', 'HAZWASTE SURVEY (6969)'] });
    expect(by['auto-coordinates'].columns).toEqual(['Latitude', 'Longitude']);
    expect(by['auto-location'].columns).toEqual(['Barangay', 'City', 'Province']);
    expect(by['auto-section-inspector'].columns).toEqual(['SECTION/UNIT IN CHARGED', 'INSPECTOR / HANDLER']);
    const dates = list.find((m) => m.id.startsWith('auto-dates'));
    expect(dates).toMatchObject({ separator: 'labels', label: 'Date surveyed to report signed' });
    expect(dates.columns).toHaveLength(4);
    // No column in two merges, and never the numbering column.
    const all = list.flatMap((m) => m.columns);
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain('Serial_No');
  });

  it('keeps a permit with its own dates, not a letter dated further along, and leaves taken columns', () => {
    const list = ds.suggestMerges(cols(['ECC NO', 'Category', 'Date ECC Issued', 'Remarks', 'Notes', 'Other', 'Advise Letter/Notice Date Issued', 'Tracking of Reports (To be filled out by Planning Section)', 'ENMO Assigned']), { taken: ['Category'] });
    expect(list.find((m) => m.id === 'auto-permit').columns).toEqual(['ECC NO', 'Date ECC Issued']);
    expect(list.some((m) => m.id === 'auto-section-inspector')).toBe(false);
  });

  it('suggests, for saved settings, only what is not merged yet', () => {
    const settings = { sheets: [{ name: 'S', serial: '', columns: cols(['Lat', 'Long', 'Remarks']), merges: [{ id: 'm', columns: ['Lat', 'Remarks'] }] }] };
    expect(ds.suggestionsFor(settings, 2026)).toEqual({});
    expect(ds.suggestionsFor({ sheets: [{ ...settings.sheets[0], merges: [] }] }, 2026).S[0].columns).toEqual(['Lat', 'Long']);
  });
});
