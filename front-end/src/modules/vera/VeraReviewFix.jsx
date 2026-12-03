import { useEffect, useMemo, useState } from "react";
import { Alert, AutoComplete, Button, Descriptions, Empty, Input, Modal, Space, Spin, Table, Tag, Tooltip, Typography } from "antd";
import { AimOutlined, CheckOutlined, EditOutlined, EnvironmentOutlined, ExportOutlined, SaveOutlined, SwapOutlined } from "@ant-design/icons";
import { fetchRecordDetailsBySortKey, updateUcdsDataBySortKey } from "../../api/provinceService";
import { geocodeAddress } from "../ucds/ucdsService";
import { FullDate } from "../ucds/province/tabpanes/DateInputs";
import { isRawLayout, NOV_RECOMMENDATION } from "../ucds/province/tabpanes/registerLayout";
import Municipality from "../../components/Autocomplete/Municipalities";
import { message } from "../../shared/feedback";
import { VeraFlame } from "./VeraMark";
import "./vera.css";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// VERA's check › For you to review › Fix (3 Dec 2026).
//
// Not the firm's whole record: only what the finding is about, so the fix is
// made where VERA saw the problem.
//
//   missing title or city      the title, or the city of the firm's province
//   coordinates outside        latitude and longitude, checked against Region
//                              III as they are typed; swapped back, or found
//                              from the address
//   permit findings            that permit's number, dates and NOV column
//   the same permit on several the firms side by side, each ECC/CNC editable
//
// Saved through the register's own update (bulk-update): the province edit
// rights, the transaction log and the history apply as on the province
// screens. "Open full record" still opens the whole record.
// ---------------------------------------------------------------------------

const SEVERITY_COLOR = { high: "red", medium: "gold", low: "default" };
const SEVERITY_LABEL = { high: "Serious", medium: "To watch", low: "Entry" };
// Region III (services/registerCheck.js on the server).
const REGION = { lat: [14.3, 16.7], long: [119.5, 122.4] };

// The register's columns per permit (services/vera/permitAnalysis.js KINDS).
// `status`: the NOV recommendation column, kept from 2026 (the RAW layout).
const PERMITS = {
  ecc: { label: "ECC/CNC", code: "ecc_cnc", issued: "date_approved", status: "pd1586" },
  pto: { label: "Permit to Operate (air)", code: "pto_code", issued: "pto_issued", expires: "pto_expiration", status: "ra8749" },
  wwdp: { label: "Wastewater Discharge Permit", code: "wwdp_code", issued: "wwdp_issued", expires: "wwdp_expiration", status: "ra9275" },
  hw: { label: "Hazardous Waste Generator ID", code: "haz_id", issued: "haz_issued", status: "ra6969" },
  pco: { label: "PCO accreditation", code: "pco_no", expires: "pco_validity", name: "pco_name" },
  chem: { label: "Chemical permit", code: "chemical_permit", issued: "chem_permit_issued", expires: "chem_permit_exp" },
  importer: { label: "Importer clearance", code: "importer_clearance", issued: "importer_clearance_issued", expires: "importer_clearance_exp" },
  tsd: { label: "TSD facility registration", code: "tsd_ref_no", issued: "tsd_issued", expires: "tsd_expiration" },
  trc: { label: "Transporter registration (TRC)", code: "tp_trc_ref_no", issued: "tp_trc_issued", expires: "tp_trc_expiration" },
};
// A report made before the samples named their permit: by its label.
const kindOf = (sample) => sample.kind || Object.keys(PERMITS).find((k) => PERMITS[k].label === sample.permit) || null;

// Which of the permit's fields each finding asks for.
const PERMIT_FIELDS = {
  "permit-missing": ["code", "issued", "expires"],
  expired: ["code", "issued", "expires"],
  "permit-expiring": ["code", "issued", "expires"],
  "permit-noncompliant": ["status"],
  "permit-entries": ["code", "issued", "expires", "status", "name"],
};
const FIELD_LABEL = { code: "Number", issued: "Date issued", expires: "Valid until", status: "NOV recommendation", name: "Name" };
const DATE_FIELDS = new Set(["issued", "expires"]);

// What the dialog says it is fixing, per group.
const TITLE = {
  missing: "Fill in the missing details",
  "outside-region": "Correct the coordinates",
  "permit-missing": "Encode the missing permit",
  expired: "Update the renewed permit",
  "permit-expiring": "Update the permit's validity",
  "permit-noncompliant": "Review the NOV recommendation",
  "permit-entries": "Correct the permit entry",
  "duplicate-permits": "Settle whose permit it is",
  "same-firm-twice": "Settle the repeated firm",
};

const text = (v) => (v == null ? "" : String(v));
const blank = (v) => !text(v).trim() || /^(n\/?a|-+|none|null|tba|tbd)$/i.test(text(v).trim());
const num = (v) => {
  const n = parseFloat(text(v).replace(/[^0-9.-]/g, ""));
  return Number.isFinite(n) ? n : null;
};
const inRange = (v, [lo, hi]) => v != null && v >= lo && v <= hi;
const province = (v) => text(v).replace(/_/g, " ");
// "NUEVA ECIJA" / "Nueva_Ecija" -> "nuevaEcija": the account's province edit key.
const provinceKey = (v) =>
  province(v)
    .toLowerCase()
    .trim()
    .replace(/\s+(\w)/g, (_, c) => c.toUpperCase());
const serialsOf = (sortKey) => text(sortKey).split(/\s*,\s*/).filter(Boolean);
const addressOf = (r) => [r?.street, r?.brgy || r?.barangay, r?.city, r?.province].filter((x) => !blank(x)).map(province).join(", ");

/** A date field: a day picked, or — when the cell holds several entries — the text as it is. */
function DateField({ value, onChange }) {
  if (/[,;]/.test(text(value))) {
    return <Input value={value} onChange={(e) => onChange(e.target.value)} placeholder="mm/dd/yyyy, one per entry" />;
  }
  return <FullDate value={value} onChange={onChange} />;
}

/** One field: its label, what the register has now, and the box to correct it. */
function FieldRow({ label, now, children, hint }) {
  return (
    <div className="vera-fix-field">
      <div className="vera-fix-field__label">
        <Text strong>{label}</Text>
        <Text type="secondary" className="vera-fix-field__now">
          Now: {blank(now) ? <em>empty</em> : text(now)}
        </Text>
      </div>
      {children}
      {hint && <div className="vera-fix-field__hint">{hint}</div>}
    </div>
  );
}

const VeraReviewFix = ({ fix, me, onClose, onSaved, onOpenFull }) => {
  const groupKey = fix?.groupKey;
  const sample = fix?.sample || {};
  const serials = useMemo(() => serialsOf(sample.sort_key), [sample.sort_key]);
  const [records, setRecords] = useState(null); // { [serial]: record }
  const [loadError, setLoadError] = useState(null);
  const [changes, setChanges] = useState({}); // { [serial]: { field: value } }
  const [saving, setSaving] = useState(false);
  const [locating, setLocating] = useState(false);
  const [located, setLocated] = useState(null);

  // The firms the finding names, read in full.
  useEffect(() => {
    if (!fix) return undefined;
    let live = true;
    setRecords(null);
    setLoadError(null);
    setChanges({});
    setLocated(null);
    Promise.all(serials.map((s) => fetchRecordDetailsBySortKey(s).then((r) => [s, Array.isArray(r) ? r[0] : r])))
      .then((pairs) => live && setRecords(Object.fromEntries(pairs.filter(([, r]) => r))))
      .catch((e) => live && setLoadError(e?.response?.data?.message || "The firm could not be read from the register."));
    return () => {
      live = false;
    };
  }, [fix, serials]);

  const first = records?.[serials[0]] || null;
  const valueOf = (serial, field) => (changes[serial] && field in changes[serial] ? changes[serial][field] : records?.[serial]?.[field]);
  const set = (serial, field, value) => setChanges((c) => ({ ...c, [serial]: { ...(c[serial] || {}), [field]: value } }));
  const canEdit = (r) => r && me?.provinceStringPermissions?.[provinceKey(r.province)] === "readWrite";

  // Only what differs from the register, per firm.
  const changed = useMemo(() => {
    const out = {};
    for (const [serial, fields] of Object.entries(changes)) {
      const r = records?.[serial];
      if (!r) continue;
      const diff = Object.fromEntries(Object.entries(fields).filter(([f, v]) => text(v).trim() !== text(r[f]).trim()));
      if (Object.keys(diff).length) out[serial] = diff;
    }
    return out;
  }, [changes, records]);
  const dirty = Object.keys(changed).length > 0;
  const blocked = Object.keys(changed).filter((s) => !canEdit(records[s]));

  const save = async () => {
    setSaving(true);
    try {
      const by = me?.username || "Unknown User";
      const updates = Object.entries(changed).map(([serial, diff]) => ({ sort_key: serial, id_no: records[serial].id_no, changes: { ...diff, updated_by: by } }));
      await updateUcdsDataBySortKey(serials[0], { updates });
      message.success(`Saved: ${updates.length} firm${updates.length === 1 ? "" : "s"} updated. Run the check again to confirm.`);
      onSaved?.(sample.sort_key);
    } catch (e) {
      message.error(e?.response?.data?.error || e?.response?.data?.message || "The fix could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  // ── The finding itself, as VERA wrote it ──────────────────────────────────
  const finding = (
    <Alert
      type={sample.severity === "high" ? "error" : sample.severity === "medium" ? "warning" : "info"}
      showIcon
      icon={<VeraFlame size={18} label="VERA" />}
      message={
        <Space size={6} wrap>
          {sample.severity && <Tag color={SEVERITY_COLOR[sample.severity]}>{SEVERITY_LABEL[sample.severity]}</Tag>}
          {sample.permit && <Tag>{sample.permit}</Tag>}
          <Text style={{ whiteSpace: "pre-wrap" }}>{fix?.group?.label ? `${fix.group.label}: ` : ""}{sample.detail}</Text>
        </Space>
      }
      description={
        <Space direction="vertical" size={2}>
          {fix?.group?.hint && <Text type="secondary">{fix.group.hint}</Text>}
          {sample.law && <Text type="secondary" style={{ fontSize: 12 }}>Law: {sample.law}</Text>}
        </Space>
      }
    />
  );

  const firm = first && (
    <Descriptions size="small" column={2} bordered className="vera-fix-firm">
      <Descriptions.Item label="Serial"><Text code>{first.sort_key}</Text></Descriptions.Item>
      <Descriptions.Item label="Province">{province(first.province) || "—"}</Descriptions.Item>
      <Descriptions.Item label="Firm" span={2}>{first.title || first.name || <Text type="secondary">no title</Text>}</Descriptions.Item>
      <Descriptions.Item label="Address" span={2}>{addressOf(first) || "—"}</Descriptions.Item>
    </Descriptions>
  );

  // ── Each problem's own form ───────────────────────────────────────────────
  let form = null;
  const s0 = serials[0];

  if (groupKey === "missing" && first) {
    const gaps = text(sample.detail).split(/\s*,\s*/);
    form = (
      <>
        {gaps.includes("title") && (
          <>
            <FieldRow label="Project title" now={first.title}>
              <Input.TextArea autoSize={{ minRows: 1, maxRows: 3 }} value={text(valueOf(s0, "title"))} onChange={(e) => set(s0, "title", e.target.value)} placeholder="The title on the permit or the last inspection report" />
            </FieldRow>
            <FieldRow label="Proponent name" now={first.name} hint="Either fills the gap; the title is the one the register shows.">
              <Input value={text(valueOf(s0, "name"))} onChange={(e) => set(s0, "name", e.target.value)} placeholder="Name of the proponent" />
            </FieldRow>
          </>
        )}
        {gaps.includes("city") && (
          <FieldRow label="City / municipality" now={first.city} hint={first.province ? `The towns of ${province(first.province)}.` : "The firm has no province: correct it on the full record."}>
            <Municipality value={valueOf(s0, "city")} selectedProvince={first.province} disabled={!first.province} onChange={(v) => set(s0, "city", v)} />
          </FieldRow>
        )}
      </>
    );
  } else if (groupKey === "outside-region" && first) {
    const lat = num(valueOf(s0, "lat"));
    const long = num(valueOf(s0, "long"));
    const has = lat != null && long != null;
    const inside = has && inRange(lat, REGION.lat) && inRange(long, REGION.long);
    const swappedFits = has && inRange(long, REGION.lat) && inRange(lat, REGION.long);
    const locate = async () => {
      setLocating(true);
      try {
        const r = await geocodeAddress({ street: first.street, barangay: first.brgy || first.barangay, city: first.city, province: first.province });
        if (!r) setLocated({ error: "The address was not found on the map. Enter the coordinates by hand." });
        else {
          set(s0, "lat", String(r.lat));
          set(s0, "long", String(r.lng));
          setLocated(r);
        }
      } catch (e) {
        setLocated({ error: e?.response?.data?.message || "The map service could not be reached." });
      } finally {
        setLocating(false);
      }
    };
    form = (
      <>
        <div className="vera-fix-pair">
          <FieldRow label="Latitude" now={first.lat} hint={`Region III: ${REGION.lat[0]} to ${REGION.lat[1]}`}>
            <Input value={text(valueOf(s0, "lat"))} onChange={(e) => set(s0, "lat", e.target.value.trim())} placeholder="e.g. 15.0794" />
          </FieldRow>
          <FieldRow label="Longitude" now={first.long} hint={`Region III: ${REGION.long[0]} to ${REGION.long[1]}`}>
            <Input value={text(valueOf(s0, "long"))} onChange={(e) => set(s0, "long", e.target.value.trim())} placeholder="e.g. 120.6200" />
          </FieldRow>
        </div>
        <Space wrap>
          {has ? (
            <Tag color={inside ? "green" : "red"} icon={inside ? <CheckOutlined /> : <EnvironmentOutlined />}>
              {inside ? "Inside Region III" : "Still outside Region III"}
            </Tag>
          ) : (
            <Tag>Enter both</Tag>
          )}
          {swappedFits && (
            <Button size="small" icon={<SwapOutlined />} onClick={() => { set(s0, "lat", String(valueOf(s0, "long"))); set(s0, "long", String(valueOf(s0, "lat"))); }}>
              Swap — they fit the other way round
            </Button>
          )}
          <Tooltip title={addressOf(first) ? `Find ${addressOf(first)} on the map` : "The firm has no address to look up"}>
            <Button size="small" icon={<AimOutlined />} loading={locating} disabled={!first.city && !(first.brgy || first.barangay)} onClick={locate}>
              Locate from address
            </Button>
          </Tooltip>
          {has && (
            <a href={`https://www.openstreetmap.org/?mlat=${lat}&mlon=${long}#map=16/${lat}/${long}`} target="_blank" rel="noreferrer">
              <ExportOutlined /> See the point on a map
            </a>
          )}
        </Space>
        {located?.error && <Alert type="warning" showIcon message={located.error} />}
        {located && !located.error && <Text type="secondary">Found from the address{located.label ? `: ${located.label}` : ""}{located.precision ? ` (to the ${located.precision})` : ""}. Check it before saving.</Text>}
      </>
    );
  } else if (PERMIT_FIELDS[groupKey] && first) {
    const kind = PERMITS[kindOf(sample)];
    if (!kind) {
      form = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="VERA did not name the permit. Open the full record to correct it." />;
    } else {
      const raw = isRawLayout(first);
      const fields = PERMIT_FIELDS[groupKey].filter((f) => kind[f] && (f !== "status" || raw));
      form = (
        <>
          <Text type="secondary">{kind.label} — the register&rsquo;s columns for it:</Text>
          {fields.map((f) => {
            const col = kind[f];
            const label = f === "expires" && col === "pco_validity" ? (raw ? "Validity (yyyy-yyyy)" : "Validity") : FIELD_LABEL[f];
            let box;
            if (f === "status") {
              box = <AutoComplete allowClear options={NOV_RECOMMENDATION.map((value) => ({ value }))} value={text(valueOf(s0, col))} onChange={(v) => set(s0, col, v ?? "")} placeholder="Compliant or Non-Compliant" style={{ width: "100%" }} />;
            } else if (DATE_FIELDS.has(f) && !(col === "pco_validity" && raw)) {
              box = <DateField value={valueOf(s0, col)} onChange={(v) => set(s0, col, v)} />;
            } else {
              box = <Input value={text(valueOf(s0, col))} onChange={(e) => set(s0, col, e.target.value.replace(/\s*\n\s*/g, " "))} placeholder="Not encoded" style={f === "code" ? { fontFamily: "monospace" } : undefined} />;
            }
            return (
              <FieldRow key={col} label={label} now={first[col]} hint={f === "code" ? "Several numbers: separate them with a comma." : undefined}>
                {box}
              </FieldRow>
            );
          })}
          {groupKey === "permit-noncompliant" && (
            <Text type="secondary">
              The NOV itself is for the Legal Services Unit; change the recommendation here only if it was encoded wrongly.
            </Text>
          )}
        </>
      );
    }
  } else if ((groupKey === "duplicate-permits" || groupKey === "same-firm-twice") && records) {
    const rows = serials.map((s) => records[s]).filter(Boolean);
    form = (
      <>
        <Paragraph type="secondary" style={{ margin: 0 }}>
          {groupKey === "duplicate-permits"
            ? "One permit number belongs to one firm. Correct the ECC/CNC of the firms it is not theirs — from the permit on file or ERMS."
            : "The same project title holds the same permit on these rows. If one is a copy, correct or clear its ECC/CNC here, then delist it from the full record."}
        </Paragraph>
        <Table
          size="small"
          rowKey="sort_key"
          pagination={false}
          dataSource={rows}
          columns={[
            { title: "Serial", dataIndex: "sort_key", width: 120, render: (v) => <Text code>{v}</Text> },
            { title: "Firm", key: "firm", render: (_, r) => <Space direction="vertical" size={0}><Text strong>{r.title || r.name}</Text><Text type="secondary" style={{ fontSize: 12 }}>{addressOf(r)}</Text></Space> },
            { title: "Process", dataIndex: "permit_process", width: 110, render: (v) => v || "—" },
            {
              title: "ECC/CNC",
              key: "ecc",
              width: 240,
              render: (_, r) => (
                <Input
                  size="small"
                  value={text(valueOf(r.sort_key, "ecc_cnc"))}
                  disabled={!canEdit(r)}
                  onChange={(e) => set(r.sort_key, "ecc_cnc", e.target.value)}
                  style={{ fontFamily: "monospace", ...(text(valueOf(r.sort_key, "ecc_cnc")) !== text(r.ecc_cnc) ? { borderColor: "#389e0d" } : null) }}
                />
              ),
            },
            {
              title: "",
              key: "open",
              width: 60,
              render: (_, r) => (
                <Tooltip title="Open the full record">
                  <Button size="small" type="text" icon={<ExportOutlined />} onClick={() => onOpenFull?.(r.sort_key, "3")} />
                </Tooltip>
              ),
            },
          ]}
        />
      </>
    );
  } else if (records) {
    form = <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This finding has no quick fix. Open the full record to correct it." />;
  }

  const single = serials.length === 1;
  return (
    <Modal
      open={Boolean(fix)}
      onCancel={onClose}
      width={single ? 720 : 960}
      destroyOnHidden
      title={
        <Space>
          <EditOutlined />
          {TITLE[groupKey] || "Fix"}
          {single && <Text type="secondary" style={{ fontWeight: 400 }}>{s0}</Text>}
        </Space>
      }
      footer={
        <Space style={{ width: "100%", justifyContent: "space-between" }}>
          {single ? (
            <Button icon={<ExportOutlined />} onClick={() => onOpenFull?.(s0, groupKey === "missing" || groupKey === "outside-region" ? "1" : "3")}>
              Open full record
            </Button>
          ) : (
            <span />
          )}
          <Space>
            <Button onClick={onClose}>Cancel</Button>
            <Tooltip title={blocked.length ? `You may view ${blocked.map((s) => province(records[s].province)).join(", ")} but not change it.` : !dirty ? "Nothing changed yet" : ""}>
              <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty || blocked.length > 0} onClick={save}>
                Save fix
              </Button>
            </Tooltip>
          </Space>
        </Space>
      }
    >
      {loadError ? (
        <Alert type="error" showIcon message={loadError} />
      ) : !records ? (
        <div style={{ display: "grid", placeItems: "center", minHeight: 160 }}>
          <Spin />
        </div>
      ) : !Object.keys(records).length ? (
        <Alert type="warning" showIcon message={`${sample.sort_key} is no longer in this year's register.`} />
      ) : (
        <Space direction="vertical" size="middle" style={{ width: "100%" }} className="vera-fix">
          {finding}
          {single && firm}
          {single && first && !canEdit(first) && <Alert type="info" showIcon message={`You may view ${province(first.province) || "this province"} but not change it. Ask the administrator for edit access.`} />}
          {form}
        </Space>
      )}
    </Modal>
  );
};

export default VeraReviewFix;
