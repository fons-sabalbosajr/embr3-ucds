const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { authenticateSession, requireDeveloper, requireRole, requireYearManager } = require('../middleware/auth');
const { logActivity } = require('../middleware/activityLog');
const { updateUserAvatar, createUser, updateUserById, updateProfile, approveSignUp, rejectSignUp, getUsers, getUserDetails, getLoginStatus, getSignUps, getUserAvatar, generatePassword, getCurrentUser, getOnlineUsers, updateUserPermissionsByEmail, updateProvincePermissionsByEmail, removeSignUpUser, getRecentActivity, getSignInHistory, setUserType, setUserDomains, setUserLegalAccess, setUserErmsUnit, listUserTypes, deleteUser, setUserYears, setMyTheme, setUserDocumentPages, setAllDocumentPages } = require('../controllers/usersController');

const router = express.Router();

// Ensure uploads directory exists (aligns with server.js static mount)
const uploadsDir = path.join(__dirname, '..', 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir);
}

// Multer storage for profile photos and new user avatars
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => cb(null, `${Date.now()}-${file.originalname}`),
});

const upload = multer({ storage });

// Legacy paths preserved
router.post('/api/users/update', authenticateSession, upload.single('photo'), updateUserAvatar);
const managers = [authenticateSession, requireRole('developer', 'admin')];
// Creating accounts, and everything about account requests, is the
// Developer's: an account exists only once a Developer has approved it
// (services/accountRequests). These used to need only a session, then any
// account manager.
const developer = [authenticateSession, requireDeveloper];
router.post('/api/newusers', developer, upload.single('avatar'), logActivity, createUser);
router.post('/api/sign-up/:id/approve', developer, logActivity, approveSignUp);
router.post('/api/sign-up/:id/reject', developer, logActivity, rejectSignUp);

// PUTs migrated from server.js
// Account details are edited by account managers only; the type, storage
// containers, years and capabilities have their own routes below.
router.put('/api/users/:id', authenticateSession, requireRole('developer', 'admin'), logActivity, updateUserById);
router.put('/api/profile/update/:id', logActivity, authenticateSession, updateProfile);
router.put('/api/profile/theme', authenticateSession, setMyTheme);

// GETs migrated from server.js
router.get('/api/users', authenticateSession, getUsers);
router.get('/api/user/details', authenticateSession, getUserDetails);
router.get('/api/login-status', authenticateSession, getLoginStatus);
router.get('/api/sign-up', developer, getSignUps);
router.get('/api/user/avatar', authenticateSession, getUserAvatar);
router.get('/api/generate-password', developer, generatePassword);

// Additional endpoints migrated from server.js
router.get('/current-user', authenticateSession, getCurrentUser);
router.get('/api/online_users', authenticateSession, getOnlineUsers);
router.get('/api/recent-activity', authenticateSession, getRecentActivity);
// Who signed in and out, when and from where.
router.get('/api/sign-in-history', managers, getSignInHistory);

// Admin Settings › Sign-in History as data management (2 Dec 2026): filter,
// page, sum up and export (administrators and the Developer); remove chosen
// entries or everything before a date (the Developer, recorded in the audit
// trail). services/signInHistory.query / summary / remove / purgeBefore.
{
  const history = require('../services/signInHistory');
  const audit = require('../shared/services/audit');
  const { validate, z } = require('../shared/middleware/validate');
  const filters = z.object({
    q: z.string().trim().max(120).optional(),
    username: z.string().trim().max(128).optional(),
    event: z.enum(['sign-in', 'sign-out']).optional(),
    from: z.string().trim().max(40).optional(),
    to: z.string().trim().max(40).optional(),
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(500).optional(),
  });
  const criteriaOf = (q) => ({ q: q.q, usernames: q.username ? [q.username] : null, event: q.event, from: q.from, to: q.to });
  const wrap = (fn) => async (req, res, next) => {
    try {
      await fn(req, res);
    } catch (error) {
      next(error);
    }
  };

  router.get('/api/sign-in-history/data', managers, validate(filters, 'query'), wrap(async (req, res) => {
    res.json({ ...(await history.query(criteriaOf(req.query), { page: req.query.page, pageSize: req.query.pageSize })), retentionDays: history.RETENTION_DAYS });
  }));

  router.get('/api/sign-in-history/summary', managers, validate(filters, 'query'), wrap(async (req, res) => {
    res.json(await history.summary(criteriaOf(req.query)));
  }));

  // Up to 10,000 entries as a spreadsheet (CSV), with the filters applied.
  router.get('/api/sign-in-history/export.csv', managers, validate(filters, 'query'), wrap(async (req, res) => {
    const { items, total } = await history.query(criteriaOf(req.query), { page: 1, pageSize: 10000 });
    const cell = (v) => {
      const s = v == null ? '' : String(v);
      // A value starting with = + - @ is not a formula in the spreadsheet.
      const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
      return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
    };
    const rows = [['When (Philippine time)', 'Event', 'Username', 'Name', 'Address', 'Browser']].concat(
      items.map((r) => [new Date(r.at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }), r.event, r.username, r.name, r.ip, r.userAgent])
    );
    await audit.record(req, { domain: 'admin', action: 'sign-in-history-export', label: `Exported ${items.length} of ${total} sign-in history entries`, includeBody: false });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="sign-in-history-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.send(`﻿${rows.map((r) => r.map(cell).join(',')).join('\r\n')}`);
  }));

  router.post('/api/sign-in-history/remove', authenticateSession, requireDeveloper, validate(z.object({ ids: z.array(z.string().max(40)).min(1).max(1000) })), wrap(async (req, res) => {
    const removed = await history.remove(req.body.ids);
    await audit.record(req, { domain: 'admin', action: 'sign-in-history-remove', label: `Removed ${removed} sign-in history entr${removed === 1 ? 'y' : 'ies'}`, includeBody: false });
    res.json({ removed });
  }));

  router.post('/api/sign-in-history/purge', authenticateSession, requireDeveloper, validate(z.object({ before: z.string().trim().max(40), dryRun: z.boolean().optional() })), wrap(async (req, res) => {
    const result = await history.purgeBefore(req.body.before, { dryRun: req.body.dryRun !== false });
    if (req.body.dryRun === false) {
      await audit.record(req, { domain: 'admin', action: 'sign-in-history-purge', label: `Removed ${result.removed} sign-in history entries from before ${result.before.toISOString().slice(0, 10)}`, includeBody: false });
    }
    res.json(result);
  }));
}

// Permissions updates and removal
// Changing what another account may do is an administrator's act. These two
// were session-only, which let any signed-in user grant themselves anything.
const accountManagers = [authenticateSession, requireRole('developer', 'admin')];
router.patch('/api/users/:email/permissions', accountManagers, updateUserPermissionsByEmail);
router.patch('/api/users/:email/province-permissions', accountManagers, updateProvincePermissionsByEmail);
// The year containers an account may enter (Encoders and admins alike).
router.put('/api/users/:id/years', accountManagers, logActivity, setUserYears);

// The account type — Developer, Planning Admin, Records Admin, Encoder — is
// the Developer's to set.
router.get('/api/users/types', authenticateSession, listUserTypes);
router.put('/api/users/:id/type', authenticateSession, requireDeveloper, logActivity, setUserType);
// The modules an account enters, beyond what its type gives. Developer only, like the type.
router.put('/api/users/:id/domains', authenticateSession, requireDeveloper, logActivity, setUserDomains);
// The Legal Docket: none, view, edit (encode) or manage — the Developer or an Administrator.
router.put('/api/users/:id/legal-access', authenticateSession, requireYearManager, logActivity, setUserLegalAccess);
// The ERMS unit ("System") an account works in. Developer only, like the type.
router.put('/api/users/:id/erms-unit', authenticateSession, requireDeveloper, logActivity, setUserErmsUnit);
// Pages of a scanned document an account sees in the ERMS viewer: every page,
// the unit's limit, or a number set on the account (services/documentPages).
// The Developer's to set, for one account or for all of them at once.
router.put('/api/users/document-pages/all', authenticateSession, requireDeveloper, logActivity, setAllDocumentPages);
router.put('/api/users/:id/document-pages', authenticateSession, requireDeveloper, logActivity, setUserDocumentPages);
router.delete('/api/users/:id', authenticateSession, requireDeveloper, logActivity, deleteUser);
router.delete('/api/remove-user/:id', developer, logActivity, removeSignUpUser);

module.exports = router;
