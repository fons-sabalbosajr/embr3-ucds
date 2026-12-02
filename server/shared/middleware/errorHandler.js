// ---------------------------------------------------------------------------
// Terminal error handling.
//
// Every controller in the codebase carries its own try/catch that logs and
// returns a 500. Those keep working untouched — this exists so new code can
// simply `next(err)`, and so an unmatched /api path answers with JSON rather
// than Express's default HTML page, which a fetch() caller cannot parse.
// ---------------------------------------------------------------------------

/** An error carrying the status and code the client should see. */
class AppError extends Error {
  constructor(message, status = 500, code) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    Error.captureStackTrace?.(this, AppError);
  }
}

const badRequest = (message, code = 'BAD_REQUEST') => new AppError(message, 400, code);
const notFoundError = (message, code = 'NOT_FOUND') => new AppError(message, 404, code);
const forbidden = (message, code = 'FORBIDDEN') => new AppError(message, 403, code);
const conflict = (message, code = 'CONFLICT') => new AppError(message, 409, code);

/** JSON 404 for unmatched API paths. Non-API paths fall through untouched. */
function notFound(req, res, next) {
  if (!req.path.startsWith('/api/')) return next();
  res.status(404).json({
    code: 'NOT_FOUND',
    message: `No route matches ${req.method} ${req.path}`,
  });
}

/**
 * Terminal handler. Must be registered last, after every route.
 *
 * A stack trace is never returned to the client; it is logged instead. An error
 * without an explicit status is treated as a bug and reported as 500 with a
 * generic message, so an internal detail cannot leak through err.message.
 */
// eslint-disable-next-line no-unused-vars -- Express identifies the terminal
// handler by arity; `next` must stay in the signature.
// The last server errors since this process started, for VERA's problem
// check (services/vera/diagnostics) — the Developer's alone. In memory only,
// bounded; the message and where it was thrown, never the request body.
const RECENT_MAX = 50;
const recent = [];
function remember(req, status, err) {
  const frame = String(err?.stack || '').split('\n').slice(1).map((l) => l.trim()).find((l) => /[\\/](server|modules|services|controllers|routes|shared|middleware)[\\/]/.test(l) && !/node_modules/.test(l));
  recent.unshift({
    at: new Date(),
    method: req.method,
    path: String(req.path || '').replace(/\/[a-f\d]{24}(?=\/|$)/gi, '/…').slice(0, 200),
    status,
    code: err?.code || null,
    message: String(err?.message || '').slice(0, 300),
    where: frame ? frame.replace(/^at\s+/, '').replace(/.*[\\/](server[\\/].*)$/, '$1').slice(0, 200) : null,
  });
  if (recent.length > RECENT_MAX) recent.length = RECENT_MAX;
}
const recentErrors = () => recent.slice();

function errorHandler(err, req, res, next) {
  const status = Number(err?.status) || 500;
  const isExpected = status < 500;

  if (isExpected) {
    console.warn(`${req.method} ${req.path} -> ${status}: ${err.message}`);
  } else {
    console.error(`${req.method} ${req.path} -> ${status}:`, err);
    remember(req, status, err);
  }

  if (res.headersSent) return next(err);

  res.status(status).json({
    code: err?.code || (isExpected ? 'REQUEST_FAILED' : 'INTERNAL_ERROR'),
    message: isExpected ? err.message : 'An unexpected error occurred.',
  });
}

module.exports = {
  AppError,
  badRequest,
  notFoundError,
  forbidden,
  conflict,
  notFound,
  errorHandler,
  recentErrors,
};
