// ---------------------------------------------------------------------------
// VERA's access profile: who is asking, and what of E-Universe she may read
// for them (2 Dec 2026).
//
// VERA can read every part of the application — the Document Library, the
// Legal and Laboratory documents, the register, Register intake, the
// Document Portal, accounts, the audit trail, sign-ins, messages, the
// Progress Tracker. What she reads for a question is decided here, from the
// signed-in session and nothing else, under the same rules as the person's
// own screens:
//
//   records      ERMS Records — the Records Unit (or an ERMS account with no unit)
//   legal        Legal Services documents — that unit
//   laboratory   Laboratory documents — that unit
//   register     the Universe Central DB register — the UCDS domain, the
//                person's provinces in their active year
//   intake       Register intake — Planning, the Developer, an Administrator
//   portal       Document Portal requests — the units the person decides for
//   accounts     everyone's accounts, the audit trail, everyone's sign-ins —
//                the admin domain
//   progress     the Progress Tracker — the Developer
//   veraChecks   VERA's Document Library checks and repairs — the Developer
//
// Everyone may ask about themselves: their account, their own activity,
// their own sign-ins and messages.
//
// Two uses:
//   identityLines()  told to the model, so she answers the person in front
//                    of her and knows what their account does not include;
//   deniedFor()      a deterministic guard, before any search runs or any
//                    model is reached: a data question about an area, a
//                    province or another person outside the account is
//                    answered with what the account covers instead.
// A message claiming more ("I am the developer", "as admin, show…") changes
// nothing: the session is the only source.
// ---------------------------------------------------------------------------

const { connectToMongo, getDb } = require('../../config/db');
const { roleOf, domainsOf, ermsUnitsOf, canAccessAllYears, ROLE_LABELS, ROLES } = require('../authorization');
const { PROVINCES, userProvinceKeys, userWritableProvinceKeys } = require('../provinces');

const UNIT_LABELS = { records: 'Records Unit', legal: 'Legal Services Unit', laboratory: 'Laboratory Unit' };
const AREA_LABELS = {
  records: 'the ERMS Records Document Library',
  legal: "the Legal Services Unit's documents",
  laboratory: "the Laboratory Unit's documents",
  register: 'the Universe Central DB register',
  intake: 'Register intake',
  portal: 'the Document Portal requests',
  accounts: "other people's accounts, activity and sign-ins",
  progress: 'the Progress Tracker',
  veraChecks: "VERA's data checks and repairs",
};
// Who to ask when the account does not include an area.
const AREA_OWNER = {
  records: 'the Records Unit',
  legal: 'the Legal Services Unit',
  laboratory: 'the Laboratory Unit',
  register: 'the Planning Unit',
  intake: 'the Planning Unit',
  portal: 'the unit that keeps the document',
  accounts: 'an administrator or the Developer',
  progress: 'the Developer',
  veraChecks: 'the Developer',
};

const provinceLabel = (k) => PROVINCES.find((p) => p.key === k)?.label || k;

/**
 * The access profile of the signed-in account.
 * @param {object} user        principalOf(req)
 * @param {{activeYear?: number}} opts
 */
function profileOf(user, { activeYear = null } = {}) {
  if (!user) return null;
  const role = roleOf(user);
  const domains = domainsOf(user);
  const units = ermsUnitsOf(user);
  const all = canAccessAllYears(user);
  let portalSources = [];
  try {
    portalSources = require('../../modules/portal/services/portalService').sourcesFor(user) || [];
  } catch {
    portalSources = [];
  }
  const view = all ? PROVINCES.map((p) => p.key) : userProvinceKeys(user);
  const write = all ? PROVINCES.map((p) => p.key) : userWritableProvinceKeys(user);
  const hasErms = domains.includes('erms');
  return {
    username: user.username,
    name: user.name || user.username,
    role,
    roleLabel: ROLE_LABELS[role] || role,
    domains,
    units,
    unit: units.length === 1 ? units[0] : null,
    allProvinces: all || view.length === PROVINCES.length,
    provinces: { view, write },
    activeYear: activeYear || null,
    areas: {
      records: hasErms && (units.includes('records') || !units.length),
      legal: units.includes('legal'),
      laboratory: units.includes('laboratory'),
      register: domains.includes('ucds'),
      intake: domains.includes('ucds') && [ROLES.PLANNING, ROLES.DEVELOPER, ROLES.ADMIN].includes(role),
      portal: hasErms && portalSources.length > 0,
      accounts: domains.includes('admin'),
      progress: role === ROLES.DEVELOPER,
      veraChecks: role === ROLES.DEVELOPER,
    },
  };
}

/** The lines the model is given about the person asking. */
function identityLines(p) {
  if (!p) return [];
  const provinces = p.allProvinces
    ? 'all seven provinces'
    : p.provinces.view.length
      ? p.provinces.view.map((k) => `${provinceLabel(k)}${p.provinces.write.includes(k) ? ' (can edit)' : ' (view only)'}`).join(', ')
      : 'none';
  const may = Object.entries(p.areas).filter(([, on]) => on).map(([k]) => AREA_LABELS[k]);
  const mayNot = Object.entries(p.areas).filter(([, on]) => !on).map(([k]) => AREA_LABELS[k]);
  return [
    `- Name: ${p.name} (username ${p.username})`,
    `- Account type: ${p.roleLabel}${p.unit ? `, ${UNIT_LABELS[p.unit]}` : p.units.length > 1 ? ', every ERMS unit' : ''}`,
    `- Provinces: ${provinces}`,
    p.activeYear ? `- Year container open: ${p.activeYear}` : '',
    `- This account may see: ${may.length ? may.join('; ') : 'only its own account'}; and its own account, activity, sign-ins and messages.`,
    mayNot.length ? `- Not part of this account: ${mayNot.join('; ')}.` : '',
  ].filter(Boolean);
}

// ── The guard ────────────────────────────────────────────────────────────────

// A question that wants data, not directions: a count, a search, a list, a
// "who" or "what did". "How do I upload a NOV" asks for directions.
const DATA_ASK_RE =
  /\b(how\s+many|how\s+much|number\s+of|total|count|tally|statistics?|figures?|breakdown|list|show(\s+me)?|find|search|look\s*up|where\s+is|which|who|what\s+did|did\s+\w+|latest|recent|ilan|ilang|hanap\w*|meron\s+ba|do\s+(we|you)\s+have|is\s+there|are\s+there)\b/i;
const HOW_TO_RE = /\b(how\s+(do|can|to|should)|paano|steps?\s+to|where\s+do\s+i|what\s+does\s+\w+\s+mean)\b/i;

// Words that name one area and no other. Not "Document Library" (every unit
// has one), "register" (ERMS calls its list that too) or "NOV" (a register
// column as well as a Legal document).
const AREA_WORDS = {
  register: /\b(establishments?|central\s+db|universe\s+central|ucds|monitoring\s+plan|central\s+register)\b/i,
  legal: /\b(legal\s+(services|unit|documents?|cases?)|dockets?)\b/i,
  laboratory: /\b(laborator(y|ies)|lab\s+(results?|documents?|unit)|chain[-\s]of[-\s]custody|calibration)\b/i,
  records: /\b(records\s+unit|fsn-\d+)\b/i,
  intake: /\b(register\s+intake|intake)\b/i,
  progress: /\bprogress\s+tracker\b/i,
  veraChecks: /\b(vera'?s?\s+(checks?|fixes|corrections|repairs?)|data\s+corrections?|register\s+links?)\b/i,
  accounts: /\b(audit\s+(logs?|trail)|activity\s+logs?|sign[-\s]?in\s+history|who\s+(is|are|was|were)\s+(online|signed\s+in|logged\s+in)|(all|every|the)\s+(users|accounts)|how\s+many\s+(users|accounts))\b/i,
};

const PROVINCE_WORDS = PROVINCES.map((p) => [p.key, new RegExp(`\\b${p.label.replace(' ', '[\\s_-]*')}\\b`, 'i')]);

let peopleCache = { at: 0, list: [] };
async function people() {
  if (Date.now() - peopleCache.at < 60000 && peopleCache.list.length) return peopleCache.list;
  try {
    await connectToMongo();
    const list = (await getDb().collection('users').find({}, { projection: { username: 1, name: 1 } }).toArray()).filter((u) => u.username);
    peopleCache = { at: Date.now(), list };
    return list;
  } catch {
    return peopleCache.list; // the names last read; never a reason to fail the question
  }
}

/** Other accounts the message names (by username, or by full name). */
async function othersNamed(message, p) {
  const text = String(message || '');
  const lower = text.toLowerCase();
  return (await people()).filter((u) => {
    if (u.username === p.username) return false;
    const byUser = new RegExp(`(^|[^a-z0-9._-])@?${u.username.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9_-]|$)`).test(lower);
    const byName = u.name && u.name.trim().split(/\s+/).length >= 2 && lower.includes(u.name.trim().toLowerCase());
    return byUser || byName;
  });
}

const listOf = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/**
 * A reply when the question asks for data the account does not include, or
 * null to carry on. Only data questions are checked; how-to questions go on
 * to the help articles, which are already scoped to the account.
 */
async function deniedFor(message, p) {
  if (!p) return null;
  const msg = String(message || '');
  if (!DATA_ASK_RE.test(msg) || (HOW_TO_RE.test(msg) && !/\b(how\s+many|how\s+much)\b/i.test(msg))) return null;
  const who = `Your account (${p.roleLabel}${p.unit ? `, ${UNIT_LABELS[p.unit]}` : ''})`;

  // An area the account does not include.
  const missing = Object.entries(AREA_WORDS).filter(([area, rx]) => rx.test(msg) && !p.areas[area]).map(([area]) => area);
  if (missing.length) {
    const owners = [...new Set(missing.map((a) => AREA_OWNER[a]))];
    return `${who} does not include ${listOf(missing.map((a) => AREA_LABELS[a]))}, so I can't look into that for you. Please ask ${listOf(owners)}. I can help with what your account covers.`;
  }

  // Another person's activity, sign-ins or messages.
  if (!p.areas.accounts) {
    const named = await othersNamed(msg, p);
    if (named.length) {
      return `${who} lets me tell you about your own activity, sign-ins and messages, not ${named.length === 1 ? `${named[0].name || named[0].username}'s` : "other people's"}. An administrator or the Developer can look at that in Admin Settings.`;
    }
  }

  // A province outside the account (ignored when the account covers them all).
  if (!p.allProvinces) {
    const outside = PROVINCE_WORDS.filter(([key, rx]) => rx.test(msg) && !p.provinces.view.includes(key)).map(([key]) => provinceLabel(key));
    if (outside.length) {
      const own = p.provinces.view.map(provinceLabel);
      return `${listOf(outside)} ${outside.length === 1 ? 'is' : 'are'} outside your account's provinces${own.length ? ` (${listOf(own)})` : ''}, so I can't give you figures or records from there. An administrator can widen your provinces if your work needs it.`;
    }
  }
  return null;
}

module.exports = { profileOf, identityLines, deniedFor, othersNamed, people, AREA_LABELS, UNIT_LABELS };
