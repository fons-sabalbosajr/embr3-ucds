import { Tooltip } from "antd";
import { InfoCircleOutlined, LinkOutlined } from "@ant-design/icons";
import { iisLinkProps } from "../../../shared/iisLink";

// ---------------------------------------------------------------------------
// A year table's columns and values as its settings say (server
// services/datasetSettings.js): labels, formats, hidden columns and columns
// merged into one. Shared by the table, the record window, the spreadsheet
// view and the settings editor, so all four read the same.
// ---------------------------------------------------------------------------

export const FORMAT_OPTIONS = [
  { value: "text", label: "Text" },
  { value: "number", label: "Number" },
  { value: "date", label: "Date (MM/DD/YYYY)" },
  { value: "checkbox", label: "Checkbox (TRUE / FALSE)" },
  { value: "iis", label: "IIS reference (One EMB link)" },
  { value: "url", label: "Web link" },
  { value: "amount", label: "Amount (₱)" },
];

export const SEPARATORS = [
  { value: "line", label: "One under the other" },
  { value: "labels", label: "One under the other, each named" },
  { value: "comma", label: "Comma ( , )" },
  { value: "dash", label: "Dash ( — )" },
  { value: "space", label: "Space" },
  { value: "chips", label: "Checklist, one per line (checkboxes)" },
];

export const ALIGN_OPTIONS = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

/** A column's alignment: its setting, else checkboxes centred, numbers and amounts right, the rest left. */
export const alignOf = (c) => (["left", "center", "right"].includes(c?.align) ? c.align : c?.format === "checkbox" ? "center" : c?.format === "number" || c?.format === "amount" ? "right" : "left");

export const blank = (v) => v == null || String(v).trim() === "";
const pad = (n) => String(n).padStart(2, "0");

/** A day as MM/DD/YYYY: ISO ("2026-01-12"), m/d/yyyy, or an Excel day number. Else null. */
export function formatDay(v) {
  if (blank(v)) return null;
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400 * 1000));
    return `${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCDate())}/${d.getUTCFullYear()}`;
  }
  const s = String(v).trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})(?:T|$)/.exec(s);
  if (m) return `${m[2]}/${m[3]}/${m[1]}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(s);
  if (m) return `${pad(m[1])}/${pad(m[2])}/${m[3].length === 2 ? `20${m[3]}` : m[3]}`;
  return null;
}

/** TRUE / FALSE as Excel's checkbox writes them; null for anything else. */
export const asBool = (v) => (typeof v === "boolean" ? v : /^true$/i.test(String(v ?? "").trim()) ? true : /^false$/i.test(String(v ?? "").trim()) ? false : null);

const IIS_NO = /R\d{1,2}-\d{4}-\d{3,}/gi;
const peso = new Intl.NumberFormat("en-PH", { style: "currency", currency: "PHP" });
const toNumber = (v) => (typeof v === "number" ? v : /\d/.test(String(v)) ? Number(String(v).replace(/[^0-9.-]/g, "")) : NaN);

/** A value as plain text, as it is shown (search, copy, CSV, the formula bar). */
export function formatText(v, format) {
  if (blank(v)) return "";
  if (format === "date") return formatDay(v) || String(v);
  if (format === "checkbox") {
    const b = asBool(v);
    return b === null ? String(v) : b ? "TRUE" : "FALSE";
  }
  if (format === "amount") {
    const n = toNumber(v);
    return Number.isFinite(n) ? peso.format(n) : String(v);
  }
  if (format === "number") {
    const n = toNumber(v);
    return Number.isFinite(n) && typeof v === "number" ? n.toLocaleString("en-US") : String(v);
  }
  return String(v);
}

/** A value as it is shown in a cell. */
export function FormattedValue({ value, format }) {
  if (blank(value)) return null;
  if (format === "checkbox") {
    const b = asBool(value);
    // Green when checked, red when not (datasets.css): a light mark drawn in
    // CSS, not an antd Checkbox — a page shows hundreds of them.
    if (b !== null)
      return (
        <span className={`ds-check ${b ? "ds-check-on" : "ds-check-off"}`} role="img" aria-label={b ? "checked" : "not checked"}>
          {b ? "✓" : ""}
        </span>
      );
  }
  if (format === "iis") {
    const text = String(value);
    const parts = [];
    let last = 0;
    for (const m of text.matchAll(IIS_NO)) {
      if (m.index > last) parts.push(text.slice(last, m.index));
      parts.push(
        <a key={m.index} {...iisLinkProps(m[0])} className="ds-iis">
          {m[0]}
        </a>
      );
      last = m.index + m[0].length;
    }
    if (parts.length) {
      if (last < text.length) parts.push(text.slice(last));
      return <>{parts}</>;
    }
    return text;
  }
  if (format === "url" && /^https?:\/\//i.test(String(value).trim())) {
    const url = String(value).trim();
    let host = url;
    try {
      host = new URL(url).hostname.replace(/^www\./, "");
    } catch {
      /* shown as written */
    }
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="ds-url">
        <LinkOutlined /> {host}
      </a>
    );
  }
  return formatText(value, format);
}

const JOIN = { line: "\n", comma: ", ", dash: " — ", space: " " };
// A part's name in a "labels" merge: its column's label without the notes in brackets
// ("Date report signed (Date forwarded to Focal person) (mm/dd/yyyy)" -> "Date report signed").
const partName = (c) => {
  const label = String(c?.label ?? c?.key ?? "");
  return label.replace(/_/g, " ").replace(/\s*\(.*?\)\s*/g, " ").replace(/\s+/g, " ").trim() || label;
};

// --- the numbering column and the record window's tabs -----------------------

const SERIAL = /^serial[\s_]*(no|number)?\.?$/i;
const NUMBERING = /^(no|#|item|item no|count|seq|sequence)$/i;

/**
 * The column a sheet is numbered by, shown first as "Serial No": the one its
 * settings name, else its serial column, else its running number ("No.");
 * "" when there is none — then the row's place in the sheet.
 */
export function serialOf(sheetSettings, keys = []) {
  const all = keys.length ? keys : (sheetSettings?.columns || []).map((c) => c.key);
  if (sheetSettings && sheetSettings.serial !== undefined && (sheetSettings.serial === "" || all.includes(sheetSettings.serial))) return sheetSettings.serial;
  return all.find((k) => SERIAL.test(String(k).trim())) || all.find((k) => NUMBERING.test(String(k).trim())) || "";
}

// A column's tab when its settings have none (server datasetSettings.groupOf).
const GROUPS = [
  ["Permits and clearances", /\b(ecc|cnc|pto|wwdp|haz|hwg|pco|permit|clearance|certificate|accreditation|licen[cs]e|reference code|decision)\b/i],
  ["Monitoring", /\b(iis|monitor|inspect|inspector|handler|section|unit|routed|signed|schedule|days|survey|status|remarks?|recommend|finding|complian|nov|violation|validated|accomplish|target|report|focal|staff|enmo)\b|date/i],
  ["General information", /\b(name|firm|company|proponent|project|establishment|address|location|barangay|brgy|municipality|city|province|district|region|lgu|contact|lat|long|coordinates|mba|manila bay|waterbody|classification|category|type|psic|industry|zip|area|population)\b/i],
];
export const groupOf = (column) => column?.group || GROUPS.find(([, re]) => re.test(String(column?.key ?? column)))?.[0] || "Other details";

/**
 * A sheet's columns in tabs, for the record window: [{ name, columns }] in the
 * order the tabs first appear among the columns, General information first.
 */
export function columnTabs(columns) {
  const tabs = new Map();
  for (const c of columns) {
    const name = groupOf(c);
    if (!tabs.has(name)) tabs.set(name, []);
    tabs.get(name).push(c);
  }
  const list = [...tabs.entries()].map(([name, cols]) => ({ name, columns: cols }));
  const general = list.findIndex((t) => /^general/i.test(t.name));
  if (general > 0) list.unshift(...list.splice(general, 1));
  return list;
}

/**
 * The columns a sheet shows, in order: each a { key, label, format } or a
 * merge { key, label, merge: { columns: [{ key, label, format }], separator } }
 * at the place of its first column. Hidden columns, and columns merged into
 * another, are not shown on their own.
 */
export function displayColumns(sheetSettings, fallbackColumns = []) {
  const known = sheetSettings?.columns?.length ? sheetSettings.columns : [];
  // A column the settings do not know yet (added since) is shown as it is headed.
  const cols = [...known, ...fallbackColumns.filter((key) => !known.some((c) => c.key === key)).map((key) => ({ key, label: key, format: "text", hidden: false }))];
  const byKey = new Map(cols.map((c) => [c.key, c]));
  const merges = (sheetSettings?.merges || []).filter((m) => m.columns?.length >= 2);
  // The numbering column leads the table as "Serial No", not among the others.
  const serial = serialOf(sheetSettings, cols.map((c) => c.key));
  const inMerge = new Map();
  for (const m of merges) m.columns.forEach((k, i) => inMerge.set(k, { m, first: i === 0 }));
  const out = [];
  for (const c of cols) {
    const at = inMerge.get(c.key);
    if (at) {
      if (at.first) {
        out.push({
          key: `merge:${at.m.id}`,
          label: at.m.label,
          align: at.m.align || "left",
          width: at.m.width || null,
          merge: {
            columns: at.m.columns.map((k) => byKey.get(k) || { key: k, label: k, format: "text" }),
            separator: at.m.separator || "line",
            description: at.m.description || "",
          },
        });
      }
      continue;
    }
    if (!c.hidden && c.key !== serial) out.push(c);
  }
  return out;
}

/**
 * A part's column, popped up as a tag on hover (3 Dec 2026): at once, and over
 * the cell's edge — the browser's own title tip was slow to show and easy to
 * miss. A checkbox says yes or no too.
 */
function PartTip({ column, checked = null, children }) {
  return (
    <Tooltip
      mouseEnterDelay={0.08}
      placement="topLeft"
      classNames={{ root: "ds-part-tip" }}
      title={
        <span className="ds-part-tip__tag">
          {column.label}
          {checked !== null && <b>{checked ? " · yes" : " · no"}</b>}
        </span>
      }
    >
      {children}
    </Tooltip>
  );
}

/**
 * A merged cell. Every part says on hover which column it is (PartTip). One under the
 * other: the first in strong type. As a checklist: one line each, a checkbox
 * (green when checked, red when not) and its column's label in a colour of
 * its own — strong when checked, faded when not — a long label wrapping.
 */
export function MergedValue({ row, merge }) {
  const parts = merge.columns.map((c) => ({ c, v: row?.data?.[c.key] })).filter((p) => !blank(p.v));
  if (!parts.length) return null;
  if (merge.separator === "chips") {
    return (
      <div className="ds-chips">
        {parts.map(({ c, v }) => {
          const b = c.format === "checkbox" ? asBool(v) : null;
          // Each line its own colour, by its place in the merge (datasets.css ds-chip-c0…c7).
          const tone = ` ds-chip-c${merge.columns.findIndex((x) => x.key === c.key) % 8}`;
          return (
            <PartTip key={c.key} column={c} checked={b}>
            <span className={`ds-chip${tone}${b === true ? " is-on" : b === false ? " is-off" : ""}`}>
                {b === null ? (
                  <FormattedValue value={v} format={c.format} />
                ) : (
                  <>
                    <FormattedValue value={v} format="checkbox" />
                    <span className="ds-chip-label">{c.label}</span>
                  </>
                )}
            </span>
            </PartTip>
          );
        })}
      </div>
    );
  }
  // Each line after its column's name, without the notes in brackets:
  // "Date routed to IIS: 01/07/2026" (dates and the days between them).
  if (merge.separator === "labels") {
    return (
      <div className="ds-merged ds-merged-labels">
        {parts.map((p) => (
          <PartTip key={p.c.key} column={p.c}>
            <div className="ds-merged-labelled">
              <span className="ds-merged-name">{partName(p.c)}:</span> <FormattedValue value={p.v} format={p.c.format} />
            </div>
          </PartTip>
        ))}
      </div>
    );
  }
  if (merge.separator === "line") {
    return (
      <div className="ds-merged">
        {parts.map((p, i) => (
          <PartTip key={p.c.key} column={p.c}>
            <div className={i === 0 ? "ds-merged-lead" : "ds-merged-rest"}>
              <FormattedValue value={p.v} format={p.c.format} />
            </div>
          </PartTip>
        ))}
      </div>
    );
  }
  const join = JOIN[merge.separator] || " ";
  return parts.map((p, i) => (
    <span key={p.c.key}>
      {i > 0 && join}
      <PartTip column={p.c}>
        <span className="ds-merged-part">{formatText(p.v, p.c.format)}</span>
      </PartTip>
    </span>
  ));
}

/** A merged cell as text (search, copy, its tooltip): checkboxes as ✔ / ✘ with their label. */
export const mergedText = (row, merge) =>
  merge.columns
    .map((c) => {
      const v = row?.data?.[c.key];
      if (c.format === "checkbox" && asBool(v) !== null) return `${asBool(v) ? "✔" : "✘"} ${c.label}`;
      const text = formatText(v, c.format);
      return text && merge.separator === "labels" ? `${partName(c)}: ${text}` : text;
    })
    .filter(Boolean)
    .join(["line", "labels", "chips"].includes(merge.separator) ? " — " : JOIN[merge.separator] || " ");

/** A merged column's heading: its name, and on hover what it holds and from which columns. */
export function MergedHeading({ merge, label }) {
  const what = (
    <div className="ds-merge-help">
      {merge.description && <div>{merge.description}</div>}
      <div className="ds-merge-help-cols">
        Merged from: {merge.columns.map((c) => c.label).join(", ")}
      </div>
    </div>
  );
  return (
    <Tooltip title={what}>
      <span className="ds-merge-heading">
        {label} <InfoCircleOutlined className="ds-merge-info" />
      </span>
    </Tooltip>
  );
}

/** A sheet's settings by its name, from a dataset's settings. */
export const sheetSettingsOf = (settings, sheet) => settings?.sheets?.find((s) => s.name === sheet) || null;

/** The sheets a table shows, with their tab names ({ name, label, rows }). */
export function visibleSheets(dataset) {
  const bySheet = new Map((dataset?.settings?.sheets || []).map((s) => [s.name, s]));
  return (dataset?.sheets || [])
    .filter((s) => !bySheet.get(s.name)?.hidden)
    .map((s) => ({ ...s, label: bySheet.get(s.name)?.label || s.name }));
}
