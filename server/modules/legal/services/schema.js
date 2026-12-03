// ---------------------------------------------------------------------------
// The Legal Docket's shape (3 Dec 2026), from the Legal Services Unit's
// workbook (data/legal/2026 DOCKETING SYSTEM .xlsx).
//
// One sheet per province, every sheet the same columns: the case (docket and
// DENR-PAB numbers, the IIS transaction), the establishment, the report and
// the NOV, the violations under each law, the technical conference, the
// position paper, order, motion for reconsideration and resolution, the
// status, the fine paid, the endorsements to the PAB, EMED and CPD. Its
// other sheets are worked out from those: CONSOLIDATED (all provinces),
// VIOLATIONS, TOTAL CASES AND STATUS and Summary (counts), TC SCHED (the
// conferences by date) — here they are the docket's own pages.
//
// This file is the one description of a case: the server reads and checks
// cases by it, imports and exports the workbook by it (`col`, the template's
// column), and sends it to the screens (GET /api/legal/meta), which draw
// their tables and forms from it. The lists the dropdowns offer are the
// workbook's own, kept in the Legal Docket's settings and editable there.
// ---------------------------------------------------------------------------

/** The provinces, with the docket code and the workbook's sheet name. */
const PROVINCES = [
  { key: 'aurora', label: 'Aurora', code: 'AU', sheet: 'AURORA' },
  { key: 'bataan', label: 'Bataan', code: 'BA', sheet: 'BATAAN' },
  { key: 'bulacan', label: 'Bulacan', code: 'BU', sheet: 'BULACAN' },
  { key: 'nuevaEcija', label: 'Nueva Ecija', code: 'NE', sheet: 'NUEVAECIJA' },
  { key: 'pampanga', label: 'Pampanga', code: 'PA', sheet: 'PAMPANGA' },
  { key: 'tarlac', label: 'Tarlac', code: 'TA', sheet: 'TARLAC' },
  { key: 'zambales', label: 'Zambales', code: 'ZA', sheet: 'ZAMBALES' },
];
const PROVINCE_KEYS = PROVINCES.map((p) => p.key);
const provinceOf = (key) => PROVINCES.find((p) => p.key === key) || null;

/**
 * The case's sections: the workbook's header bands, and the case window's tabs.
 * `bands`: the workbook's own band names over these columns.
 */
const SECTIONS = [
  { key: 'case', label: 'Case' },
  { key: 'firm', label: 'Establishment' },
  { key: 'report', label: 'Report and NOV' },
  { key: 'violation', label: 'Violations' },
  { key: 'tc', label: 'Technical conference' },
  { key: 'proceedings', label: 'Position paper, order and resolution' },
  { key: 'payment', label: 'Fine / penalty' },
  { key: 'pab', label: 'PAB endorsement' },
  { key: 'referral', label: 'EMED and CPD' },
];

/**
 * Every field of a case.
 *   type     text | longtext | date | time | select | multi | amount | coord | docket | computed | link
 *   list     the settings list its choices come from (multi: several, comma separated, as the workbook writes them)
 *   free     a choice may also be typed (the workbook's cells hold values outside the lists)
 *   suggest  typing suggests the values already in the docket
 *   col      the column in the workbook's province sheets
 *   band     the workbook's band over the column (row 1)
 *   table    shown in the table by default; width its width there
 */
const FIELDS = [
  // ── The case ─────────────────────────────────────────────────────────────
  { key: 'docketNo', label: 'Docket number', section: 'case', type: 'docket', col: 'C', table: true, width: 160, hint: 'Given by the system when the case is opened: the next number of the province and year. Links to the case folder on Google Drive.' },
  { key: 'pabCaseNo', label: 'DENR-PAB case no.', section: 'case', type: 'text', col: 'D', table: true, width: 150, pattern: '^03-\\d{5,6}-\\d{2}-[A-Z]+(\\/[A-Z]+)*$', hint: 'As the PAB gives it: 03-00042-26-W or 03-012765-26-W (A air, W water, H hazardous waste, …).' },
  { key: 'iisNo', label: 'IIS trans. no.', section: 'case', type: 'text', col: 'E', table: true, width: 140, iis: true, pattern: '^(R3|CO)-\\d{4}-\\d{6}$', hint: 'The report\'s IIS transaction: R3-2026-012345 (CO- from the Central Office). Opens in the One EMB document tracker.' },
  { key: 'status', label: 'Status', section: 'case', type: 'select', list: 'statuses', free: true, col: 'AN', table: true, width: 200 },
  { key: 'driveUrl', label: 'Case folder (Google Drive)', section: 'case', type: 'link', width: 90, hint: 'The case\'s folder on Google Drive: the docket number opens it.' },
  { key: 'encodedToPlan', label: 'Encoded to Monitoring Plan', section: 'case', type: 'text', col: 'A', suggest: true, width: 130 },
  { key: 'remarks', label: 'Remarks', section: 'case', type: 'longtext', width: 240 },

  // ── The establishment ────────────────────────────────────────────────────
  { key: 'company', label: 'Company', section: 'firm', type: 'text', col: 'F', table: true, width: 260, suggest: true, required: true, hint: 'Type to find the firm in the docket or the Universe Central DB register; choosing one fills its address and coordinates.' },
  { key: 'address', label: 'Address', section: 'firm', type: 'text', col: 'G', table: true, width: 260, suggest: true },
  { key: 'municipality', label: 'Municipality', section: 'firm', type: 'select', list: 'municipalities', perProvince: true, free: true, col: 'I', table: true, width: 150 },
  { key: 'longitude', label: 'Longitude', section: 'firm', type: 'coord', col: 'J', width: 110 },
  { key: 'latitude', label: 'Latitude', section: 'firm', type: 'coord', col: 'K', width: 110 },
  // The Monitoring Plan's industry classification (its PSIC list), so a case and its establishment are classed alike.
  { key: 'natureOfBusiness', label: 'Nature of business', section: 'firm', type: 'select', list: 'industryClasses', free: true, col: 'L', table: true, width: 170, hint: 'The industry classification, from the Monitoring Plan\'s list (the PSIC table). A value outside it may still be typed.' },

  // ── The report and the NOV ───────────────────────────────────────────────
  { key: 'dateReported', label: 'Date reported', section: 'report', band: 'REPORT', type: 'date', col: 'N', table: true, width: 115 },
  { key: 'reportType', label: 'Report type', section: 'report', band: 'REPORT', type: 'select', list: 'reportTypes', free: true, col: 'O', table: true, width: 140 },
  { key: 'caseHandler', label: 'Case handler', section: 'report', type: 'select', list: 'caseHandlers', perProvince: true, free: true, col: 'P', table: true, width: 140 },
  { key: 'novIssued', label: 'NOV — date issued / received', section: 'report', band: 'NOV', type: 'date', col: 'Q', table: true, width: 125 },
  { key: 'dateDocketed', label: 'Date docketed', section: 'report', band: 'DATE OF RELEASE', type: 'date', col: 'R', table: true, width: 115, required: true },
  { key: 'daysProcessed', label: 'Days processed', section: 'report', type: 'computed', col: 'S', table: true, width: 95, hint: 'Working days from the day after docketing to today (the workbook\'s NETWORKDAYS).' },
  { key: 'modeOfService', label: 'Mode of service', section: 'report', type: 'select', list: 'modesOfService', free: true, col: 'T', width: 120 },

  // ── The violations, per law ──────────────────────────────────────────────
  { key: 'vPd1586', label: 'PD 1586', section: 'violation', band: 'VIOLATION', type: 'multi', list: 'violations.pd1586', free: true, col: 'V', table: true, width: 170, law: 'PD 1586' },
  { key: 'vRa9275', label: 'RA 9275', section: 'violation', band: 'VIOLATION', type: 'multi', list: 'violations.ra9275', free: true, col: 'W', table: true, width: 160, law: 'RA 9275' },
  { key: 'vRa8749', label: 'RA 8749', section: 'violation', band: 'VIOLATION', type: 'multi', list: 'violations.ra8749', free: true, col: 'X', table: true, width: 160, law: 'RA 8749' },
  { key: 'vHazwaste', label: 'RA 6969 — hazardous waste', section: 'violation', band: 'RA6969', type: 'multi', list: 'violations.hazwaste', free: true, col: 'Y', table: true, width: 170, law: 'RA 6969' },
  { key: 'vToxicChem', label: 'RA 6969 — toxic chemicals', section: 'violation', band: 'RA6969', type: 'multi', list: 'violations.toxicChem', free: true, col: 'Z', width: 140, law: 'RA 6969' },
  { key: 'vRa9003', label: 'RA 9003', section: 'violation', band: 'VIOLATION', type: 'multi', list: 'violations.ra9003', free: true, col: 'AA', width: 160, law: 'RA 9003' },

  // ── The technical conference ─────────────────────────────────────────────
  { key: 'tcScheduled', label: 'Scheduled date', section: 'tc', band: 'TECHNICAL CONFERENCE', type: 'date', col: 'AC', table: true, width: 115 },
  { key: 'tcTime', label: 'Time', section: 'tc', band: 'TECHNICAL CONFERENCE', type: 'time', list: 'tcTimes', free: true, col: 'AD', table: true, width: 90 },
  { key: 'tcActual', label: 'Actual date', section: 'tc', band: 'TECHNICAL CONFERENCE', type: 'date', col: 'AE', width: 115 },
  { key: 'tcPresiding', label: 'Presiding officer', section: 'tc', band: 'TECHNICAL CONFERENCE', type: 'select', list: 'tcPresiding', free: true, col: 'AF', width: 160 },
  { key: 'tcCommitments', label: 'T.C. commitments / deadline of compliance', section: 'tc', band: 'TECHNICAL CONFERENCE', type: 'select', list: 'tcCommitments', free: true, col: 'AG', width: 160 },

  // ── Position paper, order, motion for reconsideration, resolution ────────
  { key: 'positionPaper', label: 'Position paper — date received', section: 'proceedings', band: 'POSITION PAPER', type: 'date', col: 'AI', width: 125 },
  { key: 'orderIssued', label: 'Order — date issued', section: 'proceedings', band: 'ORDER', type: 'date', col: 'AK', width: 120 },
  { key: 'mrReceived', label: 'Motion for reconsideration — date of receipt', section: 'proceedings', band: 'MOTION FOR RECONSIDERATION', type: 'date', col: 'AL', width: 125 },
  { key: 'resolutionIssued', label: 'Resolution — date issued', section: 'proceedings', band: 'RESOLUTION', type: 'date', col: 'AM', width: 120 },
  { key: 'forOrder', label: 'For issuance of order', section: 'proceedings', type: 'text', col: 'BC', width: 140 },
  { key: 'forFinalNotice', label: 'For final notice', section: 'proceedings', type: 'text', col: 'BD', width: 140 },

  // ── The fine or penalty, paid at the cashier ─────────────────────────────
  { key: 'payDate', label: 'Date paid', section: 'payment', band: 'FOR CASHIER - PAYMENT OF FINE / PENALTY', type: 'date', col: 'AP', width: 115 },
  { key: 'payAmount', label: 'Amount', section: 'payment', band: 'FOR CASHIER - PAYMENT OF FINE / PENALTY', type: 'amount', col: 'AQ', table: true, width: 130, hint: 'Several payments: one amount each, separated by spaces or commas (₱10,000.00 ₱25,937.42).' },
  { key: 'payOr', label: 'OR number', section: 'payment', band: 'FOR CASHIER - PAYMENT OF FINE / PENALTY', type: 'text', col: 'AR', width: 130, hint: 'One per payment, in the same order as the amounts.' },

  // ── Endorsed to the PAB (exceedances) ────────────────────────────────────
  { key: 'pabIisNo', label: 'IIS no.', section: 'pab', band: 'FOR PAB ENDORSEMENT (EXCEEDANCES)', type: 'text', col: 'AT', width: 140, iis: true },
  { key: 'pabStatus', label: 'Status / remarks', section: 'pab', band: 'FOR PAB ENDORSEMENT (EXCEEDANCES)', type: 'select', list: 'pabStatuses', free: true, col: 'AU', width: 170 },
  { key: 'pabEndorsed', label: 'Endorsement date', section: 'pab', band: 'FOR PAB ENDORSEMENT (EXCEEDANCES)', type: 'date', col: 'AV', width: 120 },

  // ── Referred to EMED and CPD ─────────────────────────────────────────────
  { key: 'emedCompliance', label: 'EMED — compliance with T.C. commitment / order', section: 'referral', band: 'FOR EMED', type: 'longtext', col: 'AX', width: 220 },
  { key: 'cpdType', label: 'CPD — permit type', section: 'referral', band: 'FOR CPD - PERMITS/ I.D./E.C.C/C.N.C', type: 'select', list: 'cpdTypes', free: true, col: 'AZ', width: 120 },
  { key: 'cpdIssued', label: 'CPD — date issued', section: 'referral', band: 'FOR CPD - PERMITS/ I.D./E.C.C/C.N.C', type: 'date', col: 'BA', width: 115 },
  { key: 'cpdRef', label: 'CPD — reference number', section: 'referral', band: 'FOR CPD - PERMITS/ I.D./E.C.C/C.N.C', type: 'text', col: 'BB', width: 150 },
];
// The establishment in the Universe Central DB register this case is about:
// proposed by the matching (services/matchService.js), set only when a legal
// user approves the match — never typed.
FIELDS.push({ key: 'ucdsSerial', label: 'Universe Central DB establishment', section: 'firm', type: 'register', width: 150, hint: 'The register\'s establishment this case is about: proposed by matching the docket with the register, linked when a legal user approves it.' });

// The short name a field goes by inside a merged column ("Order: 09/29/2026"); the full label shows on hover.
const SHORT = {
  pabCaseNo: 'PAB', iisNo: 'IIS', municipality: 'Town', latitude: 'Lat', longitude: 'Long',
  reportType: 'Report', dateReported: 'Reported', caseHandler: 'Handler',
  novIssued: 'NOV', dateDocketed: 'Docketed', daysProcessed: 'Days', modeOfService: 'Service',
  vPd1586: 'PD 1586', vRa9275: 'RA 9275', vRa8749: 'RA 8749', vHazwaste: 'RA 6969 HW', vToxicChem: 'RA 6969 chem', vRa9003: 'RA 9003',
  tcScheduled: 'Scheduled', tcTime: 'Time', tcActual: 'Held', tcPresiding: 'Presiding', tcCommitments: 'Commitments',
  positionPaper: 'Position paper', orderIssued: 'Order', mrReceived: 'MR received', resolutionIssued: 'Resolution', forOrder: 'For order', forFinalNotice: 'Final notice',
  payAmount: 'Amount', payDate: 'Paid', payOr: 'OR', pabStatus: 'Status', pabEndorsed: 'Endorsed', pabIisNo: 'IIS',
  emedCompliance: 'EMED', cpdType: 'CPD permit', cpdIssued: 'Issued', cpdRef: 'Ref.',
};
for (const f of FIELDS) f.short = SHORT[f.key] || f.label;

const FIELD = Object.fromEntries(FIELDS.map((f) => [f.key, f]));
const VIOLATION_FIELDS = FIELDS.filter((f) => f.section === 'violation');
/** The fields a person types (not the docket number, worked out, or the register link, set by approval). */
const EDITABLE = FIELDS.filter((f) => !['docket', 'computed', 'register'].includes(f.type)).map((f) => f.key);

/**
 * The case window's tabs (3 Dec 2026): the sections that are read together,
 * together — nine tabs became four, and the history.
 */
const TABS = [
  { key: 'case', label: 'Case and establishment', sections: ['case', 'firm'] },
  { key: 'report', label: 'Report, NOV and violations', sections: ['report', 'violation'] },
  { key: 'proceedings', label: 'Conference and proceedings', sections: ['tc', 'proceedings'] },
  { key: 'payment', label: 'Payment and referrals', sections: ['payment', 'pab', 'referral'] },
];

/**
 * The table's merged columns (3 Dec 2026): fields read together shown in one
 * cell, each part named on hover. `style`: 'line' (one under the other, the
 * first in bold) or 'labels' (each line after its name). A table can show
 * them merged or one column per field.
 */
const MERGES = [
  { key: 'm-case', section: 'case', label: 'Docket, PAB and IIS no.', fields: ['docketNo', 'pabCaseNo', 'iisNo'], style: 'line', width: 190 },
  { key: 'm-firm', section: 'firm', label: 'Company and address', fields: ['company', 'address', 'municipality'], style: 'line', width: 300 },
  { key: 'm-coords', section: 'firm', label: 'Coordinates', fields: ['latitude', 'longitude'], style: 'comma', width: 170 },
  { key: 'm-report', section: 'report', label: 'Report', fields: ['reportType', 'dateReported', 'caseHandler'], style: 'line', width: 160 },
  { key: 'm-nov', section: 'report', label: 'NOV and docketing', fields: ['novIssued', 'dateDocketed', 'daysProcessed', 'modeOfService'], style: 'labels', width: 210 },
  { key: 'm-violations', section: 'violation', label: 'Violations', fields: ['vPd1586', 'vRa9275', 'vRa8749', 'vHazwaste', 'vToxicChem', 'vRa9003'], style: 'labels', width: 300 },
  { key: 'm-tc', section: 'tc', label: 'Technical conference', fields: ['tcScheduled', 'tcTime', 'tcActual', 'tcPresiding', 'tcCommitments'], style: 'labels', width: 240 },
  { key: 'm-proceedings', section: 'proceedings', label: 'Position paper, order and resolution', fields: ['positionPaper', 'orderIssued', 'mrReceived', 'resolutionIssued', 'forOrder', 'forFinalNotice'], style: 'labels', width: 260 },
  { key: 'm-payment', section: 'payment', label: 'Fine paid', fields: ['payAmount', 'payDate', 'payOr'], style: 'labels', width: 210 },
  { key: 'm-pab', section: 'pab', label: 'PAB endorsement', fields: ['pabStatus', 'pabEndorsed', 'pabIisNo'], style: 'labels', width: 220 },
  { key: 'm-referral', section: 'referral', label: 'EMED and CPD', fields: ['emedCompliance', 'cpdType', 'cpdIssued', 'cpdRef'], style: 'labels', width: 240 },
];

// ── The lists, as the workbook's dropdowns had them ───────────────────────────
const DEFAULT_LISTS = {
  statuses: [
    'FOR TECHNICAL CONFERENCE', 'FOR SUBMISSION OF POSITION PAPER', 'FOR COMPLIANCE MONITORING', 'FOR ISSUANCE OF ORDER', 'FOR ISSUANCE OF RESOLUTION',
    'FOR PAYMENT OF PENALTY', 'ORDER ISSUED', 'TC-ORDER ISSUED', 'ORDER RELEASED WITH TENDER OF SERVICE', 'RESOLUTION ISSUED',
    'ORDER AND RESOLUTION FINAL AND EXECUTORY', 'SHOW CAUSE ORDER', 'CEASE AND DESIST ORDER', 'TEMPORARY CLOSURE/CESSATION OF BUSINESS OPERATION',
    'FINAL NOTICE AND DEMAND LETTER', 'ENDORSED TO PAB', 'PAB FLO ISSUED', 'PAB RESOLUTION ISSUED', 'REMOVED FROM DOCKET',
  ],
  reportTypes: ['CIC', 'CIR', 'ICIR', 'EVALUATION REPORT', 'INVESTIGATION REPORT', 'SITE VALIDATION REPORT', 'SURVEY REPORT', 'INSPECTION REPORT FORM (HW)'],
  // Every province's handlers, besides its own PEMU (added per province).
  caseHandlers: ['EMED', 'CPD', 'MBCU'],
  modesOfService: ['Personal', 'Courier', 'Email'],
  'violations.pd1586': ['No ECC', 'Violated ECC Condition/s'],
  'violations.ra9275': ['No DP', 'No SMR', 'No CMR', 'No PCO', 'Exceedance', 'Direct Discharge', 'Refusal of Entry', 'Permit Condition'],
  'violations.ra8749': ['No POA', 'No SMR', 'No CMR', 'No PCO', 'Fugitive Emission', 'Refusal of Entry', 'Permit Condition', 'Open Burning'],
  'violations.hazwaste': [
    'No HWG ID', 'No SMR', 'No CMR', 'No Annual Report', 'No TSD Permit', 'No Proper Labeling', 'No Proper Hazwaste Storage', 'No Manifest', 'No Placard/s', 'No PTT',
    'No COR', 'Expired COR', 'Exceeded Storage Time Limit', 'No Proper Storage', 'No Disposal Has Been Made', 'SQI CERT', 'Permit Condition',
  ],
  'violations.toxicChem': ['ODS', 'CCO', 'No CCO', 'No COR for H & ODS'],
  'violations.ra9003': ['Illegal Open Dumpsite', 'Open Burning', 'No MRF', 'Transfer Station', 'Sanitary Landfill (SLF)', 'Residual Containment Area (RCA)'],
  tcTimes: ['8:30 AM', '9:00 AM', '9:30 AM', '10:00 AM', '10:30 AM', '11:00 AM', '11:30 AM', '1:00 PM', '1:30 PM', '2:00 PM', '2:30 PM', '3:00 PM', '3:30 PM', '4:00 PM', '4:30 PM', '5:00 PM', '5:30 PM'],
  tcPresiding: ['Brylle Lacsina', 'Janice Guillermo', 'Janice Salvador', 'Shirley Owatan', 'MJ Empleyo', 'Chief, Mary Grace Agravante'],
  tcCommitments: ['WITH COMMITMENTS', 'WITHOUT COMMITMENTS'],
  pabStatuses: ['Confirmatory Sampling', 'Completed Staff Work'],
  cpdTypes: ['DP', 'POA', 'HWG-ID', 'ECC', 'CNC', 'PCO'],
};
const DEFAULT_MUNICIPALITIES = {
  aurora: ['Baler', 'Casiguran', 'Dilasag', 'Dinalungan', 'Dingalan', 'Dipaculao', 'Maria Aurora', 'San Luis'],
  bataan: ['Abucay', 'Bagac', 'Balanga City', 'Dinalupihan', 'Hermosa', 'Limay', 'Mariveles', 'Morong', 'Orani', 'Orion', 'Pilar', 'Samal'],
  bulacan: ['Angat', 'Balagtas', 'Baliuag', 'Bocaue', 'Bulakan', 'Bustos', 'Calumpit', 'City of Malolos', 'City of Meycauayan', 'City of San Jose del Monte', 'Doña Remedios Trinidad', 'Guiguinto', 'Hagonoy', 'Marilao', 'Norzagaray', 'Obando', 'Pandi', 'Paombong', 'Plaridel', 'Pulilan', 'San Ildefonso', 'San Miguel', 'San Rafael', 'Santa Maria'],
  nuevaEcija: ['Aliaga', 'Bongabon', 'Cabanatuan City', 'Cabiao', 'Carranglan', 'Cuyapo', 'Gabaldon', 'Gapan', 'General Mamerto Natividad', 'General Tinio', 'Guimba', 'Jaen', 'Laur', 'Licab', 'Llanera', 'Lupao', 'Science City of Muñoz', 'Nampicuan', 'Palayan City', 'Pantabangan', 'Peñaranda', 'Quezon', 'Rizal', 'San Antonio', 'San Isidro', 'San Jose City', 'San Leonardo', 'Santa Rosa', 'Santo Domingo', 'Talavera', 'Talugtug', 'Zaragoza'],
  pampanga: ['Angeles City', 'Apalit', 'Arayat', 'Bacolor', 'Candaba', 'City of San Fernando', 'Clark Freeport and Special Economic Zone', 'Floridablanca', 'Guagua', 'Lubao', 'Mabalacat City', 'Macabebe', 'Magalang', 'Masantol', 'Mexico', 'Minalin', 'Porac', 'San Luis', 'San Simon', 'Santa Ana', 'Santa Rita', 'Santo Tomas', 'Sasmuan'],
  tarlac: ['Anao', 'Bamban', 'Camiling', 'Capas', 'Concepcion', 'Gerona', 'La Paz', 'Mayantoc', 'Moncada', 'Paniqui', 'Pura', 'Ramos', 'San Clemente', 'San Jose', 'San Manuel', 'Santa Ignacia', 'Tarlac City', 'Victoria'],
  zambales: ['Botolan', 'Cabangan', 'Candelaria', 'Castillejos', 'Iba', 'Masinloc', 'Olongapo City', 'Palauig', 'San Antonio', 'San Felipe', 'San Marcelino', 'San Narciso', 'Santa Cruz', 'Subic', 'Subic Bay Freeport Zone'],
};
/** What each list is called in Settings. */
const LIST_LABELS = {
  statuses: 'Statuses',
  reportTypes: 'Report types',
  caseHandlers: 'Case handlers (besides the province\'s PEMU)',
  modesOfService: 'Modes of service',
  'violations.pd1586': 'Violations — PD 1586',
  'violations.ra9275': 'Violations — RA 9275',
  'violations.ra8749': 'Violations — RA 8749',
  'violations.hazwaste': 'Violations — RA 6969 hazardous waste',
  'violations.toxicChem': 'Violations — RA 6969 toxic chemicals',
  'violations.ra9003': 'Violations — RA 9003',
  tcTimes: 'Technical conference times',
  tcPresiding: 'Presiding officers',
  tcCommitments: 'T.C. commitments',
  pabStatuses: 'PAB endorsement statuses',
  cpdTypes: 'CPD permit types',
};

/** Statuses read as closed: no more action from the unit on the case. */
const CLOSED_STATUSES = ['ORDER AND RESOLUTION FINAL AND EXECUTORY', 'REMOVED FROM DOCKET', 'PAB RESOLUTION ISSUED'];

/** The settings a new installation starts with. */
const DEFAULT_SETTINGS = {
  lists: DEFAULT_LISTS,
  municipalities: DEFAULT_MUNICIPALITIES,
  // A docketed case with no action for this many working days is flagged by VERA's check.
  staleDays: 60,
  // A conference this many working days away or less shows on the TC schedule's "coming" list.
  tcSoonDays: 10,
  // Fields a new case must have before it is saved.
  required: ['company', 'dateDocketed'],
  // The Google Drive folder new case folders are made in, per province (a link, for the "Open Drive" button).
  driveFolders: Object.fromEntries(PROVINCE_KEYS.map((k) => [k, ''])),
  // Statuses counted as closed.
  closedStatuses: CLOSED_STATUSES,
};

module.exports = { PROVINCES, PROVINCE_KEYS, provinceOf, SECTIONS, TABS, MERGES, FIELDS, FIELD, VIOLATION_FIELDS, EDITABLE, DEFAULT_LISTS, DEFAULT_MUNICIPALITIES, LIST_LABELS, CLOSED_STATUSES, DEFAULT_SETTINGS };
