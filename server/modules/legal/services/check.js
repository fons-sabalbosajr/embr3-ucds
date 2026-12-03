const { ObjectId } = require('../../../config/db');
const { badRequest, notFoundError } = require('../../../shared/middleware/errorHandler');
const schema = require('./schema');
const store = require('./store');
const caseService = require('./caseService');

// ---------------------------------------------------------------------------
// VERA's check of a year's Legal Docket (3 Dec 2026), as she checks the
// Universe Central DB's register: what she can put right herself, proposed
// for a person to apply (each undoable), and what needs a person, listed
// with the case and the section to open.
//
// Fixes she is certain of:
//   coordinates written with their N/E ("121.4072E"), or the wrong way round;
//   a municipality, status, report type or violation spelled otherwise than
//   the list has it (capitals, spaces, accents only).
// For a person:
//   missing essentials; DENR-PAB and IIS numbers not in their form; days
//   that cannot be read, or come in an order that cannot be (docketed before
//   reported, a conference before the docket); conferences past with no
//   actual date; a status with no date behind it (ORDER ISSUED, no order);
//   amounts paid without an OR number, or the other way; the same firm and
//   IIS report docketed twice; open cases with no action past the docket's
//   limit; coordinates outside Region III; cases with no Drive folder.
// ---------------------------------------------------------------------------

const MAX_SAMPLES = 300;
const REGION = { lat: [14.3, 16.7], lng: [119.5, 122.4] };
const within = (v, [lo, hi]) => v != null && v >= lo && v <= hi;
const fold = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const today = () => store.toDay(new Date());
const label = (key) => schema.FIELD[key]?.label || key;

/**
 * A coordinate as written, cleaned: the hemisphere letter or degree sign after
 * the number ("121.4072E"), a label before it ("Longitude: 15.14"), a colon
 * typed for the point ("121:5004E"). { raw, value, changed }, or null when it
 * is not one number.
 */
function coordOf(rawValue) {
  const raw = String(rawValue || '').trim();
  const v = raw.replace(/^(longitude|latitude|long|lat)\s*[:=]?\s*/i, '').replace(/^(-?\d+)\s*:\s*(\d+)/, '$1.$2').replace(/\s*[°]?\s*[NEne]\.?$/, '').trim();
  if (!/^-?\d+(\.\d+)?$/.test(v)) return null;
  const value = String(Number(v));
  return { raw, value, changed: value !== raw };
}

function proposalsFor(d, settings) {
  const out = [];
  const add = (rule, reason, field, to) => out.push({ rule, reason, field, caseId: String(d._id), docketNo: d.docketNo, province: d.province, company: d.company, from: d[field] ?? '', to });

  // Coordinates, cleaned once (coordOf); if the pair is the wrong way round,
  // both are put right in the same fix — never two fixes on one field.
  const cleaned = { longitude: coordOf(d.longitude), latitude: coordOf(d.latitude) };
  const lng = cleaned.longitude ? Number(cleaned.longitude.value) : null;
  const lat = cleaned.latitude ? Number(cleaned.latitude.value) : null;
  if (lng != null && lat != null && within(lng, REGION.lat) && within(lat, REGION.lng)) {
    add('coord-swap', 'Longitude and latitude entered the wrong way round', 'longitude', cleaned.latitude.value);
    add('coord-swap', 'Longitude and latitude entered the wrong way round', 'latitude', cleaned.longitude.value);
  } else {
    for (const f of ['longitude', 'latitude']) if (cleaned[f]?.changed) add('coord-suffix', 'Coordinate written with its N/E, a label or a colon', f, cleaned[f].value);
  }

  // The lists' own spelling, when only capitals, spaces or accents differ.
  const spell = (field, list) => {
    const v = String(d[field] || '').trim();
    if (!v || list.includes(v)) return;
    const hit = list.find((x) => fold(x) === fold(v));
    if (hit) add('spelling', `${label(field)} spelled otherwise than the list`, field, hit);
  };
  spell('municipality', [...new Set([...(schema.DEFAULT_MUNICIPALITIES[d.province] || []), ...(settings.municipalities?.[d.province] || [])])]);
  for (const key of ['status', 'reportType', 'modeOfService', 'tcCommitments', 'pabStatus', 'tcPresiding']) spell(key, settings.lists[schema.FIELD[key].list] || []);
  spell('caseHandler', store.choicesOf(settings, schema.FIELD.caseHandler, d.province));
  for (const f of schema.VIOLATION_FIELDS) {
    const v = String(d[f.key] || '');
    if (!v) continue;
    const list = settings.lists[f.list] || [];
    const parts = v.split(/\s*,\s*/).filter(Boolean);
    const fixed = parts.map((p) => list.find((x) => fold(x) === fold(p)) || p);
    const unique = [...new Set(fixed)];
    if (unique.join(', ') !== parts.join(', ')) add('spelling', `${f.label}: spelled otherwise than the list, or written twice`, f.key, unique.join(', '));
  }
  return out;
}

function reviewFor(d, settings, add) {
  const base = { id: String(d._id), docketNo: d.docketNo, province: d.province, company: d.company || '' };
  const flag = (group, severity, detail, section, fields = []) => add(group, { ...base, severity, detail, section, fields });

  // Essentials. (Not the case handler: the 2026 sheets leave it blank on a
  // quarter of their cases, by practice — listing them all would bury the rest.)
  const missing = ['company', 'dateDocketed', 'reportType', 'iisNo'].filter((k) => !String(d[k] || '').trim());
  if (missing.length) flag('missing', missing.includes('company') || missing.includes('dateDocketed') ? 'high' : 'medium', `No ${missing.map(label).join(', ').toLowerCase()}`, missing.includes('company') ? 'firm' : 'report', missing);
  if (!schema.VIOLATION_FIELDS.some((f) => String(d[f.key] || '').trim())) flag('missing', 'medium', 'No violation under any law', 'violation', schema.VIOLATION_FIELDS.map((f) => f.key));

  // Numbers in their form.
  if (d.pabCaseNo && !new RegExp(schema.FIELD.pabCaseNo.pattern).test(d.pabCaseNo)) flag('format', 'low', `DENR-PAB case no. "${d.pabCaseNo}" is not in the form 03-00042-26-W`, 'case', ['pabCaseNo']);
  if (d.iisNo && !new RegExp(schema.FIELD.iisNo.pattern).test(d.iisNo)) flag('format', 'low', `IIS no. "${d.iisNo}" is not in the form R3-2026-012345 (or CO-…)`, 'case', ['iisNo']);
  const code = schema.provinceOf(d.province)?.code;
  // A complaint's docket carries its letter after the number (EMBR3-2026-BU-427-C).
  if (d.docketNo && code && !new RegExp(`-${code}-\\d+(-[A-Z]+)?$`, 'i').test(d.docketNo)) flag('format', 'medium', `Docket ${d.docketNo} is not a ${schema.provinceOf(d.province).label} number (${code})`, 'case', ['docketNo']);
  if (d.docketNo && !new RegExp(`-${d.year}-`).test(d.docketNo)) flag('format', 'low', `Docket ${d.docketNo} is not numbered for ${d.year}`, 'case', ['docketNo']);

  // Days that cannot be read, and days out of order.
  const unread = schema.FIELDS.filter((f) => f.type === 'date' && d[f.key] && !isDay(d[f.key])).map((f) => f.key);
  if (unread.length) flag('dates', 'medium', `Not a date: ${unread.map((k) => `${label(k)} "${d[k]}"`).join('; ')}`, schema.FIELD[unread[0]].section, unread);
  const order = [
    ['dateReported', 'dateDocketed', 'docketed before it was reported'],
    ['dateDocketed', 'tcScheduled', 'conference scheduled before the case was docketed'],
    ['dateDocketed', 'orderIssued', 'order issued before the case was docketed'],
    ['orderIssued', 'mrReceived', 'motion for reconsideration received before the order'],
    ['orderIssued', 'resolutionIssued', 'resolution issued before the order'],
    ['tcScheduled', 'tcActual', 'conference held before it was scheduled'],
  ];
  for (const [a, b, why] of order) if (isDay(d[a]) && isDay(d[b]) && d[b] < d[a]) flag('dates', 'medium', `${label(b)} ${d[b]} is before ${label(a).toLowerCase()} ${d[a]}: ${why}`, schema.FIELD[b].section, [a, b]);

  const status = fold(d.status);
  const closed = settings.closedStatuses.some((s) => fold(s) === status);

  // The technical conference.
  // Only a case still marked FOR TECHNICAL CONFERENCE: the sheets leave the
  // status and the actual date blank on most cases, conference held or not.
  if (isDay(d.tcScheduled) && d.tcScheduled < today() && !d.tcActual && status === fold('FOR TECHNICAL CONFERENCE')) flag('tc', 'medium', `Conference of ${d.tcScheduled}${d.tcTime ? ` ${d.tcTime}` : ''} is past, with no actual date or later status`, 'tc', ['tcActual', 'status']);

  // A status with nothing behind it.
  const needs = [
    [/^(tc-)?order issued$|order released/, 'orderIssued'],
    [/^resolution issued$|order and resolution final/, 'resolutionIssued'],
    [/^endorsed to pab$/, 'pabEndorsed'],
  ];
  for (const [rx, key] of needs) if (rx.test(status) && !d[key]) flag('status', 'medium', `Status is ${d.status} but there is no ${label(key).toLowerCase()}`, schema.FIELD[key].section, ['status', key]);

  // Payments.
  const amounts = store.amountsIn(d.payAmount);
  const ors = String(d.payOr || '').split(/[\s,;/]+/).filter((x) => /\d{4,}/.test(x));
  if (amounts.length && !ors.length) flag('payment', 'medium', `${amounts.length} payment(s) of ₱${amounts.reduce((a, n) => a + n, 0).toLocaleString('en-PH', { minimumFractionDigits: 2 })} with no OR number`, 'payment', ['payOr']);
  else if (ors.length && !amounts.length) flag('payment', 'medium', `OR number(s) ${ors.join(', ')} with no amount`, 'payment', ['payAmount']);
  else if (amounts.length && ors.length && amounts.length !== ors.length) flag('payment', 'low', `${amounts.length} amount(s) but ${ors.length} OR number(s)`, 'payment', ['payAmount', 'payOr']);
  if (amounts.length && !d.payDate) flag('payment', 'low', 'Paid, with no date of payment', 'payment', ['payDate']);

  // Stale: open, docketed long ago, nothing since.
  const days = store.workingDaysSince(d.dateDocketed, new Date(), settings.holidays);
  if (!closed && days != null && days > settings.staleDays && !d.status && !d.tcScheduled && !d.orderIssued) flag('stale', 'high', `${days} working days since docketing with no status, conference or order`, 'case', ['status']);

  // The place, and the folder.
  // Read as VERA's fix would leave them, so a coordinate she puts right is not also listed here.
  const lng = coordOf(d.longitude) ? Number(coordOf(d.longitude).value) : null;
  const lat = coordOf(d.latitude) ? Number(coordOf(d.latitude).value) : null;
  if (lng != null && lat != null && !(within(lat, REGION.lat) && within(lng, REGION.lng)) && !(within(lng, REGION.lat) && within(lat, REGION.lng))) flag('place', 'low', `Coordinates ${d.longitude}, ${d.latitude} are outside Region III`, 'firm', ['longitude', 'latitude']);
  if (!d.driveUrl) flag('drive', 'low', 'No Google Drive folder linked to the docket number', 'case', ['driveUrl']);
}

const GROUPS = [
  { key: 'missing', label: 'Cases missing essentials', hint: 'The company, the date docketed, the report type, the IIS number, a violation.' },
  { key: 'duplicate', label: 'The same firm and IIS report docketed more than once', hint: 'Two dockets for one report: keep one, and mark the other REMOVED FROM DOCKET.' },
  { key: 'stale', label: 'Open cases with no action past the limit', hint: 'Docketed long ago with no status, conference or order (the limit is in Settings).' },
  { key: 'tc', label: 'Technical conferences past with no actual date', hint: 'Enter the actual date and the outcome, or move the case to its next status.' },
  { key: 'status', label: 'Statuses with no date behind them', hint: 'An order, resolution or endorsement named in the status but not dated.' },
  { key: 'dates', label: 'Dates that cannot be read, or are out of order', hint: 'A day typed as text, or one that comes before the step it follows.' },
  { key: 'payment', label: 'Payments and OR numbers that do not match', hint: 'Each amount paid has its OR number from the cashier.' },
  { key: 'format', label: 'Numbers not in their form', hint: 'DENR-PAB case no. 03-00042-26-W; IIS no. R3-2026-012345; the docket number of the province and year.' },
  { key: 'place', label: 'Coordinates outside Region III', hint: 'Check them against the address; a digit is often missing.' },
  { key: 'drive', label: 'No Google Drive folder', hint: 'Link the case folder, so the docket number opens it.' },
];

/** A fresh check of the year's docket; the result is kept as the year's latest. */
async function run(user, year) {
  await store.ready();
  const plain = await store.readSettings();
  const settings = { ...plain, holidays: await store.holidaysFor(year, plain) };
  const docs = await store.cases().find({ year }).toArray();
  const { proposals, review } = analyze(docs, settings);
  const doc = {
    year,
    at: new Date(),
    by: user?.username || 'unknown',
    totals: { cases: docs.length, proposals: proposals.length, review: review.reduce((a, g) => a + g.count, 0) },
    proposals: proposals.map((p, i) => ({ id: i + 1, ...p, applied: false, appliedAt: null, appliedBy: null })),
    review,
  };
  await checks().replaceOne({ year }, doc, { upsert: true });
  return doc;
}

/** What VERA finds in a docket's cases, without reading or writing anything: { proposals, review }. */
function analyze(docs, settings) {
  const proposals = [];
  const buckets = new Map(GROUPS.map((g) => [g.key, { ...g, count: 0, samples: [] }]));
  const rank = { high: 0, medium: 1, low: 2 };
  const add = (group, sample) => {
    const b = buckets.get(group);
    b.count += 1;
    b.samples.push(sample);
  };
  const reports = new Map();
  for (const d of docs) {
    proposals.push(...proposalsFor(d, settings));
    reviewFor(d, settings, add);
    if (d.iisNo && d.company) {
      const key = `${fold(d.company)}|${String(d.iisNo).trim().toUpperCase()}`;
      if (!reports.has(key)) reports.set(key, []);
      reports.get(key).push(d);
    }
  }
  for (const list of reports.values()) {
    if (list.length < 2) continue;
    for (const d of list) add('duplicate', { id: String(d._id), docketNo: d.docketNo, province: d.province, company: d.company, severity: 'medium', detail: `IIS ${d.iisNo} is also on ${list.filter((x) => x !== d).map((x) => x.docketNo).join(', ')}`, section: 'case', fields: ['status'] });
  }
  const review = [...buckets.values()].map((b) => ({ ...b, samples: b.samples.sort((x, y) => rank[x.severity] - rank[y.severity]).slice(0, MAX_SAMPLES) }));
  return { proposals, review };
}

const checks = () => require('../../../config/db').getDb().collection(store.CHECKS);

async function latest(year) {
  await store.ready();
  const doc = await checks().findOne({ year }, { projection: { _id: 0 } });
  return doc || null;
}

/**
 * Apply proposals (`ids`, or `all` not yet applied). A case changed since the
 * check (its value is no longer what she saw) is left alone.
 */
async function apply(user, year, { ids, all } = {}) {
  const doc = await latest(year);
  if (!doc) throw notFoundError('Run the check first.', 'NO_CHECK');
  const wanted = new Set((ids || []).map(Number));
  const chosen = doc.proposals.filter((p) => !p.applied && (all || wanted.has(p.id)));
  if (!chosen.length) throw badRequest('Choose the fixes to apply.', 'NOTHING_CHOSEN');
  let applied = 0;
  let skipped = 0;
  const byCase = new Map();
  for (const p of chosen) {
    if (!byCase.has(p.caseId)) byCase.set(p.caseId, []);
    byCase.get(p.caseId).push(p);
  }
  for (const [caseId, list] of byCase) {
    const now = await store.cases().findOne({ _id: new ObjectId(caseId), year });
    if (!now) {
      skipped += list.length;
      continue;
    }
    const values = {};
    for (const p of list) {
      if (String(now[p.field] ?? '') === String(p.from ?? '')) values[p.field] = p.to;
      else p.stale = true;
    }
    if (Object.keys(values).length) await caseService.update(user, year, caseId, values, { action: 'vera-fix' });
    for (const p of list) {
      if (p.stale) {
        skipped += 1;
        continue;
      }
      p.applied = true;
      p.appliedAt = new Date();
      p.appliedBy = user?.username || 'unknown';
      applied += 1;
    }
  }
  const byId = new Map(chosen.map((p) => [p.id, p]));
  const proposals = doc.proposals.map((p) => byId.get(p.id) || p);
  await checks().updateOne({ year }, { $set: { proposals } });
  return { applied, skipped, report: { ...doc, proposals } };
}

/** Put applied proposals back (`ids`), where the case still holds what was applied. */
async function undo(user, year, { ids } = {}) {
  const doc = await latest(year);
  if (!doc) throw notFoundError('Run the check first.', 'NO_CHECK');
  const wanted = new Set((ids || []).map(Number));
  let restored = 0;
  for (const p of doc.proposals) {
    if (!p.applied || !wanted.has(p.id)) continue;
    const now = await store.cases().findOne({ _id: new ObjectId(p.caseId), year }, { projection: { [p.field]: 1 } });
    if (!now || String(now[p.field] ?? '') !== String(p.to ?? '')) continue;
    await caseService.update(user, year, p.caseId, { [p.field]: p.from }, { action: 'vera-undo' });
    Object.assign(p, { applied: false, appliedAt: null, appliedBy: null });
    restored += 1;
  }
  await checks().updateOne({ year }, { $set: { proposals: doc.proposals } });
  return { restored, report: doc };
}

module.exports = { GROUPS, run, latest, apply, undo, analyze, proposalsFor };
