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

module.exports = router;
