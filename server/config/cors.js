function getAllowedOrigins() {
  const env = process.env.ALLOWED_ORIGINS;
  if (!env) return ["http://localhost:5173", "http://10.14.76.199:5173"];
  return env.split(",").map((s) => s.trim()).filter(Boolean);
}

const allowedOrigins = getAllowedOrigins();

// ---------------------------------------------------------------------------
// Development on the office network: the Vite dev server (5173) or preview
// (4173) opened by this machine's own address, whatever it is today. That
// address changes (DHCP: 192.168.0.217 became 192.168.0.101 on 1 Dec 2026, and
// every sign-in failed with "Network Error" until ALLOWED_ORIGINS was edited
// and the API restarted). Outside production, a page on one of those ports at
// localhost or a private / Tailscale address is let in without being listed.
// Production (NODE_ENV=production) accepts only ALLOWED_ORIGINS. Turn it off
// with DEV_LAN_ORIGINS=false.
// ---------------------------------------------------------------------------

const DEV_PORTS = new Set(["5173", "4173"]);

function isPrivateHost(host) {
  if (host === "localhost" || host === "127.0.0.1" || host === "[::1]") return true;
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}

function isDevLanOrigin(origin) {
  if (process.env.NODE_ENV === "production" || process.env.DEV_LAN_ORIGINS === "false") return false;
  try {
    const u = new URL(origin);
    return u.protocol === "http:" && DEV_PORTS.has(u.port) && isPrivateHost(u.hostname);
  } catch {
    return false;
  }
}

/** Whether a page at `origin` may call the API with its session. */
function isAllowedOrigin(origin) {
  if (!origin) return false;
  return getAllowedOrigins().includes(origin) || isDevLanOrigin(origin);
}

/**
 * The `origin` option for cors and socket.io: a request with no Origin
 * (same-origin, curl, the health check) is let through, as cors does with a
 * list; an allowed origin is echoed back; any other gets no CORS headers.
 */
function originCheck(origin, callback) {
  callback(null, !origin || isAllowedOrigin(origin));
}

const corsOptions = {
  origin: originCheck,
  methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization",
    "Origin",
    "Accept",
    "Cookie",
    "Set-Cookie",
    // This tab's session (see middleware/sessionToken.js).
    "X-Session-Token",
    // The public Document Portal's changes carry it, so another site cannot
    // make a visitor's browser send them (modules/portal/routes.js).
    "X-Portal-Request",
  ],
  credentials: true,
  exposedHeaders: ["Set-Cookie", "X-Session-Token"],
  preflightContinue: false,
};

module.exports = { getAllowedOrigins, allowedOrigins, corsOptions, isAllowedOrigin, isDevLanOrigin, originCheck };
