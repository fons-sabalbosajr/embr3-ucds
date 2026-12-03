import { Tag, Tooltip, Typography } from "antd";
import { FolderOpenOutlined, LinkOutlined } from "@ant-design/icons";
import { iisLinkProps } from "../../shared/iisLink";
import { driveLinkProps } from "./driveAccess";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// How the Legal Docket shows a case's values: days as MM/DD/YYYY, the docket
// number as the link to its Google Drive folder, IIS numbers to the One EMB
// tracker, the violations as tags, the status in its colour.
// ---------------------------------------------------------------------------

export const LEGAL_ACCENT = "#9254de";

export const blank = (v) => v == null || String(v).trim() === "";

/** YYYY-MM-DD as MM/DD/YYYY; anything else as written. */
export const showDay = (v) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ""));
  return m ? `${m[2]}/${m[3]}/${m[1]}` : String(v || "");
};

/** The colour of a status, by what it means for the case. */
export function statusColor(status) {
  const s = String(status || "").toUpperCase();
  if (!s) return "default";
  if (/REMOVED|FINAL AND EXECUTORY|PAB RESOLUTION/.test(s)) return "default";
  if (/CEASE AND DESIST|CLOSURE|FINAL NOTICE|SHOW CAUSE/.test(s)) return "red";
  if (/ORDER ISSUED|RESOLUTION ISSUED|ORDER RELEASED/.test(s)) return "green";
  if (/PAYMENT/.test(s)) return "gold";
  if (/PAB/.test(s)) return "magenta";
  if (/TECHNICAL CONFERENCE|POSITION PAPER/.test(s)) return "blue";
  if (/COMPLIANCE MONITORING/.test(s)) return "cyan";
  return "purple";
}

/** The amounts in a cell ("₱10,000.00 ₱25,937.42") as numbers, as the server reads them. */
export function amountsIn(v) {
  const out = [];
  for (const m of String(v ?? "").matchAll(/(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g)) {
    const n = Number(m[1].replace(/,/g, ""));
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}
export const peso = (n) => `₱${Number(n || 0).toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Working days from the day after `day` to today (the workbook's NETWORKDAYS), as the server counts them. */
export function workingDaysSince(day, holidays = []) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day || ""));
  if (!m) return null;
  const off = new Set(holidays);
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  const t = new Date();
  const end = Date.UTC(t.getFullYear(), t.getMonth(), t.getDate());
  let n = 0;
  for (d.setUTCDate(d.getUTCDate() + 1); d.getTime() <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6 && !off.has(d.toISOString().slice(0, 10))) n += 1;
  }
  return n;
}

/** A value as plain text (search, copy, sort). */
export function valueText(field, row) {
  const v = row?.[field.key];
  if (field.type === "date") return showDay(v);
  if (field.type === "computed") return row?.daysProcessed == null ? "" : String(row.daysProcessed);
  return blank(v) ? "" : String(v);
}

/** The docket number, opening the case's folder on Google Drive when it has one. */
export function DocketLink({ row, strong = true }) {
  if (!row?.docketNo) return <Text type="secondary">no number</Text>;
  const label = <span className={`lg-docket${strong ? " is-strong" : ""}`}>{row.docketNo}</span>;
  if (!row.driveUrl) return <Tooltip title="No Google Drive folder linked yet">{label}</Tooltip>;
  return (
    <Tooltip title="Open the case folder on Google Drive">
      <a {...driveLinkProps(row.driveUrl)}>
        <FolderOpenOutlined /> {label}
      </a>
    </Tooltip>
  );
}

/** A value as a table cell or a record line shows it. */
export function FieldValue({ field, row, holidays }) {
  const v = row?.[field.key];
  if (field.type === "docket") return <DocketLink row={row} />;
  if (field.type === "computed") {
    const n = row?.daysProcessed ?? workingDaysSince(row?.dateDocketed, holidays);
    return n == null ? <Text type="secondary">—</Text> : <span className="lg-days">{n.toLocaleString("en-US")}</span>;
  }
  if (blank(v)) return <Text type="secondary">—</Text>;
  if (field.key === "status") return <Tag color={statusColor(v)} className="lg-status">{v}</Tag>;
  if (field.type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(v) ? showDay(v) : <Tooltip title="Not a date VERA can read"><Text type="warning">{v}</Text></Tooltip>;
  if (field.type === "multi") {
    return (
      <span className="lg-tags">
        {String(v)
          .split(/\s*,\s*/)
          .filter(Boolean)
          .map((x) => (
            <Tag key={x} bordered={false} className="lg-violation">
              {x}
            </Tag>
          ))}
      </span>
    );
  }
  if (field.iis) {
    return (
      <a {...iisLinkProps(v)} className="lg-mono">
        {v}
      </a>
    );
  }
  if (field.type === "link") {
    return (
      <a {...driveLinkProps(v)}>
        <LinkOutlined /> Open
      </a>
    );
  }
  if (field.type === "amount") {
    const list = amountsIn(v);
    return list.length > 1 ? (
      <Tooltip title={list.map(peso).join(" + ")}>
        <span>{peso(list.reduce((a, n) => a + n, 0))}</span> <Text type="secondary">({list.length})</Text>
      </Tooltip>
    ) : list.length ? (
      peso(list[0])
    ) : (
      String(v)
    );
  }
  if (field.key === "pabCaseNo" || field.key === "payOr" || field.type === "coord") return <span className="lg-mono">{v}</span>;
  return <span style={{ whiteSpace: field.type === "longtext" ? "pre-wrap" : undefined }}>{v}</span>;
}

/**
 * A merged column's cell (server schema.js MERGES): the fields read together,
 * one under the other (the first in bold), each after its short name, or
 * joined with a comma. Every part pops up its full name as a tag on hover.
 */
export function MergedCell({ merge, row, field, holidays }) {
  const parts = merge.fields
    .map((k) => field[k])
    .filter(Boolean)
    .filter((f) => (f.type === "computed" ? row?.dateDocketed : !blank(row?.[f.key])));
  if (!parts.length) return <Text type="secondary">—</Text>;
  const tip = (f, node) => (
    <Tooltip key={f.key} title={<span className="lg-part-tip__tag">{f.label}</span>} classNames={{ root: "lg-part-tip" }} mouseEnterDelay={0.08} placement="topLeft">
      {node}
    </Tooltip>
  );
  if (merge.style === "comma") {
    return (
      <span className="lg-merged lg-mono">
        {parts.map((f, i) => tip(f, <span>{i > 0 && ", "}{row[f.key]}</span>))}
      </span>
    );
  }
  return (
    <div className={`lg-merged lg-merged--${merge.style}`}>
      {parts.map((f, i) =>
        tip(
          f,
          <div className={merge.style === "line" ? (i === 0 ? "lg-merged__lead" : "lg-merged__rest") : "lg-merged__line"}>
            {merge.style === "labels" && <span className="lg-merged__name">{f.short}:</span>} <FieldValue field={f} row={row} holidays={holidays} />
          </div>
        )
      )}
    </div>
  );
}
