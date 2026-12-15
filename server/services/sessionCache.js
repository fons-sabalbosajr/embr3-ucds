// ---------------------------------------------------------------------------
// A few seconds of memory for the session each request reads.
//
// Every API call begins by reading its session from Atlas. A screen makes ten
// to twenty calls at once, so one person opening one screen was that many
// identical reads, and they were about half of all the database's work with
// 200 people signed in, on a free tier with a limit on operations per second.
//
// The calls of one burst now share one read, kept for TTL_MS. Anything that
// changes a session through the application (sign-in, choosing a year, sign-out,
// "view as", an account deleted) drops it at once, so the next call reads it
// again. Only a session changed straight in the database is seen late, by at
// most TTL_MS. One process, in memory, as shortCache.
// ---------------------------------------------------------------------------

const TTL_MS = 10 * 1000;
const MAX_ENTRIES = 5000;

// sid -> { at, json, lastModified } once read, { waiting: [callback] } while it is.
const entries = new Map();

function makeRoom() {
  if (entries.size < MAX_ENTRIES) return;
  const now = Date.now();
  for (const [sid, e] of entries) if (!e.waiting && now - e.at >= TTL_MS) entries.delete(sid);
}

/** A copy of its own for each request: express-session changes what it is given. */
function copyOf(entry) {
  const session = JSON.parse(entry.json);
  // connect-mongo compares it as a date, to write an unchanged session rarely.
  if (entry.lastModified) session.lastModified = new Date(entry.lastModified);
  return session;
}

/** Wrap a session store's reads and writes (connect-mongo's). Returns the store. */
function attach(store) {
  const read = store.get.bind(store);
  store.get = (sid, callback) => {
    const hit = entries.get(sid);
    if (hit?.waiting) return void hit.waiting.push(callback);
    if (hit && Date.now() - hit.at < TTL_MS) return void process.nextTick(() => callback(null, copyOf(hit)));
    makeRoom();
    const asked = { waiting: [callback] };
    entries.set(sid, asked);
    read(sid, (err, session) => {
      const entry = !err && session ? { at: Date.now(), json: JSON.stringify(session), lastModified: session.lastModified ? new Date(session.lastModified).getTime() : 0 } : null;
      // Kept only if nothing changed the session while it was being read.
      if (entries.get(sid) === asked) {
        if (entry) entries.set(sid, entry);
        else entries.delete(sid);
      }
      for (const cb of asked.waiting) {
        if (err) cb(err);
        else cb(null, entry ? copyOf(entry) : null);
      }
    });
  };

  // Dropped before the write and after it: a read that began in between may
  // have seen the session as it was.
  const dropping = (write) => (sid, ...args) => {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : () => {};
    entries.delete(sid);
    write(sid, ...args, (...result) => {
      entries.delete(sid);
      callback(...result);
    });
  };
  store.set = dropping(store.set.bind(store));
  store.destroy = dropping(store.destroy.bind(store));

  // An unchanged session is written at most every `touchAfter`; only then is
  // the copy here out of date.
  const touch = store.touch.bind(store);
  const touchAfterMs = (store.options?.touchAfter || 0) * 1000;
  const writing = dropping(touch);
  store.touch = (sid, session, callback) => {
    const last = session?.lastModified ? new Date(session.lastModified).getTime() : 0;
    return last && Date.now() - last < touchAfterMs ? touch(sid, session, callback) : writing(sid, session, callback);
  };
  return store;
}

/** Forget every session: after sessions were removed straight from the database. */
const clear = () => entries.clear();

module.exports = { attach, clear, TTL_MS };
