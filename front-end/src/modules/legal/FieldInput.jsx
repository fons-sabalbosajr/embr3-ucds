import { useEffect, useMemo, useRef, useState } from "react";
import { AutoComplete, Button, DatePicker, Input, Select, Space, Tag, Tooltip, Typography } from "antd";
import { DatabaseOutlined, ExportOutlined, FileSearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { suggest } from "./legalService";
import { amountsIn, peso } from "./legalFormat";
import { addressOf, barangaysIn, pointOf } from "./builtIn";
import { openDrive } from "./driveAccess";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// One field of a case, as its kind asks (server schema.js `type`):
//
//   text      typed; with `suggest`, the values already in the docket come up
//             as it is typed — the company also from the Universe Central DB
//             register, and choosing one fills in its address, municipality,
//             coordinates and business (onFill)
//   select    the settings' list (the province's for municipality and case
//             handler); with `free`, a value outside it may be typed
//   multi     several of the list, comma separated as the workbook writes them
//   date      a day picked (kept as YYYY-MM-DD); a cell holding text shows it
//   time      the conference times, or one typed
//   amount    the amounts paid, with their total
//   link      a Google Drive link, opened beside it
// ---------------------------------------------------------------------------

const useDebounced = (value, ms) => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

/** A text field that suggests what the docket (and, for the company, the register) already holds. */
function SuggestText({ field, value, onChange, onFill, year, province, placeholder, status, builtIn = null }) {
  const [typed, setTyped] = useState("");
  const q = useDebounced(typed, 280);
  const [items, setItems] = useState([]);
  const asked = useRef("");
  useEffect(() => {
    if (!year || q.length < (field.key === "company" ? 2 : 1) || asked.current === q) return;
    asked.current = q;
    let live = true;
    suggest(year, field.key, q, province)
      .then((list) => live && setItems(list))
      .catch(() => live && setItems([]));
    return () => {
      live = false;
    };
  }, [q, year, province, field.key]);
  // The built-in list (the PSIC industry classes for the nature of business), after the docket's own values.
  const typedLower = typed.trim().toLowerCase();
  const fromList = builtIn && typedLower ? builtIn.filter((x) => x.toLowerCase().includes(typedLower) && !items.some((it) => String(it.value).toLowerCase() === x.toLowerCase())).slice(0, 10) : [];
  const options = [...items.map((it, i) => ({
    key: `${it.source}-${i}`,
    value: it.value,
    item: it,
    label: (
      <div className="lg-suggest">
        <span className="lg-suggest__value">{it.value}</span>
        {it.source === "register" ? (
          <Tag color="green" bordered={false} icon={<DatabaseOutlined />}>
            Register {it.serial}
          </Tag>
        ) : it.count > 1 ? (
          <Text type="secondary" style={{ fontSize: 11 }}>{it.count} cases</Text>
        ) : null}
        {it.fill?.address && <div className="lg-suggest__sub">{it.fill.address}</div>}
      </div>
    ),
  })), ...fromList.map((x) => ({ key: `list-${x}`, value: x, label: <div className="lg-suggest"><span className="lg-suggest__value">{x}</span><Tag bordered={false}>PSIC list</Tag></div> }))];
  return (
    <AutoComplete
      value={value}
      options={options}
      status={status}
      onSearch={setTyped}
      onChange={(v) => onChange(v ?? "")}
      onSelect={(v, opt) => {
        onChange(v);
        if (opt?.item?.fill && onFill) onFill(opt.item.fill, opt.item);
      }}
      style={{ width: "100%" }}
      popupMatchSelectWidth={field.key === "company" ? 520 : true}
    >
      <Input placeholder={placeholder} allowClear />
    </AutoComplete>
  );
}

/** A date field: picked as a day, kept as YYYY-MM-DD. A value that is no day is shown, and replaced by picking. */
function DayInput({ value, onChange, status }) {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? dayjs(value) : null;
  const unread = !day && String(value || "").trim();
  return (
    <Space.Compact style={{ width: "100%" }}>
      <DatePicker
        value={day}
        format="MM/DD/YYYY"
        allowClear
        status={unread ? "warning" : status}
        placeholder={unread ? `"${unread}" — pick the day` : "mm/dd/yyyy"}
        onChange={(d) => onChange(d ? d.format("YYYY-MM-DD") : "")}
        style={{ width: "100%" }}
      />
      <Tooltip title="Today">
        <Button onClick={() => onChange(dayjs().format("YYYY-MM-DD"))}>Today</Button>
      </Tooltip>
    </Space.Compact>
  );
}

export default function FieldInput({ field, value, onChange, onFill, choices = [], year, province, status }) {
  const v = value ?? "";
  const listOptions = useMemo(() => [...new Set([...choices, ...(v && field.type === "select" ? [v] : [])])].map((x) => ({ value: x, label: x })), [choices, v, field.type]);

  if (field.type === "docket" || field.type === "computed") return <Input value={v} disabled />;
  if (field.type === "date") return <DayInput value={v} onChange={onChange} status={status} />;
  if (field.type === "longtext") return <Input.TextArea value={v} onChange={(e) => onChange(e.target.value)} autoSize={{ minRows: 2, maxRows: 6 }} status={status} />;
  if (field.type === "multi") {
    const selected = String(v).split(/\s*,\s*/).filter(Boolean);
    return (
      <Select
        mode="tags"
        value={selected}
        status={status}
        options={[...new Set([...choices, ...selected])].map((x) => ({ value: x, label: x }))}
        onChange={(list) => onChange(list.map((x) => String(x).trim()).filter(Boolean).join(", "))}
        tokenSeparators={[","]}
        placeholder="None — choose, or type and press Enter"
        style={{ width: "100%" }}
        allowClear
      />
    );
  }
  if (field.type === "select" || field.type === "time") {
    if (field.free) {
      return (
        <AutoComplete
          value={v}
          options={listOptions}
          status={status}
          onChange={(x) => onChange(x ?? "")}
          filterOption={(input, opt) => String(opt?.value || "").toLowerCase().includes(String(input).toLowerCase())}
          style={{ width: "100%" }}
          allowClear
        >
          <Input placeholder={choices.length ? "Choose, or type" : "Type"} />
        </AutoComplete>
      );
    }
    return <Select value={v || undefined} options={listOptions} onChange={(x) => onChange(x ?? "")} allowClear showSearch status={status} style={{ width: "100%" }} />;
  }
  if (field.type === "link") {
    return (
      <Space.Compact style={{ width: "100%" }}>
        <Input value={v} onChange={(e) => onChange(e.target.value.trim())} placeholder="https://drive.google.com/drive/folders/…" status={status} allowClear />
        <Button icon={<ExportOutlined />} onClick={() => openDrive(v)} disabled={!/^https:\/\//.test(v)}>
          Open
        </Button>
      </Space.Compact>
    );
  }
  if (field.type === "amount") {
    const list = amountsIn(v);
    return (
      <Space direction="vertical" size={2} style={{ width: "100%" }}>
        <Input value={v} onChange={(e) => onChange(e.target.value)} placeholder="₱25,000.00 — several: one after the other" status={status} />
        {list.length > 0 && (
          <Text type="secondary" style={{ fontSize: 12 }}>
            {list.length > 1 ? `${list.map(peso).join(" + ")} = ` : ""}
            <b>{peso(list.reduce((a, n) => a + n, 0))}</b>
          </Text>
        )}
      </Space>
    );
  }
  if (field.suggest || field.key === "company") {
    return <SuggestText field={field} value={v} onChange={onChange} onFill={onFill} year={year} province={province} status={status} placeholder={field.key === "company" ? "Type the firm's name — the docket and the register are searched" : undefined} />;
  }
  const iisLike = field.iis || field.key === "pabCaseNo";
  return (
    <Input
      value={v}
      onChange={(e) => onChange(field.type === "coord" ? e.target.value.trim() : e.target.value)}
      status={status}
      allowClear
      prefix={iisLike ? <FileSearchOutlined style={{ opacity: 0.45 }} /> : undefined}
      placeholder={field.key === "iisNo" || field.key === "pabIisNo" ? "R3-2026-012345" : field.key === "pabCaseNo" ? "03-00042-26-W" : field.type === "coord" ? (field.key === "latitude" ? "15.0794" : "120.6200") : undefined}
      style={iisLike || field.type === "coord" ? { fontFamily: "ui-monospace, Consolas, monospace" } : undefined}
    />
  );
}

/**
 * The address written from the app's built-in places (3 Dec 2026): the
 * province's barangays of the town chosen, and a street — "Street, Brgy. X,
 * Town, Province", as the workbook writes it — with the barangay's centre as
 * the coordinates where the case has none (approximate: the barangay's
 * centre, not the establishment's gate).
 */
export function AddressBuilder({ provinceLabel, town, onApply }) {
  const [barangay, setBarangay] = useState(null);
  const [street, setStreet] = useState("");
  const list = useMemo(() => (town ? barangaysIn(provinceLabel, town) : []), [provinceLabel, town]);
  useEffect(() => setBarangay(null), [town]);
  if (!town) return <Text type="secondary" style={{ fontSize: 12 }}>Choose the municipality to write the address from the app&rsquo;s list of barangays.</Text>;
  const apply = () => {
    const point = pointOf(provinceLabel, town, barangay);
    onApply({ address: addressOf({ street, barangay, town, province: provinceLabel }) }, point);
  };
  return (
    <Space.Compact style={{ width: "100%" }} className="lg-address-builder">
      <Select showSearch allowClear placeholder={list.length ? `Barangay of ${town}` : "No barangays listed for this town"} value={barangay} onChange={setBarangay} options={list.map((b) => ({ value: b, label: b }))} style={{ minWidth: 220 }} disabled={!list.length} />
      <Input placeholder="Street, building (optional)" value={street} onChange={(e) => setStreet(e.target.value)} />
      <Tooltip title="Write the address from these, and take the barangay's centre as the coordinates where the case has none">
        <Button onClick={apply} disabled={!barangay && !street}>
          Write the address
        </Button>
      </Tooltip>
    </Space.Compact>
  );
}
