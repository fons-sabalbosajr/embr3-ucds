import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcrypt';
import { createRequire } from 'node:module';

import app from '../app.js';
import db from '../config/db.js';

// By require, as the app has them (see performance-budget.test.js).
const require = createRequire(import.meta.url);
const shortCache = require('../shared/services/shortCache.js');
const caseService = require('../modules/legal/services/caseService.js');
const store = require('../modules/legal/services/store.js');

const { connectToMongo, collections, getDb } = db;

// ---------------------------------------------------------------------------
// Who is told what of a firm's Notice of Violation (15 Dec 2026), through the
// API: the Legal Services Unit's case reaches only an account that holds the
// Legal Docket. Checked on what is sent, not on what the screen shows.
// ---------------------------------------------------------------------------

const PASSWORD = 'NovAccessTest!x9';
const PLANNER = '__test_nov_planner';
const LEGAL = '__test_nov_legal';
const DEVELOPER = '__test_nov_dev';
const FIRM = '__TEST-NOV-BA-1';
const ELSEWHERE = '__TEST-NOV-AU-1';
const DOCKET = 'EMBR3-2026-BA-99901';
const SECRET = { status: 'For PAB endorsement', pabCaseNo: '03-99901-26-W', vPd1586: 'Operating without an ECC', payAmount: '50,000.00', driveUrl: 'https://drive.google.com/drive/folders/secret', tcScheduled: '2026-12-20', orderIssued: '2026-12-01' };

async function signIn(username) {
  const agent = request.agent(app);
  expect((await agent.post('/login').send({ username, password: PASSWORD })).status).toBe(200);
  expect((await agent.post('/api/years/select').send({ year: 2025 })).status).toBe(200);
  return agent;
}

const clean = async () => {
  await collections.users.deleteMany({ username: { $in: [PLANNER, LEGAL, DEVELOPER] } });
  await collections.loginStatus.deleteMany({ username: { $in: [PLANNER, LEGAL, DEVELOPER] } });
  await collections.ucds.deleteMany({ sort_key: { $in: [FIRM, ELSEWHERE] } });
  await getDb().collection('legal-cases').deleteMany({ createdBy: '__test_nov' });
  await getDb().collection('legal-case-log').deleteMany({ by: LEGAL });
  store.changed();
  shortCache.invalidate('ucds:register-');
};

let caseId;
beforeAll(async () => {
  await connectToMongo();
  await clean();
  const password = await bcrypt.hash(PASSWORD, 4);
  const account = (username, more) => ({ username, name: username, email: `${username}@test.local`, division: 'TEST', status: 'offline', assignedYears: [2025], password, ...more });
  await collections.users.insertMany([
    account(PLANNER, { permission: 'planning', domains: ['ucds'], bataan: 'readWrite' }),
    account(LEGAL, { permission: 'planning', domains: ['ucds'], bataan: 'readWrite', legalAccess: 'view' }),
    account(DEVELOPER, { permission: 'developer' }),
  ]);
  await collections.ucds.insertMany([
    { sort_key: FIRM, title: 'Nov Test Plant', city: 'Balanga', province: 'Bataan' },
    { sort_key: ELSEWHERE, title: 'Nov Test Aurora', city: 'Baler', province: 'Aurora' },
  ]);
  const base = { year: 2026, createdBy: '__test_nov', novIssued: '2026-11-03', dateDocketed: '2026-11-05', ...SECRET };
  const { insertedIds } = await getDb().collection('legal-cases').insertMany([
    { ...base, province: 'bataan', docketNo: DOCKET, company: 'Nov Test Plant', municipality: 'Balanga' },
    { ...base, province: 'aurora', docketNo: 'EMBR3-2026-AU-99901', company: 'Nov Test Aurora', municipality: 'Baler' },
  ]);
  caseId = String(insertedIds[0]);
  store.changed();
}, 60000);

afterAll(clean, 60000);

const BRIEF = ['dateDocketed', 'docketNo', 'linked', 'novIssued', 'year'];
const secrets = Object.values(SECRET);

describe('a firm with an NOV', () => {
  it('is named to Planning with its docket number and dates only, on the list and on its record', async () => {
    const agent = await signIn(PLANNER);
    const list = await agent.get('/api/ucds/legal-nov?province=Bataan');
    const record = await agent.get(`/api/ucds/legal-cases?serial=${FIRM}`);
    for (const [res, cases] of [[list, list.body.establishments?.[FIRM]], [record, record.body.cases]]) {
      expect(res.status).toBe(200);
      expect(res.body.canOpen).toBe(false);
      expect(cases.map((c) => Object.keys(c).sort())).toEqual([BRIEF]);
      expect(cases[0]).toMatchObject({ docketNo: DOCKET, novIssued: '2026-11-03', linked: false });
      for (const s of secrets) expect(JSON.stringify(res.body)).not.toContain(s);
    }
  });

  it('is shown whole to an account that holds the Legal Docket, and to the Developer', async () => {
    for (const who of [LEGAL, DEVELOPER]) {
      const agent = await signIn(who);
      const list = await agent.get('/api/ucds/legal-nov?province=Bataan');
      expect(list.body.canOpen).toBe(true);
      expect(list.body.establishments[FIRM][0]).toMatchObject({ docketNo: DOCKET, status: SECRET.status, pabCaseNo: SECRET.pabCaseNo, driveUrl: SECRET.driveUrl });
      expect((await agent.get(`/api/ucds/legal-cases?serial=${FIRM}`)).body.cases[0].status).toBe(SECRET.status);
    }
  });

  it('is not named at all outside the account’s provinces', async () => {
    const agent = await signIn(PLANNER);
    expect((await agent.get('/api/ucds/legal-nov?province=Aurora')).body.establishments).toEqual({});
    expect(Object.keys((await agent.get('/api/ucds/legal-nov?province=all')).body.establishments)).not.toContain(ELSEWHERE);
    expect((await agent.get(`/api/ucds/legal-cases?serial=${ELSEWHERE}`)).body.cases).toEqual([]);
  });

  it('shows an edit of the case at once, though the answer is kept', async () => {
    const agent = await signIn(LEGAL);
    await agent.get('/api/ucds/legal-nov?province=Bataan');
    await caseService.update({ username: LEGAL }, 2026, caseId, { status: 'Resolved' });
    expect((await agent.get('/api/ucds/legal-nov?province=Bataan')).body.establishments[FIRM][0].status).toBe('Resolved');
    expect((await agent.get('/api/legal/2026/cases?province=bataan')).body.cases.find((c) => c.id === caseId).status).toBe('Resolved');
  });
});
