import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';
import { countWorkDays, closedDays, placeMatches, DEFAULT_DAY_COUNT } from '../../front-end/src/shared/workDays.js';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const refs = require('../modules/ucds/services/dataReferences');

// ---------------------------------------------------------------------------
// Data references (1 Dec 2026): the reference workbook's sheets as the
// settings read them, and "Total no. of days" as the Monitoring Plan
// workbook counts it — NETWORKDAYS(start, end, Holiday_Dates) less one unless
// the same day, at least 1. No database.
// ---------------------------------------------------------------------------

const book = (sheets) => {
  const wb = XLSX.utils.book_new();
  for (const [name, rows] of Object.entries(sheets)) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
  return wb;
};

describe('reading a reference workbook', () => {
  const wb = book({
    Holidays_Suspensions: [
      ['National_Holidays', null, 'Local_Holidays', null, null, 'Suspension', null, null],
      ['Date', 'Activity', 'Date', 'Location', 'Activity', 'Date', 'Location', 'Activity'],
      ['1/1/27', "New Year's Day – Regular Holiday", '2/4/27', 'City of San Fernando, Pampanga', 'Cityhood Day', '7/1/27', 'Pampanga', 'Typhoon'],
      ['2/25/27', 'EDSA Anniversary – Special Working Day', null, null, null, null, null, null],
      ['8/21/27', 'Ninoy Aquino Day – Special Non-Working Day', null, null, null, null, null, null],
    ],
    UnitSections: [
      ['Section/Unit', null, 'WAQMS', null, 'TCHWMS'],
      ['CPD', null, 'Ana B. Cruz', null, 'Ben D. Reyes'],
      ['WAQMS', null, 'Carla E. Santos', null, null],
    ],
    PSIC_Code: [
      [null, 'Zip Code', null, 'Municipality', 'District', null, 'Municipality', 'Receiving\nWaterbody'],
      ['Aurora', null, null, 'Aurora', null, null, 'Aurora', null],
      ['Baler', '3200', null, 'Baler', 'I', null, 'Baler', '-'],
      ['Bataan', null, null, 'Bataan', null, null, 'Bataan', null],
      ['Abucay', '2114', null, 'Abucay', 'I', null, 'Abucay', 'Abucay River'],
    ],
    ProjectType: [
      ['Industry Category', 'PSIC Code', null, 'Industry Project Type', 'Subtype'],
      ['Academy', '85', null, 'Infrastructure Projects', 'Building'],
    ],
    PA_Areas: [
      ['PROTECTED AREA', 'PROVINCE', 'MUNICIPALITY/ CITY', 'BARANGAY'],
      ['AMRO RIVER PROTECTED LANDSCAPE', 'AURORA', 'CASIGURAN', 'TABAS'],
    ],
  });
  const read = refs.readWorkbook(XLSX, wb);

  it('finds every reference sheet', () => {
    expect(read.sheets).toEqual(['Holidays_Suspensions', 'UnitSections', 'PSIC_Code', 'ProjectType', 'PA_Areas']);
  });

  it('reads national, local and suspension dates with their kinds', () => {
    const byDate = Object.fromEntries(read.holidays.map((h) => [h.date, h]));
    expect(byDate['2027-01-01'].kind).toBe('regular');
    expect(byDate['2027-02-25'].kind).toBe('working');
    expect(byDate['2027-08-21'].kind).toBe('special');
    expect(byDate['2027-02-04']).toMatchObject({ kind: 'local', location: 'City of San Fernando, Pampanga' });
    expect(byDate['2027-07-01']).toMatchObject({ kind: 'suspension', location: 'Pampanga', name: 'Typhoon' });
  });

  it('reads sections with their staff, and municipalities under their province', () => {
    expect(read.lists.sections.find((s) => s.code === 'WAQMS').staff).toEqual(['Ana B. Cruz', 'Carla E. Santos']);
    expect(read.lists.sections.some((s) => s.code === 'CPD')).toBe(true);
    expect(read.lists.municipalities).toEqual([
      { province: 'Aurora', name: 'Baler', zip: '3200', district: 'I', waterbody: '' },
      { province: 'Bataan', name: 'Abucay', zip: '2114', district: 'I', waterbody: 'Abucay River' },
    ]);
    expect(read.lists.projectTypes[0]).toEqual({ category: 'Academy', psic: '85', type: 'Infrastructure Projects', subtype: 'Building' });
    expect(read.lists.protectedAreas[0].area).toBe('AMRO RIVER PROTECTED LANDSCAPE');
  });

  it('takes dates as Date, Excel serial or M/D/YY text', () => {
    expect(refs.dayOf(new Date(2027, 0, 1))).toBe('2027-01-01');
    expect(refs.dayOf(new Date(2026, 11, 31, 23, 59, 50))).toBe('2027-01-01');
    expect(refs.dayOf(46388)).toBe('2027-01-01');
    expect(refs.dayOf('12/25/27')).toBe('2027-12-25');
    expect(refs.dayOf('soon')).toBe(null);
  });

  it('keeps only known day-count rules and kinds', () => {
    expect(refs.cleanDayCount({ rule: 'inclusive', local: 'nowhere', weekends: 'yes', bogus: 1 })).toEqual({ ...refs.DEFAULT_DAY_COUNT, rule: 'inclusive' });
    expect(refs.cleanHolidays([{ date: '2027-06-12', name: ' Independence Day ', kind: 'odd' }])[0]).toMatchObject({ date: '2027-06-12', name: 'Independence Day', kind: 'special' });
    expect(() => refs.cleanHolidays([{ date: 'never', name: 'x' }])).toThrow();
  });
});

describe('Total no. of days, as the workbook counts', () => {
  const holidays = [
    { date: '2027-01-01', kind: 'regular' },
    { date: '2027-02-04', kind: 'local', location: 'City of San Fernando, Pampanga' },
    { date: '2027-02-25', kind: 'working' },
  ];
  const count = (a, b, rules = DEFAULT_DAY_COUNT, place) => countWorkDays(a, b, { rules, closed: closedDays(holidays, rules, place) });

  it('counts both dates, less one, weekends and holidays skipped, never under 1', () => {
    expect(count('01/04/2027', '01/08/2027')).toBe(4); // Mon–Fri: 5 − 1
    expect(count('01/04/2027', '01/04/2027')).toBe(1); // the same day
    expect(count('12/31/2026', '01/04/2027')).toBe(1); // Thu, (Fri holiday), Mon: 2 − 1
    expect(count('01/09/2027', '01/10/2027')).toBe(1); // a weekend only
    expect(count('02/05/2027', '02/01/2027')).toBe(null); // the end before the start
  });

  it('skips a local holiday for everyone, or only in its place', () => {
    expect(count('02/01/2027', '02/05/2027')).toBe(3);
    const place = { ...DEFAULT_DAY_COUNT, local: 'place' };
    expect(count('02/01/2027', '02/05/2027', place, { city: 'Baler', province: 'Aurora' })).toBe(4);
    expect(count('02/01/2027', '02/05/2027', place, { city: 'San Fernando', province: 'Pampanga' })).toBe(3);
    expect(placeMatches('Entire Province of Pampanga and City of Angeles', { city: 'Angeles' })).toBe(true);
  });

  it('follows the settings: special working days, weekends, inclusive', () => {
    expect(count('02/22/2027', '02/26/2027')).toBe(3); // the workbook skips the special working day
    expect(count('02/22/2027', '02/26/2027', { ...DEFAULT_DAY_COUNT, working: false })).toBe(4);
    expect(count('01/04/2027', '01/10/2027', { ...DEFAULT_DAY_COUNT, weekends: false })).toBe(6);
    expect(count('01/04/2027', '01/08/2027', { ...DEFAULT_DAY_COUNT, rule: 'inclusive' })).toBe(5);
  });
});
