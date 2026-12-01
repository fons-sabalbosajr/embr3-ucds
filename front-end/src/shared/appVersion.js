// The application's version: the release tag the build was made from
// ("v1.1.8"), set at build time by vite.config.js (__APP_VERSION__). Shown
// at the foot of the sidebar; a hint dismissed with "Don't show again" stays
// dismissed until this changes (Universe.jsx).
/* global __APP_VERSION__ */
export const APP_VERSION = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "dev";

/** "v1.1.8-3-g1a2b3c4" → "v1.1.8": the release a working copy is ahead of. */
export const RELEASE = String(APP_VERSION).replace(/-\d+-g[0-9a-f]+$/, "");
