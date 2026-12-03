import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button, Checkbox, Divider, Dropdown, Input, Modal, Popover, Segmented, Space, Spin, Switch, Table, Tooltip, Typography } from "antd";
import { ClearOutlined, ColumnWidthOutlined, CopyOutlined, DownloadOutlined, EditOutlined, FileExcelOutlined, FileTextOutlined, FilterOutlined, LockOutlined, SearchOutlined, TableOutlined, UndoOutlined } from "@ant-design/icons";
import { message } from "../../../shared/feedback";
import { copyText } from "../../../shared/copyText";
import { API_BASE_URL } from "../../../config/api";
import { FormattedValue, alignOf, asBool, blank, formatText, sheetSettingsOf } from "./datasetFormat";
import { useSheetZoom, ZoomControl } from "../province/spreadsheet/sheetZoom";
import "../province/spreadsheet/spreadsheet.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A year table as a spreadsheet, in the Monitoring Plan spreadsheet's look:
// the ribbon (find, filter, view, edit, export), the name box and formula bar,
// lettered columns under the table's own labels and formats, the workbook's
// sheets as tabs at the foot and the status bar. Every row of the sheet is
// loaded once (GET …/all) and searched, filtered and sorted here.
//
// Editing, for an account that may change data: switch Edit on, then
// double-click a cell (or Enter / F2), type, Enter or Tab saves it; a checkbox
// cell toggles with a click. Ctrl+Z undoes the last change.
// ---------------------------------------------------------------------------

const api = (path, options = {}) => fetch(`${API_BASE_URL}${path}`, { credentials: "include", ...options });

// Sheets already loaded, by year, table, sheet and table version: reopening the
// spreadsheet, or switching back to a sheet, needs no download. A few at most —
// a sheet can be 15,000 rows.
const SHEET_CACHE_MAX = 4;
const sheetCache = new Map();
const keepSheet = (id, value) => {
  sheetCache.delete(id);
  sheetCache.set(id, value);
  if (sheetCache.size > SHEET_CACHE_MAX) sheetCache.delete(sheetCache.keys().next().value);
};

/** The server's compact sheet ({ columns, rows: [[id, n, ...values]] }) as rows { _id, n, data }. */
const unpack = ({ columns = [], rows = [] }) =>
  rows.map(([id, n, ...values]) => {
    const data = {};
    columns.forEach((c, i) => {
      if (values[i] !== null && values[i] !== undefined) data[c] = values[i];
    });
    return { _id: id, n, data };
  });
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const letter = (i) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

export default function DatasetSpreadsheet({ open, onClose, datasetKey, year, dataset, sheets, initialSheet, canEdit = false, exportOn = true }) {
  const [sheet, setSheet] = useState(initialSheet || sheets[0]?.name || null);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const [search, setSearch] = useState("");
  const [colFilters, setColFilters] = useState({});
  const [sort, setSort] = useState({ key: null, order: null });
  const [chosen, setChosen] = useState(null);
  const [freeze, setFreeze] = useState(true);
  const [wrap, setWrap] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [sel, setSel] = useState(null);
  const [editing, setEditing] = useState(null);
  const [cellState, setCellState] = useState({});
  const [undo, setUndo] = useState([]);
  const [fx, setFx] = useState("");
  const [exporting, setExporting] = useState(false);
  const [height, setHeight] = useState(() => Math.max(300, window.innerHeight - 300));
  const boxRef = useRef(null);
  // The zoom: the whole grid scales, not only its text (sheetZoom.jsx).
  const gridRef = useRef(null);
  const zoomer = useSheetZoom(gridRef);
  // The table's version when the spreadsheet opened: its own edits raise the
  // version, and reloading the whole sheet after each saved cell would lose
  // the selection and filters. Read again the next time it opens.
  const openedAt = useRef(null);
  if (open && openedAt.current === null) openedAt.current = dataset?.dataVersion ?? 0;
  if (!open && openedAt.current !== null) openedAt.current = null;

  useEffect(() => {
    const onResize = () => setHeight(Math.max(300, window.innerHeight - 300));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const shown = sheetSettingsOf(dataset?.settings, sheet);
  const allColumns = useMemo(() => {
    const fromSettings = shown?.columns || (dataset?.sheets?.find((s) => s.name === sheet)?.columns || []).map((key) => ({ key, label: key, format: "text", hidden: false }));
    return fromSettings.map((c) => ({ ...c, width: c.width || Math.round(Math.min(320, Math.max(90, Math.min(String(c.label).length, 30) * 7.5 + 30))) }));
  }, [shown, dataset, sheet]);

  // The sheet's rows, once per sheet.
  const load = useCallback(async () => {
    if (!sheet) return;
    const version = openedAt.current ?? dataset?.dataVersion ?? 0;
    const id = `${year}|${datasetKey}|${sheet}|${version}`;
    const kept = sheetCache.get(id);
    if (kept) {
      setRows(kept.rows);
      setTruncated(kept.truncated);
      return;
    }
    setLoading(true);
    try {
      const res = await api(`/api/ucds/datasets/${encodeURIComponent(datasetKey)}/all?sheet=${encodeURIComponent(sheet)}&v=${version}`);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.message || "Could not load the sheet.");
      const loaded = { rows: unpack(body), truncated: Boolean(body.truncated) };
      keepSheet(id, loaded);
      setRows(loaded.rows);
      setTruncated(loaded.truncated);
    } catch (e) {
      message.error(e.message);
      setRows([]);
    } finally {
      setLoading(false);
    }
    // The version is read when the spreadsheet opens (openedAt), not followed while it is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetKey, sheet, year]);

  useEffect(() => {
    if (!open) return;
    setSel(null);
    setEditing(null);
    setColFilters({});
    setSort({ key: null, order: null });
    setChosen(null);
    setUndo([]);
    load();
  }, [open, load]);

  const columnsOn = useMemo(() => {
    const keys = chosen || allColumns.filter((c) => !c.hidden).map((c) => c.key);
    return allColumns.filter((c) => keys.includes(c.key));
  }, [allColumns, chosen]);

  const textOf = useCallback((r, c) => formatText(r.data?.[c.key], c.format), []);

  const view = useMemo(() => {
    const q = search.trim().toLowerCase();
    let out = rows.filter((r) => {
      if (q && !columnsOn.some((c) => textOf(r, c).toLowerCase().includes(q))) return false;
      for (const [k, f] of Object.entries(colFilters)) {
        if (!f) continue;
        const c = allColumns.find((x) => x.key === k);
        if (c && !textOf(r, c).toLowerCase().includes(f.toLowerCase())) return false;
      }
      return true;
    });
    if (sort.key) {
      const c = allColumns.find((x) => x.key === sort.key);
      const dir = sort.order === "descend" ? -1 : 1;
      const value = (r) => {
        const v = r.data?.[sort.key];
        if (c?.format === "date") {
          const t = formatText(v, "date").split("/");
          return t.length === 3 ? `${t[2]}${t[0]}${t[1]}` : String(v ?? "");
        }
        return typeof v === "number" ? v : String(v ?? "").toLowerCase();
      };
      out = [...out].sort((a, b) => {
        const x = value(a);
        const y = value(b);
        return (x < y ? -1 : x > y ? 1 : 0) * dir;
      });
    }
    return out;
  }, [rows, search, colFilters, sort, columnsOn, allColumns, textOf]);

  const filtered = Boolean(search.trim() || Object.values(colFilters).some(Boolean));
  const selRow = sel ? view[sel.r] : null;
  const selCol = sel ? columnsOn[sel.c] : null;
  const selValue = selRow && selCol ? textOf(selRow, selCol) : "";
  const editable = (c) => Boolean(editMode && canEdit && c);

  useEffect(() => {
    setFx(selRow && selCol ? String(selRow.data?.[selCol.key] ?? "") : "");
  }, [selRow, selCol]);

  // --- saving a cell ----------------------------------------------------------------
  const saveCell = useCallback(
    async (row, key, value, isUndo = false) => {
      const before = row.data?.[key] ?? null;
      const after = value === "" ? null : value;
      if (String(before ?? "") === String(after ?? "")) return;
      const id = `${row._id}:${key}`;
      const data = { ...row.data, [key]: after };
      setRows((rs) => rs.map((r) => (r._id === row._id ? { ...r, data } : r)));
      setCellState((s) => ({ ...s, [id]: "saving" }));
      try {
        const res = await api(`/api/ucds/datasets/${encodeURIComponent(datasetKey)}/rows/${row._id}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sheet, data }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.message || "The change could not be saved.");
        setCellState((s) => ({ ...s, [id]: "saved" }));
        // The copies kept of this table's sheets are now behind it.
        for (const k of [...sheetCache.keys()]) if (k.startsWith(`${year}|${datasetKey}|`)) sheetCache.delete(k);
        if (!isUndo) setUndo((u) => [...u.slice(-49), { id: row._id, key, before }]);
      } catch (e) {
        setRows((rs) => rs.map((r) => (r._id === row._id ? { ...r, data: { ...r.data, [key]: before } } : r)));
        setCellState((s) => ({ ...s, [id]: "error" }));
        message.error(e.message);
      }
    },
    [datasetKey, sheet, year]
  );

  const undoLast = () => {
    const last = undo[undo.length - 1];
    if (!last) return;
    const row = rows.find((r) => r._id === last.id);
    setUndo((u) => u.slice(0, -1));
    if (row) saveCell(row, last.key, last.before ?? "", true);
  };

  const commitEdit = (move) => {
    if (!editing) return;
    const row = view[editing.r];
    const col = columnsOn[editing.c];
    const value = editing.value;
    setEditing(null);
    if (row && col) saveCell(row, col.key, value);
    if (move) setSel({ r: Math.min(view.length - 1, Math.max(0, editing.r + move[0])), c: Math.min(columnsOn.length - 1, Math.max(0, editing.c + move[1])) });
    requestAnimationFrame(() => boxRef.current?.focus());
  };

  const startEdit = (r, c) => {
    const col = columnsOn[c];
    const row = view[r];
    if (!editable(col) || !row) return;
    if (col.format === "checkbox") {
      saveCell(row, col.key, !(asBool(row.data?.[col.key]) === true));
      return;
    }
    setEditing({ r, c, value: String(row.data?.[col.key] ?? "") });
  };

  const onKeyDown = (e) => {
    if (e.target.tagName !== "INPUT" && zoomer.onZoomKey(e)) return;
    if (editing || !sel || e.target.tagName === "INPUT") return;
    const move = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    if (move) {
      e.preventDefault();
      setSel({ r: Math.min(view.length - 1, Math.max(0, sel.r + move[0])), c: Math.min(columnsOn.length - 1, Math.max(0, sel.c + move[1])) });
    } else if ((e.key === "Enter" || e.key === "F2") && editable(selCol)) {
      e.preventDefault();
      startEdit(sel.r, sel.c);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "c") {
      copyText(selValue).then((ok) => ok && message.success("Cell copied.", 1.2));
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && editMode) {
      e.preventDefault();
      undoLast();
    }
  };

  // --- export ------------------------------------------------------------------------
  const exportAs = async (kind) => {
    if (kind === "copy" || kind === "csv") {
      const esc = (s) => (/[",\r\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
      const sep = kind === "copy" ? "\t" : ",";
      const lines = [columnsOn.map((c) => esc(c.label)).join(sep), ...view.map((r) => columnsOn.map((c) => esc(textOf(r, c))).join(sep))];
      if (kind === "copy") {
        const ok = await copyText(lines.join("\n"));
        message[ok ? "success" : "warning"](ok ? `${fmt(view.length)} rows copied: paste them into Excel.` : "The browser would not copy; use Excel or CSV instead.");
        return;
      }
      // The byte-order mark, so Excel opens the CSV as UTF-8.
      const blob = new Blob([String.fromCharCode(0xfeff) + lines.join(String.fromCharCode(13, 10))], { type: "text/csv;charset=utf-8" });
      download(blob, `${dataset?.label || datasetKey} - ${sheet}.csv`);
      return;
    }
    setExporting(true);
    try {
      const res = await api(`/api/ucds/datasets/${encodeURIComponent(datasetKey)}/export.xlsx?sheet=${encodeURIComponent(sheet)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: filtered || sort.key ? view.map((r) => r._id) : null, columns: columnsOn.map((c) => c.key) }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || "The export could not be made.");
      }
      download(await res.blob(), `${dataset?.label || datasetKey} - ${sheet}.xlsx`);
    } catch (e) {
      message.error(e.message);
    } finally {
      setExporting(false);
    }
  };

  // --- the grid ----------------------------------------------------------------------
  const columns = [
    { title: <span className="ss-corner" />, key: "__row", width: zoomer.scale(54), fixed: "left", align: "right", className: "ss-rownum", render: (_, __, i) => i + 1 },
    ...columnsOn.map((c, ci) => ({
      key: c.key,
      width: zoomer.scale(c.width),
      align: alignOf(c),
      fixed: freeze && ci === 0 ? "left" : undefined,
      ellipsis: !wrap,
      title: (
        <div className="ss-head">
          <span className="ss-letter">{letter(ci)}</span>
          <span className="ss-label">{c.label}</span>
        </div>
      ),
      sorter: true,
      sortOrder: sort.key === c.key ? sort.order : null,
      filteredValue: colFilters[c.key] ? [colFilters[c.key]] : null,
      filterIcon: (on) => <FilterOutlined style={{ color: on ? "#217346" : undefined }} />,
      filterDropdown: ({ close }) => (
        <div className="ss-filter" onKeyDown={(e) => e.stopPropagation()}>
          <Input autoFocus allowClear size="small" placeholder={`${c.label} contains…`} value={colFilters[c.key] || ""} onChange={(e) => setColFilters((f) => ({ ...f, [c.key]: e.target.value }))} onPressEnter={close} />
          <Space style={{ marginTop: 6 }}>
            <Button size="small" type="primary" onClick={close}>Done</Button>
            <Button size="small" onClick={() => setColFilters((f) => ({ ...f, [c.key]: "" }))}>Clear</Button>
          </Space>
        </div>
      ),
      onCell: (r, ri) => {
        const st = cellState[`${r._id}:${c.key}`];
        return {
          onClick: () => {
            if (editing && (editing.r !== ri || editing.c !== ci)) commitEdit();
            setSel({ r: ri, c: ci });
          },
          onDoubleClick: (e) => {
            if (!editable(c)) return;
            e.stopPropagation();
            startEdit(ri, ci);
          },
          className: ["ss-cell", sel && sel.r === ri && sel.c === ci ? "ss-sel" : sel && sel.c === ci ? "ss-colsel" : "", editable(c) ? "ss-editable" : "", st === "saving" ? "ss-saving" : st === "saved" ? "ss-saved" : st === "error" ? "ss-error" : ""].filter(Boolean).join(" "),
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
        const v = r.data?.[c.key];
        if (blank(v)) return <span className="ss-empty" />;
        return (
          <span className={c.format === "date" || c.format === "iis" || c.format === "number" || c.format === "amount" ? "ss-mono" : ""}>
            <FormattedValue value={v} format={c.format} />
          </span>
        );
      },
    })),
  ];
  const scrollX = columns.reduce((a, c) => a + (c.width || 120), 0);

  const columnPicker = (
    <div className="ss-columns-pick">
      <Checkbox.Group value={columnsOn.map((c) => c.key)} onChange={(vals) => setChosen(vals)} options={allColumns.map((c) => ({ value: c.key, label: c.hidden ? `${c.label} (hidden)` : c.label }))} />
      <Space>
        <Button size="small" onClick={() => setChosen(allColumns.map((c) => c.key))}>Show all</Button>
        <Button size="small" onClick={() => setChosen(null)}>As the table shows</Button>
      </Space>
    </div>
  );

  const sheetLabel = sheets.find((s) => s.name === sheet)?.label || sheet;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width="98vw"
      style={{ top: 12, paddingBottom: 0 }}
      className="ss-modal"
      title={
        <Space size={10}>
          <span className="ss-logo">
            <TableOutlined />
          </span>
          <span>{dataset?.label || datasetKey}</span>
          <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
            spreadsheet view · {canEdit ? (editMode ? "editing" : "edit off") : "read only"}
          </Text>
        </Space>
      }
      destroyOnHidden
    >
      <div className={`ss${editMode ? " is-editing" : ""}`} ref={boxRef} tabIndex={-1} onKeyDown={onKeyDown} style={zoomer.style}>
        <div className="ss-ribbon">
          <div className="ss-group">
            <Input allowClear prefix={<SearchOutlined />} placeholder="Search the sheet" value={search} onChange={(e) => setSearch(e.target.value)} style={{ width: 220 }} />
            <span className="ss-group-label">Find</span>
          </div>
          <div className="ss-group">
            <Tooltip title="Clear every filter, search and sort">
              <Button
                icon={<ClearOutlined />}
                onClick={() => {
                  setSearch("");
                  setColFilters({});
                  setSort({ key: null, order: null });
                }}
                disabled={!filtered && !sort.key}
              >
                Clear
              </Button>
            </Tooltip>
            <span className="ss-group-label">Filter</span>
          </div>
          <div className="ss-group">
            <Space size={6} wrap>
              <Popover content={columnPicker} trigger="click" placement="bottom" title="Columns shown">
                <Button icon={<ColumnWidthOutlined />}>Columns</Button>
              </Popover>
              <Tooltip title="Keep the first column in view while scrolling sideways">
                <span className="ss-switch">
                  <Switch size="small" checked={freeze} onChange={setFreeze} /> Freeze first column
                </span>
              </Tooltip>
              <Tooltip title="Wrap long text in the cells">
                <span className="ss-switch">
                  <Switch size="small" checked={wrap} onChange={setWrap} /> Wrap
                </span>
              </Tooltip>
              <ZoomControl {...zoomer} />
            </Space>
            <span className="ss-group-label">View</span>
          </div>
          <div className="ss-group">
            {canEdit ? (
              <Space size={6} wrap>
                <Tooltip title="Switch on to change cells: double-click, Enter or F2; a checkbox toggles with a click">
                  <span className="ss-switch">
                    <Switch size="small" checked={editMode} onChange={setEditMode} /> <EditOutlined /> Edit
                  </span>
                </Tooltip>
                <Tooltip title={undo.length ? "Undo the last change (Ctrl+Z)" : "Nothing to undo"}>
                  <Button icon={<UndoOutlined />} onClick={undoLast} disabled={!editMode || !undo.length}>
                    Undo
                  </Button>
                </Tooltip>
              </Space>
            ) : (
              <Tooltip title="Your account may view this table but not change it.">
                <span className="ss-switch">
                  <LockOutlined /> Read only
                </span>
              </Tooltip>
            )}
            <span className="ss-group-label">{`Edit${undo.length ? ` · ${undo.length} change${undo.length === 1 ? "" : "s"}` : ""}`}</span>
          </div>
          {exportOn && (
            <div className="ss-group">
              <Space size={6} wrap>
                <Button icon={<FileExcelOutlined />} type="primary" className="ss-excel" loading={exporting} onClick={() => exportAs("xlsx")}>
                  Excel
                </Button>
                <Dropdown
                  menu={{
                    items: [
                      { key: "csv", icon: <FileTextOutlined />, label: "CSV — this view", onClick: () => exportAs("csv") },
                      { key: "copy", icon: <CopyOutlined />, label: "Copy this view (paste into Excel)", onClick: () => exportAs("copy") },
                    ],
                  }}
                >
                  <Button icon={<DownloadOutlined />}>More</Button>
                </Dropdown>
              </Space>
              <span className="ss-group-label">Export ({fmt(view.length)} rows)</span>
            </div>
          )}
        </div>

        <div className="ss-formula">
          <span className="ss-namebox">{sel && selCol ? `${letter(sel.c)}${sel.r + 1}` : "—"}</span>
          <span className="ss-fx">fx</span>
          <Input
            readOnly={!editable(selCol) || selCol?.format === "checkbox"}
            value={editable(selCol) && selCol?.format !== "checkbox" ? fx : selValue}
            placeholder={sel ? "(empty)" : "Click a cell to read it here"}
            className="ss-fx-value"
            onChange={(e) => setFx(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && editable(selCol) && selRow) {
                e.preventDefault();
                saveCell(selRow, selCol.key, fx).then(() => boxRef.current?.focus());
              } else if (e.key === "Escape") {
                setFx(String(selRow?.data?.[selCol?.key] ?? ""));
                boxRef.current?.focus();
              }
            }}
            onBlur={() => editable(selCol) && selRow && selCol.format !== "checkbox" && fx !== String(selRow.data?.[selCol.key] ?? "") && saveCell(selRow, selCol.key, fx)}
          />
        </div>

        <div className="ss-grid" ref={gridRef}>
          {loading ? (
            <div style={{ height, display: "grid", placeItems: "center" }}>
              <Spin tip="Loading the sheet…">
                <div style={{ width: 1, height: 1 }} />
              </Spin>
            </div>
          ) : (
            <Table
              className={`ss-table${wrap ? " is-wrap" : ""}`}
              virtual
              bordered
              size="small"
              rowKey="_id"
              columns={columns}
              dataSource={view}
              pagination={false}
              scroll={{ x: scrollX, y: height }}
              onChange={(_, __, sorter) => setSort(sorter?.order ? { key: sorter.columnKey, order: sorter.order } : { key: null, order: null })}
              locale={{ emptyText: filtered ? "No row matches the filters." : "No rows on this sheet." }}
            />
          )}
        </div>

        <div className="ss-foot">
          {sheets.length > 1 && (
            <>
              <Segmented size="small" className="ss-sheets" value={sheet} onChange={(v) => setSheet(v)} options={sheets.map((s) => ({ value: s.name, label: s.label }))} />
              <Divider type="vertical" />
            </>
          )}
          <span className="ss-status">
            {filtered ? (
              <>
                <b>{fmt(view.length)}</b> of {fmt(rows.length)} rows (filtered)
              </>
            ) : (
              <>
                <b>{fmt(rows.length)}</b> rows
              </>
            )}{" "}
            · {columnsOn.length} columns{sort.key ? ` · sorted by ${allColumns.find((c) => c.key === sort.key)?.label} (${sort.order === "ascend" ? "A→Z" : "Z→A"})` : ""}
            {truncated && " · only the first 60,000 rows are shown"}
          </span>
          <span className="ss-hint">{editMode ? "Double-click, Enter or F2 to edit · Enter / Tab saves · Esc cancels · Ctrl+Z undoes" : `${sheetLabel} · arrows move · Ctrl+C copies the cell`}</span>
        </div>
      </div>
    </Modal>
  );
}

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name.replace(/[\\/:*?"<>|]+/g, " ");
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
