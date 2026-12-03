const { connectToMongo, collections, ObjectId } = require('../config/db');

// ---------------------------------------------------------------------------
// The Bulletin's announcements (Admin Settings › Post to Bulletin).
//
// 3 Dec 2026: only the announcement's own fields are written (the update
// copied whatever the body held onto the posting); a new announcement is live
// unless saved hidden (it had no status, and the Bulletin shows only the
// active ones — a new post never appeared until someone switched it); its
// date is the date chosen; it records who posted it; and it can be shown
// until a date (`expiresAt`), after which the Bulletin leaves it out.
// ---------------------------------------------------------------------------
const ICON_TYPES = ['alerts', 'information', 'warning', 'announcement'];
const STATUSES = ['active', 'inactive'];
const dateOrNull = (v) => {
  if (v == null || v === '') return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d;
};

/** The announcement's fields from a request body: only those given, checked. Throws a message when one is wrong. */
function fieldsOf(body, { creating = false } = {}) {
  const out = {};
  if (creating || body.title !== undefined) {
    const title = String(body.title || '').trim();
    if (!title) throw new Error('An announcement needs a title.');
    out.title = title.slice(0, 200);
  }
  if (creating || body.message !== undefined) {
    const message = String(body.message || '').trim();
    if (!message) throw new Error('An announcement needs a message.');
    out.message = message.slice(0, 5000);
  }
  if (body.iconType !== undefined || creating) out.iconType = ICON_TYPES.includes(body.iconType) ? body.iconType : 'announcement';
  if (body.acknowledgement !== undefined || creating) out.acknowledgement = body.acknowledgement === true;
  if (body.status !== undefined || creating) {
    const status = body.status === undefined ? 'active' : body.status;
    if (!STATUSES.includes(status)) throw new Error('The status is active or inactive.');
    out.status = status;
  }
  if (body.date !== undefined) {
    const d = dateOrNull(body.date);
    if (d === undefined) throw new Error('The date could not be read.');
    if (d) out.createdDate = d;
  }
  if (body.expiresAt !== undefined) {
    const d = dateOrNull(body.expiresAt);
    if (d === undefined) throw new Error('The "show until" date could not be read.');
    out.expiresAt = d;
  }
  return out;
}

async function createPosting(req, res) {
  try {
    await connectToMongo();
    let fields;
    try {
      fields = fieldsOf(req.body || {}, { creating: true });
    } catch (e) {
      return res.status(400).send({ message: e.message });
    }
    const user = req.session?.user;
    await collections.postings.insertOne({
      createdDate: new Date(),
      expiresAt: null,
      ...fields,
      postedBy: user?.name || user?.username || null,
      createdBy: user?.username || null,
    });
    res.status(201).send({ message: fields.status === 'active' ? 'Posted to the Bulletin.' : 'Saved, hidden from the Bulletin.' });
  } catch (error) {
    console.error('Error saving announcement:', error);
    res.status(500).send({ message: 'Error saving announcement' });
  }
}

async function listPostings(req, res) {
  try {
    await connectToMongo();
    const postings = await collections.postings.find().toArray();
    res.json(postings);
  } catch (error) {
    console.error('Error fetching postings data:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function updatePosting(req, res) {
  try {
    await connectToMongo();
    const { id } = req.params;
    if (!ObjectId.isValid(id)) return res.status(400).json({ message: 'No such announcement.' });
    const updates = req.body || {};
    let cleanUpdates;
    try {
      cleanUpdates = fieldsOf(updates);
    } catch (e) {
      return res.status(400).json({ message: e.message });
    }
    if (!Object.keys(cleanUpdates).length) return res.status(400).json({ message: 'Nothing to change.' });
    cleanUpdates.updatedAt = new Date();
    cleanUpdates.updatedBy = req.session?.user?.username || null;

    const currentPosting = await collections.postings.findOne({ _id: new ObjectId(id) });
    if (!currentPosting) return res.status(404).json({ error: 'Posting not found' });

    await collections.postings.updateOne({ _id: new ObjectId(id) }, { $set: cleanUpdates });

    if (updates.status && updates.status !== currentPosting.status) {
      // A UCDS audit entry: MongoDB or SQL Server by category (services/activityStore.js).
      await require('../services/activityStore').record({
        type: 'PostingStatusChange',
        postingId: id,
        changedBy: req.session?.user?.username || 'unknown',
        oldStatus: currentPosting.status || 'undefined',
        newStatus: updates.status,
        timestamp: new Date(),
      });
    }

    res.json({ message: 'Announcement updated.' });
  } catch (error) {
    console.error('Error updating posting:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function patchPosting(req, res) {
  try {
    await connectToMongo();
    const { id } = req.params;
    const { isRead, showAgain } = req.body;
    const updateFields = {};
    if (isRead !== undefined) updateFields.isRead = isRead;
    if (showAgain !== undefined) updateFields.showAgain = showAgain;
    await collections.postings.updateOne({ _id: new ObjectId(id) }, { $set: updateFields });
    res.json({ message: 'Announcement updated' });
  } catch (error) {
    console.error('Error updating announcement:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

async function deletePosting(req, res) {
  try {
    await connectToMongo();
    const { id } = req.params;
    if (!ObjectId.isValid(id)) return res.status(400).json({ message: 'No such announcement.' });
    const result = await collections.postings.deleteOne({ _id: new ObjectId(id) });
    if (result.deletedCount === 0) return res.status(404).json({ error: 'Posting not found' });
    res.json({ message: 'Announcement deleted.' });
  } catch (error) {
    console.error('Error deleting posting:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
}

module.exports = { createPosting, listPostings, updatePosting, patchPosting, deletePosting };
