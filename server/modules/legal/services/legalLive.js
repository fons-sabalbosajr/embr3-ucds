// ---------------------------------------------------------------------------
// The Legal Docket changed: tell every open screen at once (3 Dec 2026).
//
// A case opened, changed, removed, imported or fixed by VERA, a match
// decided, the settings saved: the dashboard, the tables, the TC calendar
// and the counts read again, so every legal user sees it as it happens. The
// event carries what changed, never data: { year, what, at }. Attached to the
// socket server at start (server.js).
// ---------------------------------------------------------------------------

const EVENT = 'legal:changed';
let io = null;

function attach(socketServer) {
  io = socketServer || null;
}

function changed(year, what = 'cases') {
  if (io) io.emit(EVENT, { year: year ?? null, what, at: new Date().toISOString() });
}

module.exports = { attach, changed, EVENT };
