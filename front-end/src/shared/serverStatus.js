import { useSyncExternalStore } from "react";
import { API_BASE_URL } from "../config/api";

// ---------------------------------------------------------------------------
// Whether E-Universe's server can be reached, said once for every screen.
//
// The API runs on the office server, behind the VPS. When the office is off
// or offline (a power or internet interruption), the VPS answers every API
// call with its "temporarily unavailable" page, a 502/503/504 without CORS
// headers, so the browser sees a failed request with no response. Screens
// used to retry each call and then show nothing useful: on 30 December 2026
// the Document Portal spun for about 25 seconds and then said only that it
// "could not be loaded".
//
// Now any call that fails that way (reportFailure, from the axios
// interceptor and the query cache in main.jsx) makes this module ask the
// server's /healthz once, with a short timeout. If that fails too, the
// server is marked down: the banner (ServerStatusBanner) says so on every
// screen, queries stop retrying (isServerDown), and /healthz is asked again
// every 20 seconds. The moment it answers, the server is marked up and
// everything subscribed (onServerBack: main.jsx reloads the queries) picks up
// where it was, with nobody pressing anything.
//
// A refusal from the API itself (a 503 with its own JSON code, such as
// NAS_NOT_CONFIGURED) is an answer, not an outage, and is not counted. Nor is
// this computer losing its own connection: NasStatusBanner says that.
// ---------------------------------------------------------------------------

const PROBE_TIMEOUT_MS = 8000;
const RECHECK_MS = 20000;

let state = { down: false, since: null, checkedAt: null, checking: false };
const listeners = new Set();
const backListeners = new Set();
let probing = null;
let recheck = null;

const emit = () => listeners.forEach((fn) => fn());
const set = (patch) => {
  state = { ...state, ...patch };
  emit();
};

const offline = () => typeof navigator !== "undefined" && navigator.onLine === false;

/** Whether a failed request looks like the server being unreachable, not an answer from it. */
export function looksUnreachable(error) {
  if (!error || offline()) return false;
  if (error.code === "ERR_CANCELED" || error.name === "CanceledError" || error.name === "AbortError") return false;
  const res = error.response;
  // No response at all: the connection failed, timed out, or the VPS's
  // offline page was blocked by CORS.
  if (!res) return Boolean(error.isAxiosError || error.request || error instanceof TypeError);
  if (![502, 503, 504].includes(res.status)) return false;
  // The API's own refusals carry JSON with a code; the VPS's page is HTML.
  const data = res.data;
  return !(data && typeof data === "object" && (data.code || data.message));
}

/** Ask /healthz once; true when the server answered. */
async function probe() {
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS) : null;
  try {
    const res = await fetch(`${API_BASE_URL}/healthz`, { cache: "no-store", credentials: "omit", signal: controller?.signal });
    return res.ok;
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function scheduleRecheck() {
  if (recheck) return;
  recheck = setTimeout(() => {
    recheck = null;
    checkServer();
  }, RECHECK_MS);
}

/** Check now (deduplicated). Resolves to true when the server is up. */
export function checkServer() {
  if (probing) return probing;
  set({ checking: true });
  probing = probe().then((up) => {
    probing = null;
    const wasDown = state.down;
    set({ down: !up, since: up ? null : state.since || new Date(), checkedAt: new Date(), checking: false });
    if (up && wasDown) backListeners.forEach((fn) => fn());
    if (!up) scheduleRecheck();
    return up;
  });
  return probing;
}

/** Called with any failed request: checks the server when the failure looks like an outage. */
export function reportFailure(error) {
  if (looksUnreachable(error)) checkServer();
}

/** For the query client's retry: no point asking again while the server is down. */
export const isServerDown = () => state.down;

/** Runs `fn` each time the server comes back after being down. Returns the unsubscribe. */
export function onServerBack(fn) {
  backListeners.add(fn);
  return () => backListeners.delete(fn);
}

const subscribe = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
const snapshot = () => state;

/** { down, since, checkedAt, checking } — re-renders when it changes. */
export function useServerStatus() {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
