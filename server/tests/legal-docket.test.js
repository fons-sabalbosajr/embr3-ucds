import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const XLSX = require('xlsx');
const auth = require('../services/authorization');
const schema = require('../modules/legal/services/schema');
const store = require('../modules/legal/services/store');
const imp = require('../modules/legal/services/importService');
const check = require('../modules/legal/services/check');

// ---------------------------------------------------------------------------
// The Legal Docket (3 Dec 2026): who holds it, how its values are kept, how
// the docketing workbook is read and written, and VERA's check. No database.
// ---------------------------------------------------------------------------

describe('Legal Docket access', () => {
  it('follows the account: the Developer manages, a Legal unit ERMS User encodes, others hold none', () => {
    expect(auth.legalAccessOf({ permission: 'developer' })).toBe('manage');
    expect(auth.legalAccessOf({ permission: 'records', ermsUnit: 'legal' })).toBe('edit');
    expect(auth.legalAccessOf({ permission: 'records', ermsUnit: 'records' })).toBe('none');
    expect(auth.legalAccessOf({ permission: 'planning', legalAccess: 'view' })).toBe('view');
    expect(auth.legalAccessOf({ permission: 'records', ermsUnit: 'legal', legalAccess: 'none' })).toBe('none');
  });

  it('adds the legal domain only with access, from the account or its session', () => {
    expect(auth.domainsOf({ permission: 'planning' })).toEqual(['ucds']);
    expect(auth.domainsOf({ permission: 'planning', legalAccess: 'edit' })).toEqual(['ucds', 'legal']);
    // A session holds the resolved list; a stale "legal" in it is recomputed from the access.
    expect(auth.domainsOf({ permission: 'planning', domains: ['ucds', 'legal'], legalAccess: 'none' })).toEqual(['ucds']);
    expect(auth.hasLegalAccess({ permission: 'records', ermsUnit: 'legal' }, 'manage')).toBe(false);
  });
});

describe('Legal Docket values', () => {
  it('keeps days as YYYY-MM-DD and times as the workbook lists them', () => {
    expect(store.toDay(46028)).toBe('2026-01-06');
    expect(store.toDay('1/6/2026')).toBe('2026-01-06');
    expect(store.toDay('June 29, 2022')).toBe('2022-06-29');
    expect(store.toTime(11 / 24)).toBe('11:00 AM');
    expect(store.toTime(14.5 / 24)).toBe('2:30 PM');
    expect(store.normalize(schema.FIELD.vRa9275, ['No DP', ' No PCO '])).toBe('No DP, No PCO');
  });

  it('counts working days as NETWORKDAYS does, without the holidays', () => {
    const today = new Date(2026, 11, 7); // a Monday
    expect(store.workingDaysSince('2026-12-04', today)).toBe(1); // Friday → Monday: Monday only
    expect(store.workingDaysSince('2026-11-30', today, ['2026-12-01'])).toBe(4);
  });

  it('reads every amount in a cashier cell', () => {
    expect(store.amountsIn('₱10,000.00 ₱25,937.42')).toEqual([10000, 25937.42]);
    expect(store.amountsIn('28531.17')).toEqual([28531.17]);
  });
});

/** A province sheet as the workbook lays it out: bands, headings, then cases. */
function sheetWith(rows) {
  const aoa = [[], []];
  aoa[1][2] = 'DOCKET NUMBER';
  rows.forEach((r) => aoa.push(r));
  return XLSX.utils.aoa_to_sheet(aoa);
}

describe('the docketing workbook', () => {
  it('reads cases by the template columns, with the Drive link, and skips numbers with nothing on their row', () => {
    const row = [];
    row[2] = 'EMBR3-2026-AU-01';
    row[5] = 'CHOWKING BALER';
    row[13] = 46028; // N: date reported
    row[29] = 10 / 24; // AD: TC time
    const empty = [];
    empty[2] = 'EMBR3-2026-AU-02';
    const complaint = [];
    complaint[2] = 'EMBR3-2026-AU-03-C';
    complaint[5] = 'A FIRM';
    const ws = sheetWith([row, empty, complaint]);
    ws.C3.l = { Target: 'https://drive.google.com/drive/folders/abc' };
    const { rows } = imp.readProvince(ws, 'aurora');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ docketNo: 'EMBR3-2026-AU-01', seq: 1, company: 'CHOWKING BALER', dateReported: '2026-01-06', tcTime: '10:00 AM', driveUrl: 'https://drive.google.com/drive/folders/abc' });
    expect(rows[1].seq).toBe(3);
  });

  it('writes the template layout back, which reads the same', () => {
    const cases = [{ province: 'bataan', docketNo: 'EMBR3-2026-BA-07', company: 'ALPHA', dateDocketed: '2026-03-02', vRa9275: 'No DP, No PCO', driveUrl: 'https://drive.google.com/drive/folders/x', daysProcessed: 5 }];
    const wb = XLSX.read(imp.workbookOf(cases, { province: 'bataan' }), { type: 'buffer', cellDates: false });
    const { rows } = imp.readProvince(wb.Sheets.BATAAN, 'bataan');
    expect(rows[0]).toMatchObject({ docketNo: 'EMBR3-2026-BA-07', company: 'ALPHA', dateDocketed: '2026-03-02', vRa9275: 'No DP, No PCO', driveUrl: 'https://drive.google.com/drive/folders/x' });
  });
});

describe("VERA's check of the docket", () => {
  const settings = { ...schema.DEFAULT_SETTINGS, holidays: [] };
  const base = { year: 2026, province: 'aurora', docketNo: 'EMBR3-2026-AU-01', company: 'A', dateDocketed: '2026-01-06', reportType: 'ICIR', iisNo: 'R3-2026-000001', vRa9275: 'No DP', driveUrl: 'https://drive.google.com/x' };

  it('cleans coordinates once, swapping a pair entered the wrong way round in one fix', () => {
    const { proposals } = check.analyze([{ _id: '1', ...base, longitude: '121:5004E', latitude: '15.6831N' }], settings);
    expect(proposals.map((p) => [p.field, p.to])).toEqual([['longitude', '121.5004'], ['latitude', '15.6831']]);
    const swapped = check.analyze([{ _id: '2', ...base, longitude: '15.7576', latitude: '121.5517E' }], settings).proposals;
    expect(swapped.map((p) => [p.rule, p.field, p.to])).toEqual([['coord-swap', 'longitude', '121.5517'], ['coord-swap', 'latitude', '15.7576']]);
  });

  it('puts the lists\' spelling right, and lists what needs a person', () => {
    const { proposals, review } = check.analyze([{ _id: '3', ...base, municipality: 'baler', status: 'order issued', pabCaseNo: '3-42-26' }], settings);
    expect(proposals.find((p) => p.field === 'municipality').to).toBe('Baler');
    expect(proposals.find((p) => p.field === 'status').to).toBe('ORDER ISSUED');
    const by = Object.fromEntries(review.map((g) => [g.key, g.count]));
    expect(by.format).toBe(1);
    expect(by.status).toBe(1); // ORDER ISSUED with no order date
    expect(by.missing).toBe(0);
  });

  it('accepts the docket\'s complaint suffix and the PAB\'s longer numbers', () => {
    const { review } = check.analyze([{ _id: '4', ...base, docketNo: 'EMBR3-2026-AU-79-C', pabCaseNo: '03-012765-26-W', iisNo: 'CO-2026-011433' }], settings);
    expect(review.find((g) => g.key === 'format').count).toBe(0);
  });
});

describe('the docket matched with the Universe Central DB (3 Dec 2026)', () => {
  const match = require('../modules/legal/services/matchService');
  const idxOf = (firms, iis = {}) => {
    const idx = { byDocket: new Map(), byPab: new Map(), byIis: new Map(Object.entries(iis)), byName: new Map() };
    for (const r of firms) for (const k of match.namesOf(r.title, r.name)) idx.byName.set(k, [...(idx.byName.get(k) || []), r]);
    return idx;
  };

  it('reads a firm by every name it goes by, and towns written either way', () => {
    expect(match.namesOf('LARA INTEGRATED INDUSTRIES, INC. (ECO PETROL GASOLINE REFILLING STATION)')).toEqual(['lara integrated industries eco petrol gasoline refilling station', 'lara integrated industries', 'eco petrol gasoline refilling station']);
    expect(match.townKey('City of San Fernando')).toBe(match.townKey('San_Fernando'));
  });

  it('ranks the shared IIS report over the same name, and the same town over elsewhere', () => {
    const baler = { sort_key: 'AU-1', title: 'Chowking', city: 'Baler', _province: 'aurora', _town: 'baler' };
    const dingalan = { sort_key: 'AU-2', title: 'Chowking', city: 'Dingalan', _province: 'aurora', _town: 'dingalan' };
    const byIis = { sort_key: 'AU-3', title: 'Jollibee Foods', _province: 'aurora', _town: 'baler' };
    const found = match.candidatesFor({ province: 'aurora', company: 'Chowking', municipality: 'Baler', iisNo: 'R3-2025-038670' }, idxOf([baler, dingalan, byIis], { 'R3-2025-038670': [byIis] }));
    expect(found.map((c) => [c.r.sort_key, c.basis, c.score])).toEqual([['AU-3', 'iis', 90], ['AU-1', 'name', 75], ['AU-2', 'name', 55]]);
  });

  it('never proposes another province\'s firm by name', () => {
    const other = { sort_key: 'BU-1', title: 'Chowking', _province: 'bulacan', _town: 'malolos' };
    expect(match.candidatesFor({ province: 'aurora', company: 'Chowking', municipality: 'Baler' }, idxOf([other]))).toEqual([]);
  });

  it('keeps the register link out of what a person types, and the case window to four tabs', () => {
    expect(schema.EDITABLE).not.toContain('ucdsSerial');
    expect(schema.TABS.flatMap((t) => t.sections).sort()).toEqual(schema.SECTIONS.map((s) => s.key).sort());
    // Every merged column names fields that exist, each field in one merge at most.
    const merged = schema.MERGES.flatMap((m) => m.fields);
    expect(merged.every((k) => schema.FIELD[k])).toBe(true);
    expect(new Set(merged).size).toBe(merged.length);
  });
});

describe('the Monitoring Plan\'s firms with an NOV in the docket (3 Dec 2026)', () => {
  const nov = require('../modules/legal/services/legalNov');
  const cases = [
    { _id: 'c1', docketNo: 'EMBR3-2026-BU-12', company: 'Alpha Corp.', municipality: 'Marilao', iisNo: 'R3-2026-000001', ucdsSerial: 'BU-1', novIssued: '2026-02-01' },
    { _id: 'c2', docketNo: 'EMBR3-2026-BU-13', company: 'Beta Foods Inc.', municipality: 'City of Malolos', iisNo: 'R3-2026-000002' },
    { _id: 'c3', docketNo: 'EMBR3-2026-BU-14', company: 'Gamma', municipality: 'Bocaue', iisNo: 'R3-2026-000003', ucdsSerial: 'BU-9' },
  ];
  const idx = nov.indexCases(cases);

  it('finds a linked case, and detects one by IIS report or by name in the same town', () => {
    expect(nov.casesFor({ sort_key: 'BU-1', title: 'Alpha Corp', city: 'Marilao' }, idx, new Set()).map((c) => [c.docketNo, c.basis])).toEqual([['EMBR3-2026-BU-12', 'linked']]);
    expect(nov.casesFor({ sort_key: 'BU-2', title: 'Beta Foods', city: 'Malolos' }, idx, new Set()).map((c) => c.basis)).toEqual(['name']);
    expect(nov.casesFor({ sort_key: 'BU-3', title: 'Other', city: 'Bulakan', iis_no_2026: 'R3-2026-000002' }, idx, new Set()).map((c) => c.basis)).toEqual(['iis']);
  });

  it('never detects a case linked elsewhere, nor a pair a legal user rejected', () => {
    expect(nov.casesFor({ sort_key: 'BU-4', title: 'Gamma', city: 'Bocaue' }, idx, new Set())).toEqual([]);
    expect(nov.casesFor({ sort_key: 'BU-2', title: 'Beta Foods', city: 'Malolos' }, idx, new Set(['c2|BU-2']))).toEqual([]);
  });

  it('keeps the table settings to known columns and sizes', () => {
    const t = store.tableOf({ hidden: ['docketNo', 'remarks', 'nope'], widths: { company: 300, address: 5000, 'm-firm': 280 }, pageSize: 7, merges: ['m-firm', 'x'] });
    expect(t.hidden).toEqual(['remarks']);
    expect(t.widths).toEqual({ company: 300, 'm-firm': 280 });
    expect(t.pageSize).toBe(50);
    expect(t.merges).toEqual(['m-firm']);
  });
});

describe('what an account without the Legal Docket is told of an NOV (15 Dec 2026)', () => {
  const nov = require('../modules/legal/services/legalNov');

  it('is the docket number and the dates, and nothing of the case', () => {
    const [c] = nov.casesFor({ sort_key: 'BU-1' }, nov.indexCases([{ _id: 'c1', year: 2026, docketNo: 'EMBR3-2026-BU-12', company: 'Alpha', ucdsSerial: 'BU-1', novIssued: '2026-02-01', dateDocketed: '2026-02-03', status: 'For PAB', pabCaseNo: '03-00001-26-W', vPd1586: 'No ECC', payAmount: '10,000', driveUrl: 'https://drive.google.com/x', tcScheduled: '2026-03-01' }]), new Set());
    expect(c.status).toBe('For PAB');
    expect(nov.brief(c)).toEqual({ year: 2026, docketNo: 'EMBR3-2026-BU-12', novIssued: '2026-02-01', dateDocketed: '2026-02-03', linked: true });
  });
});

describe('the days processed, counted for a whole docket', () => {
  it('are the same as counted one case at a time', () => {
    const today = new Date(2026, 11, 15);
    const holidays = ['2026-12-08', '2026-11-30'];
    const many = store.workingDayCounter(today, holidays);
    for (const day of ['2026-01-05', '2026-12-07', '2026-12-14', '2026-12-15', '', 'not a day', '2026-01-05']) expect(many(day)).toBe(store.workingDaysSince(day, today, holidays));
    expect(many('2026-12-07')).toBe(5);
  });
});

describe('the Legal Docket and ERMS Legal, connected by the docket number (3 Dec 2026)', () => {
  const { docketMatch } = require('../modules/legal/services/ermsLink');
  it('matches the whole number, whatever its case or spaces, and never a longer one', () => {
    const rx = docketMatch('EMBR3-2026-AU-01');
    expect(rx.test('EMBR3-2026-AU-01')).toBe(true);
    expect(rx.test(' embr3-2026-au-01 ')).toBe(true);
    expect(rx.test('EMBR3-2026-AU-011')).toBe(false);
    expect(rx.test('XEMBR3-2026-AU-01')).toBe(false);
  });
  it('lists ERMS Legal documents only to an account that may see the Legal unit', () => {
    expect(auth.canSeeErmsUnit({ permission: 'developer' }, 'legal')).toBe(true);
    expect(auth.canSeeErmsUnit({ permission: 'records', ermsUnit: 'legal' }, 'legal')).toBe(true);
    expect(auth.canSeeErmsUnit({ permission: 'records', ermsUnit: 'laboratory' }, 'legal')).toBe(false);
    expect(auth.canSeeErmsUnit({ permission: 'planning' }, 'legal')).toBe(false);
  });
});
