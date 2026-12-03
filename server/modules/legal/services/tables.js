const { connectToMongo, getDb } = require('../../../config/db');
const menuItems = require('../../../services/menuItems');
const customTables = require('../../../services/customTables');

// ---------------------------------------------------------------------------
// Tables the Legal unit adds to a year container (3 Dec 2026), as the
// Planning Unit adds its own to the Universe Central DB's: a name, columns of
// its design (text, number, date, choice, yes/no, formula), rows filled in
// place or pasted from Excel, totals, filters and an Excel export.
//
// The Universe Central DB's own table store (services/menuItems.js,
// services/customTables.js) keeps them, under the year key `legal-2026` —
// so the register's years (numbers) never list them, and these routes never
// reach the register's tables.
// ---------------------------------------------------------------------------

const keyOf = (year) => `legal-${year}`;

/** The year's tables and folders, in order. */
async function list(year) {
  await connectToMongo();
  const docs = await getDb().collection(menuItems.COLLECTION).find({ year: keyOf(year) }).sort({ order: 1, createdAt: 1 }).toArray();
  return docs.map(({ _id, ...rest }) => ({ id: String(_id), ...rest, year }));
}

const create = (year, input, actor) => menuItems.create(keyOf(year), { ...input, parent: input?.parent || 'root' }, actor);
const update = (year, id, input, actor) => menuItems.update(keyOf(year), id, input, actor);
const remove = (year, id, opts) => menuItems.remove(keyOf(year), id, opts);

const read = (year, id) => customTables.read(keyOf(year), id);
const saveColumns = (year, id, columns, actor) => customTables.saveColumns(keyOf(year), id, columns, actor);
const addRows = (year, id, rows, actor) => customTables.addRows(keyOf(year), id, rows, actor);
const updateRow = (year, id, rowId, values, actor) => customTables.updateRow(keyOf(year), id, rowId, values, actor);
const deleteRows = (year, id, ids) => customTables.deleteRows(keyOf(year), id, ids);

module.exports = { keyOf, list, create, update, remove, read, saveColumns, addRows, updateRow, deleteRows, workbookOf: customTables.workbookOf };
