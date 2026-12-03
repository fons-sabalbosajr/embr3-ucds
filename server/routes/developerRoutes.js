const express = require('express');
const router = express.Router();
const { authenticateSession, requireDeveloper } = require('../middleware/auth');
const {
  // field configs
  // pdf forms
  // activity logs
  listActivityLogs,
  updateActivityLog,
  deleteActivityLog,
} = require('../controllers/developerController');

// ---------------------------------------------------------------------------
// Developer Settings.
//
// Every route here carried no authentication at all. /api/dev/activity-logs
// returned the audit trail — usernames, paths, request bodies — to anonymous
// names and addresses, and the DELETE routes let anyone remove audit entries or
// uploaded PDF forms.
//
// These are the screens the application itself labels "Developer Settings", so
// requireDeveloper is the matching guard and was already available.
// ---------------------------------------------------------------------------
const developerOnly = [authenticateSession, requireDeveloper];

// Field Management
// Introspection and import helpers

// PDF Forms (upload/list/preview/delete)

// Activity History Configuration
router.get('/api/dev/activity-logs', developerOnly, listActivityLogs);
router.put('/api/dev/activity-logs/:id', developerOnly, updateActivityLog);
router.delete('/api/dev/activity-logs/:id', developerOnly, deleteActivityLog);

// Entries made by no current account — test runs, probes, scripts, "system"
// (services/auditLog.purgeNonHuman). { dryRun: true } counts them only; the
// screen always asks for the count first and the Developer confirms.
router.post('/api/dev/activity-logs/purge-non-human', developerOnly, async (req, res, next) => {
  try {
    const dryRun = req.body?.dryRun !== false;
    const result = await require('../services/auditLog').purgeNonHuman({ dryRun });
    if (!dryRun) {
      // Written after the purge, by a person, so it stays.
      await require('../shared/services/audit').record(req, {
        domain: 'admin',
        action: 'audit-purge-non-human',
        label: `Removed ${result.mongo.removed} MongoDB and ${result.sql?.removed || 0} SQL Server audit entries made by no current account`,
        changes: { mongo: result.mongo.byTab, sql: result.sql?.byTab || null, actors: [...result.mongo.byActor, ...(result.sql?.byActor || [])].map((a) => a.username) },
        includeBody: false,
      });
    }
    res.json(result);
  } catch (error) {
    next(error);
  }
});

// ---------------------------------------------------------------------------
// System Settings › Overview & maintenance (3 Dec 2026): the application at a
// glance — its name, the server's version and health, the database, the year
// containers and accounts, and who develops it (the Developer accounts, or
// APP_DEVELOPER when set). Read-only; nothing secret (no hosts, no keys).
// ---------------------------------------------------------------------------
const STARTED_AT = new Date();

// The release the API runs: the version tag its checkout is on ("v1.2.0", or
// "v1.2.0-3-g1a2b3c4" ahead of it), as the front-end build names its own
// (vite.config.js); package.json's version where there is no git. Read once:
// a new release restarts the API.
const SERVER_RELEASE = (() => {
  try {
    return require('child_process')
      .execSync('git describe --tags --match "v[0-9]*"', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 })
      .toString()
      .trim();
  } catch {
    return `v${require('../package.json').version}`;
  }
})();

router.get('/api/dev/overview', developerOnly, async (req, res, next) => {
  try {
    const { getDb, DB_NAME } = require('../config/db');
    const db = getDb();
    const timed = async (fn) => {
      const t = Date.now();
      try {
        return { ok: true, value: await fn(), ms: Date.now() - t };
      } catch (e) {
        return { ok: false, error: e.message, ms: Date.now() - t };
      }
    };
    const ping = await timed(() => db.command({ ping: 1 }));
    const stats = await timed(() => db.stats());
    const users = db.collection('users');
    const [accounts, developers, years, online] = await Promise.all([
      users.aggregate([{ $group: { _id: { $toLower: { $ifNull: ['$permission', 'viewer'] } }, count: { $sum: 1 } } }]).toArray(),
      users.find({ permission: { $regex: '^developer$', $options: 'i' } }, { projection: { _id: 0, name: 1, username: 1, email: 1 } }).toArray(),
      require('../services/yearService').listYears({ includeArchived: true }).catch(() => []),
      db.collection('login-status').countDocuments({}).catch(() => null),
    ]);
    const mem = process.memoryUsage();
    const named = String(process.env.APP_DEVELOPER || '').split(/\s*[,;]\s*/).filter(Boolean);
    res.json({
      app: {
        name: 'E-Universe',
        fullName: 'Unified Information and Records Management System',
        office: 'Environmental Management Bureau Region III',
        serverVersion: SERVER_RELEASE,
        developers: named.length ? named.map((name) => ({ name })) : developers.map((d) => ({ name: d.name || d.username, username: d.username, email: d.email || null })),
      },
      server: {
        node: process.version,
        env: process.env.NODE_ENV || 'development',
        platform: `${process.platform} ${process.arch}`,
        startedAt: STARTED_AT,
        uptimeSeconds: Math.round(process.uptime()),
        memoryMb: { rss: Math.round(mem.rss / 1048576), heapUsed: Math.round(mem.heapUsed / 1048576), heapTotal: Math.round(mem.heapTotal / 1048576) },
        now: new Date(),
      },
      database: {
        name: DB_NAME,
        reachable: ping.ok,
        pingMs: ping.ms,
        error: ping.ok ? null : ping.error,
        collections: stats.ok ? stats.value.collections : null,
        objects: stats.ok ? stats.value.objects : null,
        dataMb: stats.ok ? Math.round((stats.value.dataSize / 1048576) * 10) / 10 : null,
        storageMb: stats.ok ? Math.round((stats.value.storageSize / 1048576) * 10) / 10 : null,
        indexMb: stats.ok ? Math.round((stats.value.indexSize / 1048576) * 10) / 10 : null,
      },
      years: years.map((y) => ({ year: y.year, hidden: y.hidden === true, archived: Boolean(y.archived) })).sort((a, b) => b.year - a.year),
      accounts: { total: accounts.reduce((a, r) => a + r.count, 0), byRole: accounts.map((r) => ({ role: r._id, count: r.count })).sort((a, b) => b.count - a.count), online },
    });
  } catch (error) {
    next(error);
  }
});

// Forget the server's short-lived caches (online users, staff lists, VERA's
// model list…), so the next read goes to the database. Harmless: each is
// read again on demand.
router.post('/api/dev/caches/clear', developerOnly, async (req, res, next) => {
  try {
    require('../shared/services/shortCache').invalidate('');
    await require('../shared/services/audit').record(req, { domain: 'admin', action: 'caches-clear', label: 'Cleared the server caches', includeBody: false });
    res.json({ ok: true, at: new Date() });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
