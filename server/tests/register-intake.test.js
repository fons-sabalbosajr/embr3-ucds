import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

// Register intake (services/vera/registerIntake.js), the ERMS duplicate
// rules (modules/erms/controllers/recordController.js) and the audit trail's
// wording (services/auditLog.js). Pure functions only; no database.
const require = createRequire(import.meta.url);
const intake = require('../services/vera/registerIntake');
const { permitAgreement, titlesAgree } = require('../modules/erms/controllers/recordController');
const { describe: describeEntry } = require('../services/auditLog');

const record = (over = {}) => ({
  serialNo: 'FSN-0019000',
  isAttachment: false,
  parentSerialNo: null,
  proponentName: 'Juan Dela Cruz Corp.',
  projectTitle: 'Gasoline Station',
  permit: { type: 'ecc-original', label: 'ECC (Original)', number: 'ECC-OL-R03-2026-0489', refs: [], dateApproved: new Date('2026-10-14T00:00:00'), processSource: 'Online Process' },
  project: { type: 'Refilling/Gasoline Station' },
  location: { province: 'nuevaEcija', provinceLabel: 'Nueva Ecija', city: 'Cabanatuan City', barangay: 'Bitas', street: 'Maharlika Hwy' },
  ucdsRef: null,
  createdAt: new Date('2026-10-14T00:00:00'),
  ...over,
});

describe('Register intake: what Planning hears about', () => {
  it('raises a new ECC that is not yet in the register', () => {
    expect(intake.qualifies(record())).toBe(true);
  });

  it('raises every amended ECC, linked or not: the establishment needs its new number', () => {
    expect(intake.qualifies(record({ permit: { ...record().permit, type: 'ecc-amended' }, ucdsRef: { sortKey: 'NE-00717' } }))).toBe(true);
  });

  it('skips a new ECC that already found its establishment', () => {
    expect(intake.qualifies(record({ ucdsRef: { sortKey: 'NE-00717', unmatched: false } }))).toBe(false);
  });

  it('skips attachments and other permit types', () => {
    expect(intake.qualifies(record({ isAttachment: true, parentSerialNo: 'FSN-0018000' }))).toBe(false);
    expect(intake.qualifies(record({ permit: { ...record().permit, type: 'cnc' } }))).toBe(false);
  });

  it('builds the register row VERA would add from the record', () => {
    const row = intake.rowFrom(intake.entryOf(record(), 'plerit'));
    expect(row).toMatchObject({
      name: 'Juan Dela Cruz Corp.',
      title: 'Gasoline Station',
      ecc_cnc: 'ECC-OL-R03-2026-0489',
      date_approved: '10/14/2026',
      province: 'Nueva_Ecija',
      city: 'Cabanatuan City',
      brgy: 'Bitas',
      industry_type: 'Refilling/Gasoline Station',
    });
    expect(row.address).toBe('Maharlika Hwy, Bitas, Cabanatuan City, Nueva Ecija');
  });

  it('adds an amendment number to the establishment once, however it was spelled', () => {
    const entry = intake.entryOf(record({ permit: { ...record().permit, type: 'ecc-amended', number: 'ECC-OL-R03-2018-0280', dateAmended: new Date('2026-12-01T00:00:00') } }));
    const fresh = intake.amendmentOf(entry, { ecc_cnc: 'ECC-OL-R03-2016-0052', title: 'Station' });
    expect(fresh.ecc_cnc).toBe('ECC-OL-R03-2016-0052, ECC-OL-R03-2018-0280');
    expect(fresh.date_amended).toBe('12/01/2026');
    const already = intake.amendmentOf(entry, { ecc_cnc: 'ECC OL R03 2018 280', title: 'Station' });
    expect(already.ecc_cnc).toBe('ECC OL R03 2018 280');
  });
});

describe('ERMS duplicates: the same Ref No in any spelling', () => {
  it.each([
    ['R03-1103-0138', 'RO3-1103-0138'],
    ['ECC-OL-R03-2017-0370', 'ECC‐OL‐R03‐2017‐0370'],
    ['ECC-OL-R03-2017-0370', 'ECC OL R03 2017 370'],
    ['03NE070124-025-116A', '03NE070124-025-116A12 MARCH 2007'],
  ])('%s is %s', (a, b) => {
    expect(permitAgreement(a, b)).toBe('same');
  });

  it('calls a number with only the same digits similar, not the same', () => {
    expect(permitAgreement('ECC-OL-R03-2017-0370', 'R03-2017-0370')).toBe('similar');
  });

  it('tells different numbers apart', () => {
    expect(permitAgreement('ECC-OL-R03-2017-0370', 'ECC-OL-R03-2017-0371')).toBeNull();
  });

  it('finds the same project under another title wording', () => {
    expect(titlesAgree('Proposed Gasoline Station Project', 'Gasoline Station')).toBe(true);
    expect(titlesAgree('Gasoline Station', 'Poultry Farm')).toBe(false);
  });
});

describe('Audit trail in words', () => {
  it('names the fields an edit changed instead of showing the JSON', () => {
    expect(describeEntry({ actionLabel: 'Updated/Modify fields: {"title":{"from":"a","to":"b"},"city":{"from":1,"to":2}}' })).toBe('Changed title, city');
  });

  it('says what a request did, not its mechanics', () => {
    expect(describeEntry({ method: 'PUT', actionLabel: 'Performed action on path: /api/users/666bea4eca54d71781137aea' })).toBe('Edited /users/…');
    expect(describeEntry({ actionLabel: 'Added data: {"sort_key":"BU-05615"}' })).toBe('Added BU-05615');
  });
});
