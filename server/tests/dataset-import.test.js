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
