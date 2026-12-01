// Centralized API and Socket URLs derived from environment variables
// Use Vite-compatible env vars. These are populated via server/.env -> front-end/.env.local sync.

const configured = import.meta.env.VITE_API_BASE_URL || window.__API_BASE_URL__ || "http://localhost:8081";

// In development the API is on the same machine as the dev server, and that
// machine's address changes (1 Dec 2026: 192.168.0.217 became 192.168.0.101,
// and every request failed with "Network Error" until the .env files were
// edited). So a dev page follows the address it was opened by: a configured
// URL on localhost or a private address keeps its port and takes the page's
// host. The API lets those pages in (server config/cors.js). A built
// application is never changed: it uses the configured URL as given.
const PRIVATE_HOST = /^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+)$/;

function followPageHost(url) {
  if (!import.meta.env.DEV || typeof window === "undefined") return url;
  try {
    const u = new URL(url);
    const page = window.location.hostname;
    if (!PRIVATE_HOST.test(u.hostname) || !PRIVATE_HOST.test(page) || u.hostname === page) return url;
    u.hostname = page;
    return u.toString().replace(/\/$/, "");
  } catch {
    return url;
  }
}

export const API_BASE_URL = followPageHost(configured);
export const SOCKET_URL = followPageHost(import.meta.env.VITE_SOCKET_URL || window.__SOCKET_URL__ || configured);

// Common REST base under /api
export const API_BASE = `${API_BASE_URL}/api`;
