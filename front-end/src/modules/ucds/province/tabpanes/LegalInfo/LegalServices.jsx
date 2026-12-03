import { iisLinkProps } from "../../../../../shared/iisLink";
import { Input, Select, Steps, Tag, Typography } from "antd";
import { LinkOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import { Columns, Field, Section, Stack, Value } from "../RecordForm";
import { FullDate } from "../DateInputs";
import { iisNumbersOf, isYes } from "../registerLayout";
import { hasLegal } from "./legalFields";
import LegalDocketCases from "./LegalDocketCases";
import "./legalservices.css";

dayjs.extend(customParseFormat);

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The Legal Services Unit's part of a record, as the Planning Unit's
// workbooks keep it (the 2026 Monitoring Plan's LEGAL SERVICES UNIT band:
// NOV details, stated violations, technical conference, order / resolution
// status, position paper and payment). Laid out by what the register holds
// (1 Dec 2026, ucds-data-2026: 757 dockets and NOVs, about 1,700 violations,
// 481 technical conferences, 175 payments, a handful of orders):
//
//   - the case's progress at the top: NOV → technical conference →
//     order / resolution → penalty paid, each step done when its date is in;
//   - the NOV and the technical conference on the left, the violations per
//     law, the order and the payment on the right.
//
// Values are shown as the workbooks hold them, read kindly: an Excel day
// number (46029) is a date, a Drive folder is a link, an amount is in pesos.
// What cannot be read as a date is shown as written, never dropped.
// ---------------------------------------------------------------------------

const DAY_FORMATS = ["M/D/YYYY", "MM/DD/YYYY", "M/D/YY", "YYYY-MM-DD", "MMM D YYYY", "MMM D, YYYY", "MMMM D, YYYY", "D MMMM YYYY", "D MMM YYYY"];
const blank = (v) => v == null || String(v).trim() === "" || /^(n\/?a|none|-)$/i.test(String(v).trim());

/** A register day as a dayjs: m/d/yyyy and friends, or an Excel day number. */
const parseDay = (v) => {
  if (blank(v)) return null;
  if (typeof v === "number" && v > 20000 && v < 80000) return dayjs(new Date(Math.round((v - 25569) * 86400 * 1000)));
  const s = String(v).trim();
  for (const f of DAY_FORMATS) {
    const d = dayjs(s, f, true);
    if (d.isValid()) return d;
  }
  return null;
};
const showDay = (v) => {
  const d = parseDay(v);
  return d ? d.format("MMM D, YYYY") : blank(v) ? null : String(v).trim();
};

const isUrl = (v) => /^https?:\/\//i.test(String(v ?? "").trim());
const hostOf = (v) => {
  try {
    return new URL(String(v).trim()).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const LinkValue = ({ value, label = "Open folder" }) =>
  isUrl(value) ? (
    <a href={String(value).trim()} target="_blank" rel="noopener noreferrer" className="ls-link">
      <LinkOutlined /> {label}
      <span className="ls-link-host">{hostOf(value)}</span>
    </a>
  ) : (
    String(value ?? "")
  );

const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const showAmount = (v) => {
  if (blank(v)) return null;
  if (typeof v === "number") return peso.format(v);
  // Several amounts in one cell ("10,000.00\n19,500.00"): each on its line.
  return String(v).replace(/^"|"$/g, "").split(/\n+/).map((x) => {
    const n = Number(x.replace(/[^0-9.]/g, ""));
    return x.trim() && Number.isFinite(n) && /\d/.test(x) ? peso.format(n) : x.trim();
  }).filter(Boolean).join("\n");
};

/** "Exceedance, Direct Discharge" → ["Exceedance", "Direct Discharge"]. */
const violationsOf = (v) =>
  blank(v)
    ? []
    : String(v)
        .replace(/["\t]/g, "")
        .split(/[,;\n]+/)
        .map((x) => x.trim())
        .filter(Boolean);

// The laws, as the workbook's STATED_VIOLATIONS columns name them.
const LAWS = [
  { field: "v_pd1586", law: "PD 1586", label: "EIS System", color: "geekblue" },
  { field: "v_ra9275", law: "RA 9275", label: "Clean Water Act", color: "blue" },
  { field: "v_ra8749", law: "RA 8749", label: "Clean Air Act", color: "cyan" },
  { field: "v_ra6969_haz", law: "RA 6969", label: "Hazardous wastes", color: "volcano" },
  { field: "v_ra6969_tchem", law: "RA 6969", label: "Toxic chemicals", color: "orange" },
];

// The case's steps: done when the step's day (or, for the payment, its OR) is in.
const STEPS = [
  { title: "NOV issued", done: (r) => !blank(r.nov_issued) || !blank(r.docket_no), detail: (r) => showDay(r.nov_issued) },
  { title: "Technical conference", done: (r) => !blank(r.tc_date_actual), detail: (r) => showDay(r.tc_date_actual) },
  { title: "Order / resolution", done: (r) => !blank(r.order_issued) || !blank(r.resolution_issued), detail: (r) => showDay(r.order_issued) || showDay(r.resolution_issued) },
  { title: "Penalty paid", done: (r) => !blank(r.penalty_date) || !blank(r.or_number), detail: (r) => showDay(r.penalty_date) },
];

const LegalServices = ({ editedRecord, handleChange, isEditing }) => {
  const r = editedRecord || {};
  const set = (field) => (e) => handleChange(field, e?.target ? e.target.value : e);

  // A day: a picker while editing (saved m/d/yyyy), the date in words otherwise.
  const day = (label, field, md = 12, hint) => (
    <Field key={field} label={label} hint={hint} md={md}>
      {isEditing ? <FullDate value={r[field]} onChange={(v) => handleChange(field, v)} /> : <Value mono>{showDay(r[field])}</Value>}
    </Field>
  );
  const text = (label, field, md = 12, { mono, placeholder, area } = {}) => (
    <Field key={field} label={label} md={md}>
      {isEditing ? (
        area ? (
          <Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} value={r[field] ?? ""} onChange={set(field)} placeholder={placeholder} />
        ) : (
          <Input value={r[field] ?? ""} onChange={set(field)} placeholder={placeholder} allowClear />
        )
      ) : (
        <Value mono={mono}>{blank(r[field]) ? null : isUrl(r[field]) ? <LinkValue value={r[field]} /> : String(r[field])}</Value>
      )}
    </Field>
  );

  const reached = STEPS.map((s) => s.done(r));
  const last = reached.lastIndexOf(true);
  const anything = hasLegal(r);

  return (
    <div className={`rf rf-roomy ls ${isEditing ? "is-editing" : "is-viewing"}`}>
      {/* The Legal Docket's cases a legal user linked to this establishment. */}
      <LegalDocketCases serial={editedRecord?.sort_key} />
      {/* The case's progress, from the NOV to the payment. */}
      <section className="rf-section ls-progress">
        {anything ? (
          <Steps
            size="small"
            current={Math.max(0, last)}
            items={STEPS.map((s, i) => ({
              title: s.title,
              status: reached[i] ? "finish" : i === last + 1 ? "process" : "wait",
              description: reached[i] ? s.detail(r) || "Recorded" : i === last + 1 ? "Next" : null,
            }))}
          />
        ) : (
          <Text type="secondary">
            No legal action is recorded for this establishment: no NOV, technical conference, order or payment.
            {isEditing ? " Fill in the sections below as the case opens." : ""}
          </Text>
        )}
      </section>

      <Columns>
        <Stack>
          <Section title="Notice of Violation">
            {text("Docket number", "docket_no", 12, { mono: true, placeholder: "e.g. EMBR3-2026-PA-001" })}
            {text("DENR-PAB case no.", "denr_pab_case_no", 12, { mono: true, placeholder: "e.g. 03-00001-26-W" })}
            {day("NOV issued / released", "nov_issued")}
            {day("Received by Legal Services", "legal_received")}
            <Field label="IIS no. of the NOV" md={12}>
              {isEditing ? (
                <Input value={r.iis_no_nov ?? ""} onChange={set("iis_no_nov")} placeholder="R3-2026-000000" allowClear />
              ) : (
                <Value mono>
                  {iisNumbersOf(r.iis_no_nov).length
                    ? iisNumbersOf(r.iis_no_nov).map((no) => (
                        <a key={no} {...iisLinkProps(no)} className="ls-iis">
                          {no}
                        </a>
                      ))
                    : null}
                </Value>
              )}
            </Field>
            <Field label="Previously issued NOV?" md={12}>
              {isEditing ? (
                <Select
                  allowClear
                  value={blank(r.with_nov) ? undefined : isYes(r.with_nov) ? "YES" : /^no$/i.test(String(r.with_nov).trim()) ? "NO" : r.with_nov}
                  onChange={(v) => handleChange("with_nov", v || "")}
                  options={[{ value: "YES" }, { value: "NO" }]}
                  style={{ width: "100%" }}
                />
              ) : (
                <Value>{blank(r.with_nov) ? null : isYes(r.with_nov) ? <Tag color="red">Yes</Tag> : /^no$/i.test(String(r.with_nov).trim()) ? <Tag>No</Tag> : String(r.with_nov)}</Value>
              )}
            </Field>
          </Section>

          <Section title="Technical conference">
            {day("Date held", "tc_date_actual")}
            {text("Assigned legal officer", "legal_officer", 12)}
            {text("Commitments / deadline of compliance", "tc_commitment", 24, { placeholder: "Text, or the Drive folder's link", area: true })}
            <Field label="Compliance in relation to the commitments" md={12}>
              {isEditing ? (
                <Input value={r.tc_compliance_link ?? ""} onChange={set("tc_compliance_link")} placeholder="Number complied" allowClear />
              ) : (
                <Value>{blank(r.tc_compliance_link) || !hasLegal(r) ? null : `${r.tc_compliance_link} complied`}</Value>
              )}
            </Field>
          </Section>
        </Stack>

        <Stack>
          <Section title="Stated violations">
            {LAWS.map((l) => {
              const items = violationsOf(r[l.field]);
              return (
                <Field key={l.field} label={`${l.law} — ${l.label}`} md={24}>
                  {isEditing ? (
                    <Input.TextArea autoSize={{ minRows: 1, maxRows: 3 }} value={r[l.field] ?? ""} onChange={set(l.field)} placeholder="Violations, separated by commas" />
                  ) : items.length ? (
                    <div className="ls-violations">
                      {items.map((v, i) => (
                        <Tag key={`${v}-${i}`} color={l.color}>
                          {v}
                        </Tag>
                      ))}
                    </div>
                  ) : (
                    <Value>{null}</Value>
                  )}
                </Field>
              );
            })}
          </Section>

          <Section title="Order / resolution">
            {day("Resolution issued", "resolution_issued")}
            {day("Order issued", "order_issued")}
            {text("Order status", "order_status", 12)}
            {day("Position paper received", "pos_paper")}
            {text("Remarks", "remarks", 24, { placeholder: "Text, or the Drive folder's link", area: true })}
          </Section>

          <Section title="Penalty payment">
            {day("Date paid", "penalty_date", 8)}
            <Field label="Amount" md={8}>
              {isEditing ? <Input value={r.amount ?? ""} onChange={set("amount")} placeholder="0.00" allowClear /> : <Value mono>{showAmount(r.amount)}</Value>}
            </Field>
            {text("OR number", "or_number", 8, { mono: true })}
          </Section>
        </Stack>
      </Columns>
    </div>
  );
};

export default LegalServices;
