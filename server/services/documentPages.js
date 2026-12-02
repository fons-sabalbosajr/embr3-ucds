const { isDeveloper } = require('./authorization');

// ---------------------------------------------------------------------------
// How many pages of a scanned document an account sees in the ERMS viewer
// (2 Dec 2026). Set per account by the Developer, under Manage access >
// Document pages, and stored on the account as `documentPages`:
//
//   all       every page (the default: an account with no setting)
//   limited   the unit's own limit — ERMS Settings > PDF viewing > "Pages
//             shown in the viewer" — for the unit whose document it is
//   custom    a number of pages set on this account (`count`)
//
// The unit's limit itself is for Document Portal requesters: it no longer
// reaches an account by default, only one set to "limited". The Developer
// always sees every page.
// ---------------------------------------------------------------------------

const MODES = ['all', 'limited', 'custom'];
const MAX_COUNT = 500;

/** The account's setting, as stored, or "all" when it has none (or a bad one). */
function settingOf(account) {
  const s = account?.documentPages;
  if (!s || !MODES.includes(s.mode)) return { mode: 'all' };
  if (s.mode === 'custom') {
    const count = Number(s.count);
    return Number.isInteger(count) && count >= 1 && count <= MAX_COUNT ? { mode: 'custom', count } : { mode: 'all' };
  }
  return { mode: s.mode };
}

/**
 * The page limit for this account on a document of a unit whose limit is
 * `unitLimit` (0 = every page). 0 means every page.
 */
function pageLimitFor(account, unitLimit) {
  if (isDeveloper(account)) return 0;
  const s = settingOf(account);
  if (s.mode === 'limited') return Number(unitLimit) > 0 ? Number(unitLimit) : 0;
  if (s.mode === 'custom') return s.count;
  return 0;
}

/**
 * A setting sent by the client, checked: { mode, count? } → the value to
 * store, or { error } saying what is wrong.
 */
function clean(input) {
  const mode = String(input?.mode || '').toLowerCase();
  if (!MODES.includes(mode)) return { error: 'Choose all, limited or custom.' };
  if (mode !== 'custom') return { value: { mode } };
  const count = Number(input?.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_COUNT) return { error: `A custom number of pages is a whole number from 1 to ${MAX_COUNT}.` };
  return { value: { mode, count } };
}

module.exports = { MODES, MAX_COUNT, settingOf, pageLimitFor, clean };
