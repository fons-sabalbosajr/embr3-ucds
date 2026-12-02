const express = require('express');
const { authenticateSession, requireDomain, resolveYearContext, principalOf } = require('../middleware/auth');
const { DOMAINS } = require('../services/authorization');
const { registerOf } = require('../services/yearScope');
const { validate, z } = require('../shared/middleware/validate');
const audit = require('../shared/services/audit');
const intake = require('../services/vera/registerIntake');

// ---------------------------------------------------------------------------
// Universe Central DB › Register intake (services/vera/registerIntake.js):
// the ECCs the Records Unit filed, for the Planning Unit to add to the
// register with VERA. The Planning Unit, the Developer and the legacy
// Administrator; within the provinces their account holds. Always the active
// year's register, never one named in the request.
// ---------------------------------------------------------------------------

const router = express.Router();

function deciders(req, res, next) {
  if (!intake.mayDecide(principalOf(req))) {
    return res.status(403).json({ code: 'INTAKE_FORBIDDEN', message: 'Register intake is for the Planning Unit.' });
  }
  return next();
}

const access = [authenticateSession, requireDomain(DOMAINS.UCDS), deciders];
const idParam = validate(z.object({ id: z.string().regex(/^[a-f\d]{24}$/i) }), 'params');
const fieldsSchema = z.record(z.string().max(40), z.union([z.string().max(1000), z.number(), z.null()])).optional();

router.get('/api/ucds/register-intake/count', ...access, async (req, res, next) => {
  try {
    res.json({ pending: await intake.count(principalOf(req)) });
  } catch (error) {
    next(error);
  }
});

router.get(
  '/api/ucds/register-intake',
  ...access,
  validate(z.object({ status: z.enum(['pending', 'approved', 'dismissed', 'all']).optional(), page: z.coerce.number().int().min(1).optional(), pageSize: z.coerce.number().int().min(1).max(100).optional() }), 'query'),
  async (req, res, next) => {
    try {
      res.json(await intake.list(principalOf(req), req.query));
    } catch (error) {
      next(error);
    }
  }
);

router.get('/api/ucds/register-intake/:id/proposal', ...access, resolveYearContext, idParam, async (req, res, next) => {
  try {
    const found = await intake.proposal(req.params.id, registerOf(req));
    if (!found) return res.status(404).json({ message: 'That intake entry is no longer there.' });
    return res.json(found);
  } catch (error) {
    return next(error);
  }
});

router.post(
  '/api/ucds/register-intake/:id/approve',
  ...access,
  resolveYearContext,
  idParam,
  validate(z.object({ action: z.enum(['add', 'update']), sortKey: z.string().trim().max(40).optional().nullable(), fields: fieldsSchema })),
  async (req, res, next) => {
    try {
      const result = await intake.approve(req.params.id, req.body, { user: principalOf(req), register: registerOf(req) });
      if (!result.ok) return res.status(result.status).json(result);
      await audit.record(req, {
        domain: DOMAINS.UCDS,
        action: 'register-intake-approve',
        label: `${result.action === 'add' ? 'Added' : 'Updated'} ${result.sortKey} in ${result.register} from an ERMS ECC, by VERA`,
        collection: result.register,
        documentId: result.sortKey,
        includeBody: false,
      });
      require('../services/datasetLive').changed(req.activeYear || null, 'register', 'register-intake');
      return res.json(result);
    } catch (error) {
      return next(error);
    }
  }
);

router.post('/api/ucds/register-intake/:id/dismiss', ...access, idParam, validate(z.object({ reason: z.string().max(500).optional() })), async (req, res, next) => {
  try {
    const result = await intake.dismiss(req.params.id, req.body, { user: principalOf(req) });
    if (!result.ok) return res.status(result.status).json(result);
    await audit.record(req, { domain: DOMAINS.UCDS, action: 'register-intake-dismiss', label: `Dismissed a register intake entry${req.body?.reason ? `: ${req.body.reason}` : ''}`, collection: intake.COLLECTION, documentId: req.params.id, includeBody: false });
    return res.json(result);
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
