const express = require('express');
const { authenticateSession, requireDomain } = require('../middleware/auth');
const ctrl = require('../controllers/holidayController');

const router = express.Router();

// Whether the Christmas decorations are on. Public (declared in
// shared/routeInventory.js): the sign-in pages show them before anyone signs
// in, and it returns nothing but { enabled }.
router.get('/api/public/holiday-decor', ctrl.getHolidayDecor);

// Turning them on or off, for everyone: administrators only.
router.put('/api/admin/holiday-decor', authenticateSession, requireDomain('admin'), ctrl.setHolidayDecor);

module.exports = router;
