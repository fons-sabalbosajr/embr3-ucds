const { getDb } = require('../../../config/db');
const { canSeeErmsUnit, ERMS_UNITS } = require('../../../services/authorization');
const caseService = require('./caseService');

// ---------------------------------------------------------------------------
// The Legal Docket and ERMS Legal, connected (3 Dec 2026).
//
// One case, one docket number (the shared counter, erms-sequences), two
// records of it: the Legal Docket's row (legal-cases) and the documents the
// Legal Services Unit filed in ERMS under that number (erms-documents, unit
// legal, fields.docketNo). This reads across by the number:
//
//   documentsFor   a docket case's ERMS documents — its tab in the case window
//
// ERMS's documents stay ERMS's: listed only to an account that may see the
// Legal unit (an ERMS Legal user, the Developer, an Administrator); anyone
// else is told how many there are. The other way (ERMS → the docket case) is
// modules/erms/services/docketService.legalCaseOf.
// ---------------------------------------------------------------------------

const DOCUMENTS = 'erms-documents';
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The docket number, matched whole, whatever its case or surrounding spaces. */
const docketMatch = (docketNo) => new RegExp(`^\\s*${escapeRe(String(docketNo).trim())}\\s*$`, 'i');

async function documentsFor(user, year, id) {
  const c = await caseService.get(year, id);
  const docketNo = String(c.docketNo || '').trim();
  const allowed = canSeeErmsUnit(user, ERMS_UNITS.LEGAL);
  if (!docketNo) return { docketNo: null, allowed, count: 0, documents: [] };
  const filter = { unit: ERMS_UNITS.LEGAL, 'fields.docketNo': docketMatch(docketNo) };
  const docs = getDb().collection(DOCUMENTS);
  const down = await require('../../../services/ermsAvailability').isDown(ERMS_UNITS.LEGAL).catch(() => false);
  if (!allowed) return { docketNo, allowed, down, count: await docs.countDocuments(filter), documents: [] };
  const rows = await docs
    .find(filter, { projection: { serialNo: 1, parentSerialNo: 1, docType: 1, docTypeLabel: 1, title: 1, province: 1, createdAt: 1, createdBy: 1, 'fields.documentType': 1, 'fields.pabCaseNo': 1, 'document.fileName': 1, 'document.uploadedAt': 1 } })
    .sort({ createdAt: -1 })
    .limit(300)
    .toArray();
  return {
    docketNo,
    allowed,
    down,
    count: rows.length,
    documents: rows.map((d) => ({
      id: String(d._id),
      serialNo: d.serialNo,
      parentSerialNo: d.parentSerialNo || null,
      type: d.fields?.documentType || d.docTypeLabel || d.docType,
      title: d.title || '',
      pabCaseNo: d.fields?.pabCaseNo || null,
      createdAt: d.document?.uploadedAt || d.createdAt,
      createdBy: d.createdBy || null,
      fileName: d.document?.fileName || null,
    })),
  };
}

module.exports = { documentsFor, docketMatch };
