const schema = require('./schema');
const store = require('./store');

// ---------------------------------------------------------------------------
// The docket's counts (3 Dec 2026): the workbook's tally sheets, worked out
// from the cases instead of COUNTIF formulas (which, in the 2026 workbook,
// had lost their Bulacan and Pampanga ranges: #REF!).
//
//   TOTAL CASES AND STATUS, Summary   each status by province
//   VIOLATIONS                        each violation by law and province
//   (the cashier's column)            fines collected by province
//   (by month)                        cases docketed per month and province
//   TC SCHED                          the technical conferences in a date range
// ---------------------------------------------------------------------------

const KEYS = schema.PROVINCE_KEYS;
const zero = () => Object.fromEntries(KEYS.map((k) => [k, 0]));
const total = (row) => KEYS.reduce((a, k) => a + (row[k] || 0), 0);
const partsOf = (v) => String(v || '').split(/\s*,\s*/).map((s) => s.trim()).filter(Boolean);
const same = (a, b) => a.toLowerCase().replace(/\s+/g, ' ') === b.toLowerCase().replace(/\s+/g, ' ');

async function summary(year) {
  await store.ready();
  const settings = await store.readSettings();
  const docs = await store.cases().find({ year }, { projection: { province: 1, status: 1, dateDocketed: 1, payAmount: 1, payDate: 1, ...Object.fromEntries(schema.VIOLATION_FIELDS.map((f) => [f.key, 1])) } }).toArray();

  // Each status by province, the listed ones first, then any other written.
  const statusRows = new Map(settings.lists.statuses.map((s) => [s, { status: s, ...zero() }]));
  const noStatus = { status: '(no status yet)', ...zero() };
  for (const d of docs) {
    const s = String(d.status || '').trim();
    if (!s) {
      noStatus[d.province] += 1;
      continue;
    }
    const key = [...statusRows.keys()].find((k) => same(k, s)) || s;
    if (!statusRows.has(key)) statusRows.set(key, { status: key, ...zero(), other: true });
    statusRows.get(key)[d.province] += 1;
  }
  const statuses = [...statusRows.values(), noStatus].map((r) => ({ ...r, total: total(r) }));

  // Each violation by law: the listed ones, then any other written, and the law's total (cases with any).
  const violations = schema.VIOLATION_FIELDS.map((f) => {
    const listed = settings.lists[f.list] || [];
    const rows = new Map(listed.map((v) => [v, { violation: v, ...zero() }]));
    const withAny = zero();
    for (const d of docs) {
      const parts = partsOf(d[f.key]);
      if (!parts.length) continue;
      withAny[d.province] += 1;
      for (const p of parts) {
        const key = [...rows.keys()].find((k) => same(k, p)) || p;
        if (!rows.has(key)) rows.set(key, { violation: key, ...zero(), other: true });
        rows.get(key)[d.province] += 1;
      }
    }
    return { field: f.key, law: f.label, rows: [...rows.values()].map((r) => ({ ...r, total: total(r) })).sort((a, b) => (a.other === b.other ? 0 : a.other ? 1 : -1)), cases: { ...withAny, total: total(withAny) } };
  });

  // Fines collected: the amounts written in the cashier's column.
  const fines = { ...zero(), payments: zero() };
  for (const d of docs) {
    const amounts = store.amountsIn(d.payAmount);
    if (!amounts.length) continue;
    fines[d.province] += amounts.reduce((a, n) => a + n, 0);
    fines.payments[d.province] += amounts.length;
  }
  const finesRow = { ...Object.fromEntries(KEYS.map((k) => [k, Math.round(fines[k] * 100) / 100])), total: Math.round(total(fines) * 100) / 100, payments: { ...fines.payments, total: total(fines.payments) } };

  // Docketed per month.
  const months = new Map();
  for (const d of docs) {
    const m = /^(\d{4}-\d{2})/.exec(String(d.dateDocketed || ''))?.[1] || 'undated';
    if (!months.has(m)) months.set(m, { month: m, ...zero() });
    months.get(m)[d.province] += 1;
  }
  const monthly = [...months.values()].sort((a, b) => a.month.localeCompare(b.month)).map((r) => ({ ...r, total: total(r) }));

  const perProvince = zero();
  const open = zero();
  for (const d of docs) {
    perProvince[d.province] += 1;
    if (!settings.closedStatuses.some((s) => same(s, String(d.status || '')))) open[d.province] += 1;
  }
  return {
    year,
    provinces: schema.PROVINCES.map(({ key, label }) => ({ key, label })),
    cases: { ...perProvince, total: total(perProvince) },
    open: { ...open, total: total(open) },
    statuses,
    violations,
    fines: finesRow,
    monthly,
  };
}

/** The technical conferences scheduled from `from` to `to` (YYYY-MM-DD), by date and time. */
async function tcSchedule(year, { from, to, province } = {}) {
  await store.ready();
  const filter = { year, tcScheduled: { $gte: from || '0000', $lte: to || '9999' } };
  if (province && KEYS.includes(province)) filter.province = province;
  const docs = await store.cases()
    .find(filter, { projection: { province: 1, docketNo: 1, pabCaseNo: 1, company: 1, address: 1, tcScheduled: 1, tcTime: 1, tcActual: 1, tcPresiding: 1, tcCommitments: 1, status: 1, driveUrl: 1 } })
    .toArray();
  const minutes = (t) => {
    const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(t || ''));
    if (!m) return 24 * 60;
    let h = Number(m[1]) % 12;
    if ((m[3] || '').toUpperCase() === 'PM') h += 12;
    return h * 60 + Number(m[2]);
  };
  return docs
    .sort((a, b) => a.tcScheduled.localeCompare(b.tcScheduled) || minutes(a.tcTime) - minutes(b.tcTime) || String(a.docketNo).localeCompare(String(b.docketNo)))
    .map(({ _id, ...d }) => ({ id: String(_id), ...d }));
}

/**
 * The Legal Docket's dashboard (3 Dec 2026): what the unit is carrying now —
 * the cases and the open ones, what came in this week and month, the
 * conferences today and in the week ahead, the fines collected, the PAB
 * endorsements, the matches waiting, and the latest activity — by province
 * and by month. Read again whenever the docket changes (legalLive).
 */
async function dashboard(year) {
  await store.ready();
  const settings = await store.readSettings();
  const holidays = await store.holidaysFor(year, settings);
  const docs = await store.cases()
    .find({ year }, { projection: { province: 1, status: 1, dateDocketed: 1, tcScheduled: 1, tcTime: 1, tcActual: 1, tcPresiding: 1, payAmount: 1, payDate: 1, pabEndorsed: 1, pabCaseNo: 1, orderIssued: 1, company: 1, docketNo: 1, driveUrl: 1, ucdsSerial: 1, ...Object.fromEntries(schema.VIOLATION_FIELDS.map((f) => [f.key, 1])) } })
    .toArray();
  const today = store.toDay(new Date());
  const addDays = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return store.toDay(d);
  };
  const weekAgo = addDays(-6);
  const weekAhead = addDays(7);
  const monthOf = today.slice(0, 7);
  const isClosed = (d) => settings.closedStatuses.some((s) => same(s, String(d.status || '')));

  const perProvince = schema.PROVINCES.map(({ key, label }) => ({ key, label, cases: 0, open: 0, fines: 0, tc: 0 }));
  const P = Object.fromEntries(perProvince.map((p) => [p.key, p]));
  const statusCount = new Map();
  const lawCount = Object.fromEntries(schema.VIOLATION_FIELDS.map((f) => [f.key, 0]));
  const months = new Map();
  let fines = 0;
  let payments = 0;
  let stale = 0;
  let linked = 0;
  const tcToday = [];
  const tcAhead = [];
  const daysSince = store.workingDayCounter(new Date(), holidays);
  for (const d of docs) {
    const p = P[d.province];
    if (!p) continue;
    p.cases += 1;
    const closed = isClosed(d);
    if (!closed) p.open += 1;
    const st = String(d.status || '').trim() || '(no status yet)';
    statusCount.set(st, (statusCount.get(st) || 0) + 1);
    for (const f of schema.VIOLATION_FIELDS) if (partsOf(d[f.key]).length) lawCount[f.key] += 1;
    const m = /^(\d{4}-\d{2})/.exec(String(d.dateDocketed || ''))?.[1];
    if (m) months.set(m, (months.get(m) || 0) + 1);
    const amounts = store.amountsIn(d.payAmount);
    if (amounts.length) {
      const sum = amounts.reduce((a, n) => a + n, 0);
      fines += sum;
      payments += amounts.length;
      p.fines += sum;
    }
    if (d.ucdsSerial) linked += 1;
    const days = daysSince(d.dateDocketed);
    if (!closed && days != null && days > settings.staleDays && !d.status && !d.tcScheduled && !d.orderIssued) stale += 1;
    const row = { id: String(d._id), docketNo: d.docketNo, province: d.province, company: d.company || '', tcScheduled: d.tcScheduled, tcTime: d.tcTime || '', tcPresiding: d.tcPresiding || '', tcActual: d.tcActual || '', driveUrl: d.driveUrl || '' };
    if (d.tcScheduled === today) tcToday.push(row);
    else if (d.tcScheduled > today && d.tcScheduled <= weekAhead) tcAhead.push(row);
    if (d.tcScheduled >= today && d.tcScheduled <= weekAhead) p.tc += 1;
  }
  const minutes = (t) => {
    const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(t || ''));
    if (!m) return 24 * 60;
    let h = Number(m[1]) % 12;
    if ((m[3] || '').toUpperCase() === 'PM') h += 12;
    return h * 60 + Number(m[2]);
  };
  tcToday.sort((a, b) => minutes(a.tcTime) - minutes(b.tcTime));
  tcAhead.sort((a, b) => a.tcScheduled.localeCompare(b.tcScheduled) || minutes(a.tcTime) - minutes(b.tcTime));
  const matches = await require('../../../config/db').getDb().collection('legal-matches').countDocuments({ year, status: 'pending' });
  const recent = await store.log().find({ year }, { projection: { _id: 0, snapshot: 0 } }).sort({ at: -1 }).limit(15).toArray();
  return {
    year,
    at: new Date(),
    totals: {
      cases: docs.length,
      open: docs.filter((d) => !isClosed(d)).length,
      thisWeek: docs.filter((d) => String(d.dateDocketed || '') >= weekAgo && String(d.dateDocketed || '') <= today).length,
      thisMonth: docs.filter((d) => String(d.dateDocketed || '').startsWith(monthOf)).length,
      tcToday: tcToday.length,
      tcWeek: tcToday.length + tcAhead.length,
      fines: Math.round(fines * 100) / 100,
      payments,
      pabEndorsed: docs.filter((d) => d.pabEndorsed || /PAB/i.test(String(d.status || ''))).length,
      withPab: docs.filter((d) => d.pabCaseNo).length,
      stale,
      linked,
      matchesWaiting: matches,
    },
    perProvince: perProvince.map((p) => ({ ...p, fines: Math.round(p.fines * 100) / 100 })),
    statuses: [...statusCount.entries()].map(([status, count]) => ({ status, count })).sort((a, b) => b.count - a.count),
    laws: schema.VIOLATION_FIELDS.map((f) => ({ key: f.key, law: f.label, cases: lawCount[f.key] })),
    monthly: [...months.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([month, count]) => ({ month, count })),
    tcToday,
    // The whole week ahead (the dashboard pages through it), within reason.
    tcAhead: tcAhead.slice(0, 300),
    recent,
  };
}

// Each reads every case of the year, and is the same for every legal user: once
// for all of them, until the docket changes (store.changed) or the day does.
const today = () => store.toDay(new Date());
const tcKey = ({ from, to, province } = {}) => !from && !to && !province;

module.exports = {
  summary: (year) => store.cached(`${store.CACHE}summary:${year}`, () => summary(year)),
  dashboard: (year) => store.cached(`${store.CACHE}dashboard:${year}:${today()}`, () => dashboard(year)),
  // The whole year's calendar; a date range or a province is a small read of its own.
  tcSchedule: (year, query) => (tcKey(query) ? store.cached(`${store.CACHE}tc:${year}`, () => tcSchedule(year)) : tcSchedule(year, query)),
};
