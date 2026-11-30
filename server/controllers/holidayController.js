/**
 * Christmas decorations switch.
 *
 * The sidebar snow, header parols and sign-in page decorations show from
 * Dec 1 to Jan 6 (Asia/Manila) on their own; this one switch, kept in the
 * `app-config` collection beside VERA's settings, turns them off for everyone.
 * A missing document counts as on.
 */
const { connectToMongo, getDb } = require('../config/db');
const audit = require('../shared/services/audit');

const CONFIG_COLLECTION = 'app-config';
const CONFIG_ID = 'holiday-decor';

/** Public: the sign-in pages show the decorations before anyone signs in. Only this flag. */
async function getHolidayDecor(req, res, next) {
  try {
    await connectToMongo();
    const doc = await getDb().collection(CONFIG_COLLECTION).findOne({ _id: CONFIG_ID });
    return res.json({ enabled: doc?.enabled !== false });
  } catch (err) {
    return next(err);
  }
}

/** Administrators: turn the decorations on or off for everyone. */
async function setHolidayDecor(req, res, next) {
  try {
    const { enabled } = req.body || {};
    if (typeof enabled !== 'boolean') {
      return res.status(400).json({ success: false, message: 'enabled must be true or false' });
    }
    await connectToMongo();
    await getDb()
      .collection(CONFIG_COLLECTION)
      .updateOne({ _id: CONFIG_ID }, { $set: { enabled, updatedAt: new Date() } }, { upsert: true });
    await audit.record(req, {
      domain: 'admin',
      action: 'holiday-decor',
      label: `Christmas decorations turned ${enabled ? 'on' : 'off'}`,
      collection: CONFIG_COLLECTION,
      documentId: CONFIG_ID,
    });
    return res.json({ success: true, enabled });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getHolidayDecor, setHolidayDecor };
