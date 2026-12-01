// ---------------------------------------------------------------------------
// A year table changed: tell every open screen at once (1 Dec 2026).
//
// Rows edited, columns added or deleted, settings saved, a table imported,
// uploaded or removed — the open tables, the sidebar's year menus and Data
// Management read it again, so a setting saved on one screen shows on every
// other without a reload. The event carries what changed, never data:
//   { year, key, what: 'rows' | 'settings' | 'import' | 'removed', at }
// Attached to the socket server at start (server.js).
// ---------------------------------------------------------------------------

const EVENT = 'ucds:datasets-changed';
let io = null;

function attach(socketServer) {
  io = socketServer || null;
}

function changed(year, key, what) {
  if (io) io.emit(EVENT, { year, key, what, at: new Date().toISOString() });
}

module.exports = { attach, changed, EVENT };
