// The Legal Services Unit's fields on a register record (the workbooks'
// LEGAL SERVICES UNIT band), apart from the tab so the record window can ask
// whether a record holds any (LegalServices.jsx draws them).

const blank = (v) => v == null || String(v).trim() === "" || /^(n\/?a|none|-)$/i.test(String(v).trim());

export const VIOLATION_FIELDS = ["v_pd1586", "v_ra9275", "v_ra8749", "v_ra6969_haz", "v_ra6969_tchem"];

export const LEGAL_FIELDS = [
  "docket_no", "denr_pab_case_no", "nov_issued", "legal_received", "tc_date_actual", "tc_commitment", "legal_officer",
  "order_issued", "resolution_issued", "order_status", "pos_paper", "penalty_date", "amount", "or_number", ...VIOLATION_FIELDS,
];

/** Whether a record holds anything of the Legal Services Unit's. */
export const hasLegal = (r) => LEGAL_FIELDS.some((f) => !blank(r?.[f]));
