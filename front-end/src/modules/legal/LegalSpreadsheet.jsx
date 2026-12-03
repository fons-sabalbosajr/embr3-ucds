import { useEffect, useMemo, useRef, useState } from "react";
import { Button, Divider, Dropdown, Input, Modal, Segmented, Space, Switch, Table, Tooltip, Typography } from "antd";
import { ClearOutlined, CopyOutlined, DownloadOutlined, EditOutlined, FileExcelOutlined, FilterOutlined, LockOutlined, SearchOutlined, TableOutlined, UndoOutlined } from "@ant-design/icons";
import { message } from "../../shared/feedback";
import { copyText } from "../../shared/copyText";
import { useSheetZoom, ZoomControl } from "../ucds/province/spreadsheet/sheetZoom";
import "../ucds/province/spreadsheet/spreadsheet.css";
import { exportDocket, updateCase } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import { showDay, valueText } from "./legalFormat";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A province's docket as a spreadsheet (3 Dec 2026), in the Monitoring Plan's
// spreadsheet view's look (ucds/province/spreadsheet): a sheet per section of
// the workbook (or every column), lettered columns and numbered rows, the
// docket number and company frozen, sort and filter per column, wrap, zoom.
//
// An encoder edits in place: double-click, Enter or just type in a cell;
// Enter or Tab saves and moves on, Escape leaves it; Ctrl+Z puts the last
// change back. Every change is the case's own (its history keeps it) and
// shows on every open screen. The docket number and the days processed are
// the system's, not typed.
// ---------------------------------------------------------------------------

const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const letter = (i) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};
const FROZEN = ["docketNo", "company"];
const cellId = (id, key) => `${id}|${key}`;

export default function LegalSpreadsheet({ open, onClose, year, province, title, rows = [], onSaved }) {
  const { meta, field, can } = useLegalMeta();
  const canEdit = can?.("edit");
  const [sheet, setSheet] = useState("all");
  const [search, setSearch] = useState("");
  const [colFilters, setColFilters] = useState({});
  const [sort, setSort] = useState({ key: null, order: null });
  const [freeze, setFreeze] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [sel, setSel] = useState(null); // { r, c }
  const [editing, setEditing] = useState(null); // { r, c, value }
  const [overrides, setOverrides] = useState({}); // id -> { key: value } saved here
  const [cellState, setCellState] = useState({});
  const [undo, setUndo] = useState([]);
  const [height, setHeight] = useState(520);
  const [exporting, setExporting] = useState(false);
  const boxRef = useRef(null);
  const gridRef = useRef(null);
  const zoomer = useSheetZoom(gridRef);

  useEffect(() => {
    if (!open) return undefined;
    const fit = () => setHeight(Math.max(260, Math.round(window.innerHeight * 0.94) - 300));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [open]);

  // The sheets: every column, then one per section of the workbook.
  const sheets = useMemo(() => (meta ? [{ key: "all", label: "All columns" }, ...meta.sections] : []), [meta]);
  const columnsOn = useMemo(() => {
    if (!meta) return [];
    const fields = meta.fields.filter((f) => f.type !== "register" && (sheet === "all" || f.section === sheet || FROZEN.includes(f.key)));
    return [...FROZEN.map((k) => field[k]), ...fields.filter((f) => !FROZEN.includes(f.key))];
  }, [meta, sheet, field]);

  const valueOf = (r, key) => (overrides[r.id] && key in overrides[r.id] ? overrides[r.id][key] : r[key]);
  const textOf = (r, f) => valueText(f, { ...r, ...(overrides[r.id] || {}) });
  const editable = (f) => editMode && canEdit && f && !["docket", "computed", "register"].includes(f.type);

  const view = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = rows.filter((r) => {
      if (q && !columnsOn.some((f) => textOf(r, f).toLowerCase().includes(q))) return false;
      for (const [k, v] of Object.entries(colFilters)) if (v && !textOf(r, field[k]).toLowerCase().includes(v.toLowerCase())) return false;
      return true;
    });
    if (sort.key && sort.order) {
      const f = field[sort.key];
      const dir = sort.order === "ascend" ? 1 : -1;
      list = [...list].sort((a, b) => {
        if (f?.type === "computed") return ((a.daysProcessed ?? -1) - (b.daysProcessed ?? -1)) * dir;
        const x = f?.type === "date" ? String(valueOf(a, f.key) || "") : textOf(a, f);
        const y = f?.type === "date" ? String(valueOf(b, f.key) || "") : textOf(b, f);
        return x.localeCompare(y, undefined, { numeric: true }) * dir;
      });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, search, colFilters, sort, columnsOn, overrides]);

  const selCol = sel ? columnsOn[sel.c] : null;
  const selRow = sel ? view[sel.r] : null;
  const selName = sel ? `${letter(sel.c)}${sel.r + 1}` : "";
  const selValue = selRow && selCol ? textOf(selRow, selCol) : "";

  const saveCell = async (r, key, value, { record = true } = {}) => {
    const f = field[key];
    const before = valueOf(r, key) ?? "";
    if (String(before) === String(value)) return;
    const id = cellId(r.id, key);
    setCellState((s) => ({ ...s, [id]: "saving" }));
    setOverrides((o) => ({ ...o, [r.id]: { ...(o[r.id] || {}), [key]: value } }));
    try {
      const res = await updateCase(year, r.id, { [key]: value });
      const kept = res.case?.[key] ?? value;
      setOverrides((o) => ({ ...o, [r.id]: { ...(o[r.id] || {}), [key]: kept } }));
      setCellState((s) => ({ ...s, [id]: "saved" }));
      setTimeout(() => setCellState((s) => (s[id] === "saved" ? { ...s, [id]: undefined } : s)), 1600);
      if (record) setUndo((u) => [...u.slice(-49), { r, key, before }]);
      onSaved?.(res.case);
    } catch (e) {
      setOverrides((o) => ({ ...o, [r.id]: { ...(o[r.id] || {}), [key]: before } }));
      setCellState((s) => ({ ...s, [id]: "error" }));
      message.error(`${r.docketNo} · ${f?.label}: ${e?.response?.data?.message || "not saved"}`);
    }
  };
  const undoLast = () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    setUndo((u) => u.slice(0, -1));
    saveCell(last.r, last.key, last.before, { record: false });
  };
  const moveTo = (r, c) => setSel({ r: Math.max(0, Math.min(view.length - 1, r)), c: Math.max(0, Math.min(columnsOn.length - 1, c)) });
  const startEdit = (r, c, typed) => {
    const f = columnsOn[c];
    if (!editable(f)) return;
    const raw = valueOf(view[r], f.key) ?? "";
    setEditing({ r, c, value: typed ?? (f.type === "date" ? showDay(raw) : String(raw)) });
  };
  const commitEdit = (move) => {
    if (!editing) return;
    const r = view[editing.r];
    const f = columnsOn[editing.c];
    setEditing(null);
    if (r && f) saveCell(r, f.key, editing.value);
    if (move) moveTo(editing.r + move[0], editing.c + move[1]);
    requestAnimationFrame(() => boxRef.current?.focus());
  };

  const onKeyDown = (e) => {
    if (!e.target.closest("input, textarea") && zoomer.onZoomKey(e)) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && editMode && !e.target.closest("input, textarea")) {
      e.preventDefault();
      undoLast();
      return;
    }
    if (!sel || e.target.closest("input, textarea, .ant-select")) return;
    if (editable(selCol)) {
      if (e.key === "Enter" || e.key === "F2") {
        e.preventDefault();
        startEdit(sel.r, sel.c);
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        saveCell(view[sel.r], selCol.key, "");
        return;
      }
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        startEdit(sel.r, sel.c, e.key);
        return;
      }
    }
    const moves = { ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], Enter: [1, 0], Tab: [0, e.shiftKey ? -1 : 1] };
    if (moves[e.key]) {
      e.preventDefault();
      moveTo(sel.r + moves[e.key][0], sel.c + moves[e.key][1]);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
      e.preventDefault();
      copyText(selValue).then((ok) => (ok ? message.success(`${selName} copied.`) : message.info("Select the value in the formula bar to copy it.")));
    }
  };

  const copyView = async () => {
    const lines = [columnsOn.map((f) => f.label), ...view.map((r) => columnsOn.map((f) => textOf(r, f).replace(/[\t\n]/g, " ")))].map((l) => l.join("\t")).join("\n");
    if (await copyText(lines)) message.success(`Copied ${fmt(view.length)} rows — paste them into Excel.`);
    else message.error("The browser would not copy it — use Excel instead.");
  };
  const doExport = async () => {
    setExporting(true);
    try {
      const n = await exportDocket(year, province);
      message.success(`Exported ${fmt(n)} cases in the workbook's layout.`);
    } catch (e) {
      message.error(e?.response?.data?.message || "The docket could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  if (!meta) return null;
  const filtered = search || Object.values(colFilters).some(Boolean) || sort.key;
  const columns = [
    { title: <span className="ss-corner" />, key: "__row", width: zoomer.scale(54), fixed: "left", align: "right", className: "ss-rownum", render: (_, __, i) => i + 1 },
    ...columnsOn.map((f, ci) => ({
      key: f.key,
      width: zoomer.scale(f.width || 130),
      fixed: freeze && FROZEN.includes(f.key) ? "left" : undefined,
      ellipsis: !wrap,
      title: (
        <Tooltip title={f.label}>
          <div className="ss-head">
            <span className="ss-letter">{letter(ci)}</span>
            <span className="ss-label">{f.label}</span>
          </div>
        </Tooltip>
      ),
      sorter: true,
      sortOrder: sort.key === f.key ? sort.order : null,
      filteredValue: colFilters[f.key] ? [colFilters[f.key]] : null,
      filterIcon: (on) => <FilterOutlined style={{ color: on ? "#217346" : undefined }} />,
      filterDropdown: ({ close }) => (
        <div className="ss-filter" onKeyDown={(e) => e.stopPropagation()}>
          <Input autoFocus allowClear size="small" placeholder={`${f.label} contains…`} value={colFilters[f.key] || ""} onChange={(e) => setColFilters((x) => ({ ...x, [f.key]: e.target.value }))} onPressEnter={close} />
          <Space style={{ marginTop: 6 }}>
            <Button size="small" type="primary" onClick={close}>Done</Button>
            <Button size="small" onClick={() => setColFilters((x) => ({ ...x, [f.key]: "" }))}>Clear</Button>
          </Space>
        </div>
      ),
      onCell: (r, ri) => {
        const st = cellState[cellId(r.id, f.key)];
        return {
          onClick: () => {
            if (editing && (editing.r !== ri || editing.c !== ci)) commitEdit();
            setSel({ r: ri, c: ci });
          },
          onDoubleClick: (e) => {
            if (!editable(f)) return;
            e.stopPropagation();
            startEdit(ri, ci);
          },
          className: ["ss-cell", sel && sel.r === ri && sel.c === ci ? "ss-sel" : sel && sel.c === ci ? "ss-colsel" : "", editable(f) ? "ss-editable" : "", st === "saving" ? "ss-saving" : st === "saved" ? "ss-saved" : st === "error" ? "ss-error" : ""].filter(Boolean).join(" "),
        };
      },
      render: (_, r, ri) => {
        if (editing && editing.r === ri && editing.c === ci) {
          return (
            <Input
              autoFocus
              size="small"
              className="ss-editor"
              value={editing.value}
              placeholder={f.type === "date" ? "MM/DD/YYYY" : undefined}
              onChange={(e) => setEditing((ed) => ({ ...ed, value: e.target.value }))}
              onBlur={() => commitEdit()}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitEdit([1, 0]);
                } else if (e.key === "Tab") {
                  e.preventDefault();
                  commitEdit([0, e.shiftKey ? -1 : 1]);
                } else if (e.key === "Escape") {
                  e.preventDefault();
                  e.stopPropagation();
                  setEditing(null);
                  requestAnimationFrame(() => boxRef.current?.focus());
                }
              }}
            />
          );
        }
        const v = textOf(r, f);
        if (!v) return <span className="ss-empty" />;
        return <span className={f.type === "docket" || f.iis || f.type === "coord" || f.key === "pabCaseNo" ? "ss-mono" : ""}>{v}</span>;
      },
    })),
  ];
  const scrollX = columns.reduce((a, c) => a + (c.width || 120), 0);

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width="98vw"
      style={{ top: 12, paddingBottom: 0 }}
      className="ss-modal lg-modal"
      destroyOnHidden
      title={
        <Space size={10}>
          <span className="ss-logo"><TableOutlined /></span>
          <span>{title}</span>
          <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>spreadsheet view · {canEdit ? (editMode ? "editing" : "edit off") : "read only"}</Text>
        </Space>
      }
    >
      <div className={`ss${editMode ? " is-editing" : ""}`} ref={boxRef} tabIndex={-1} onKeyDown={onKeyDown} style={zoomer.style}>
        <div className="ss-ribbon">
          <div className="ss-group">
            <Input allowClear prefix={<SearchOutlined />} placeholder="Search the sheet" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
            <span className="ss-group-label">Find</span>
          </div>
          <div className="ss-group">
            <Space size={6} wrap>
              <Tooltip title="Freeze the docket number and the company">
                <span className="ss-switch"><Switch size="small" checked={freeze} onChange={setFreeze} /> Freeze</span>
              </Tooltip>
              <Tooltip title="Wrap long text in the cells">
                <span className="ss-switch"><Switch size="small" checked={wrap} onChange={setWrap} /> Wrap</span>
              </Tooltip>
              <ZoomControl {...zoomer} />
              <Tooltip title="Clear every filter, search and sort">
                <Button icon={<ClearOutlined />} disabled={!filtered} onClick={() => { setSearch(""); setColFilters({}); setSort({ key: null, order: null }); }} />
              </Tooltip>
            </Space>
            <span className="ss-group-label">View</span>
          </div>
          <div className="ss-group">
            {canEdit ? (
              <Space size={6} wrap>
                <Tooltip title="Switch on to change cells: double-click, Enter, F2 or just type">
                  <span className="ss-switch"><Switch size="small" checked={editMode} onChange={setEditMode} /> <EditOutlined /> Edit</span>
                </Tooltip>
                <Tooltip title={undo.length ? "Undo the last change (Ctrl+Z)" : "Nothing to undo"}>
                  <Button icon={<UndoOutlined />} onClick={undoLast} disabled={!editMode || !undo.length}>Undo</Button>
                </Tooltip>
              </Space>
            ) : (
              <span className="ss-switch"><LockOutlined /> Read only</span>
            )}
            <span className="ss-group-label">Edit{undo.length ? ` · ${undo.length} change${undo.length === 1 ? "" : "s"}` : ""}</span>
          </div>
          <div className="ss-group">
            <Space size={6} wrap>
              <Button icon={<FileExcelOutlined />} type="primary" className="ss-excel" loading={exporting} onClick={doExport}>Excel</Button>
              <Dropdown menu={{ items: [{ key: "copy", icon: <CopyOutlined />, label: "Copy this view (paste into Excel)", onClick: copyView }] }}>
                <Button icon={<DownloadOutlined />}>More</Button>
              </Dropdown>
            </Space>
            <span className="ss-group-label">Export ({fmt(view.length)} rows)</span>
          </div>
        </div>

        <div className="ss-formula">
          <span className="ss-namebox">{selName || "—"}</span>
          <span className="ss-fx">fx</span>
          <Input readOnly className="ss-fx-value" value={selValue} placeholder={sel ? "(empty)" : "Click a cell to read it here"} />
          {selCol && <Text type="secondary" style={{ fontSize: 12, whiteSpace: "nowrap", padding: "0 8px" }}>{selCol.label}</Text>}
        </div>

        <div className="ss-grid" ref={gridRef}>
          <Table
            className={`ss-table${wrap ? " is-wrap" : ""}`}
            virtual
            bordered
            size="small"
            rowKey="id"
            columns={columns}
            dataSource={view}
            pagination={false}
            scroll={{ x: scrollX, y: height }}
            onChange={(_, __, sorter) => setSort(sorter?.order ? { key: sorter.columnKey, order: sorter.order } : { key: null, order: null })}
            locale={{ emptyText: filtered ? "No row matches the filters." : "No cases." }}
          />
        </div>

        <div className="ss-foot">
          <Segmented size="small" className="ss-sheets" value={sheet} onChange={(v) => { setSheet(v); setSel(null); }} options={sheets.map((s) => ({ value: s.key, label: s.label }))} />
          <Divider type="vertical" />
          <span className="ss-status">
            <b>{fmt(view.length)}</b>
            {filtered ? ` of ${fmt(rows.length)}` : ""} cases · {columnsOn.length} columns
          </span>
          <span className="ss-hint">Dates typed as MM/DD/YYYY; violations comma separated, as the workbook writes them.</span>
        </div>
      </div>
    </Modal>
  );
}
