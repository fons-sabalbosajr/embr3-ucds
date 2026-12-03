import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import {
  Button,
  Card,
  ConfigProvider,
  Empty,
  Input,
  Modal,
  Pagination,
  Select,
  Space,
  Table,
  Tabs,
  Tooltip,
  Typography,
} from "antd";
import {
  CloudUploadOutlined,
  FileExcelOutlined,
  InsertRowRightOutlined,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SettingOutlined,
  TableOutlined,
} from "@ant-design/icons";
import { message, modal } from "../../../shared/feedback";
import { fetchCurrentUser } from "../../../api/universeService";
import { useYear } from "../../../context/YearContext";
import { useUcdsSettings } from "../../../context/UcdsSettingsContext";
import { API_BASE_URL } from "../../../config/api";
import { withSessionToken } from "../../../shared/sessionToken";
import ErrorCard from "../../../shared/components/ErrorCard";
import ContentLoading from "../../../shared/components/ContentLoading";
import { UcdsHeader } from "../ucdsTheme";
import { UCDS_ACCENT } from "../ucdsColors";
// The Monitoring Plan's own look: its page, toolbar, table and record window.
import "../province/province.css";
import "../province/provincemodal.css";
import "../province/ucds-modern.css";
import "./datasets.css";
import DatasetSettingsModal from "./DatasetSettingsModal";
import DatasetSpreadsheet from "./DatasetSpreadsheet";
import { WorkbookDrop, uploadWorkbook } from "../../../shared/workbookUpload";
import { FormattedValue, MergedHeading, MergedValue, alignOf, displayColumns, formatText, mergedText, serialOf, sheetSettingsOf, visibleSheets } from "./datasetFormat";
import DatasetRecordWindow from "./DatasetRecordWindow";
import EstablishmentsMapButton from "../../../shared/components/EstablishmentsMapButton";
import { hasMapColumns } from "../../../shared/mapPoints";
import { useTheme } from "../../../theme/ThemeProvider";

const { Text } = Typography;


// ---------------------------------------------------------------------------
// One screen for every yearly spreadsheet, dressed as the Monitoring Plan.
//
// The year folder holds many different tables — complaints, CNC validation,
// ESWM, delisting, ECP — with nothing in common but being tabular. This one
// screen takes its columns from whatever was imported and asks the server
// for one page at a time: paging, search and sort all happen there, so a
// 15,000-row sheet costs the browser one page of rows.
//
// It reads as the Monitoring Plan does: the Universe Central DB header with
// its actions, a toolbar card (count, paging, search), the bordered register
// table, and a double-click opening the row in the same record window, with
// its actions at the foot.
//
// The year is never in the URL. It is the session's active container, which
// the sidebar switches before navigating here.
// ---------------------------------------------------------------------------

// Pages already shown, by table version (1 Dec 2026): going back to a page,
// switching sheets or opening the table again answers from here, with no
// request. A change to the table raises its version (server changed()), so a
// page kept here is never out of date — it is simply not asked for again.
const PAGE_CACHE_MAX = 300;
const pageCache = new Map();
const keepPage = (id, body) => {
  pageCache.delete(id);
  pageCache.set(id, body);
  if (pageCache.size > PAGE_CACHE_MAX) pageCache.delete(pageCache.keys().next().value);
};

const api = (path, options = {}) =>
  fetch(`${API_BASE_URL}${path}`, { credentials: "include", ...options });

const useDebounced = (value, ms) => {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
};

const blank = (v) => v == null || String(v).trim() === "";
const fmt = new Intl.NumberFormat("en-US");

// The column that names a row ("NAME OF FIRM", "Proponent", "Project Name"),
// for the record window's title; else the first column with text in it.
const NAME_COLUMN = /name of (firm|company)|proponent|firm|company|project name|establishment|lgu|municipality/i;
const titleOf = (row, columns) => {
  if (!row) return "";
  const named = columns.find((c) => NAME_COLUMN.test(c) && !blank(row.data?.[c]));
  const any = columns.find((c) => typeof row.data?.[c] === "string" && !blank(row.data?.[c]) && !/^(no|#)$/i.test(c));
  return String(row.data?.[named || any] ?? "");
};

// A column's width from its heading and the values on the first page seen,
// kept for the sheet so paging does not make the columns jump.
const widthFor = (column, rows) => {
  if (column.merge) return column.merge.separator === "chips" ? 240 : 320; // a checklist, one per line, or a name with its address under it
  if (column.format === "checkbox") return Math.round(Math.max(90, Math.min(String(column.label).length, 18) * 7.2 + 26));
  const lengths = rows.map((r) => formatText(r.data?.[column.key], column.format).length).sort((a, b) => a - b);
  const typical = lengths.length ? lengths[Math.floor(lengths.length * 0.8)] : 0;
  const heading = Math.min(String(column.label).length, 28) * 7.2 + 26;
  return Math.round(Math.min(340, Math.max(96, heading, typical * 7 + 18)));
};

const DatasetPage = () => {
  const { key } = useParams();
  const { activeYear } = useYear();
  const [me, setMe] = useState(null);
  const { settings: ucdsSettings } = useUcdsSettings();
  const [dataset, setDataset] = useState(null);
  const [notFound, setNotFound] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [query, setQuery] = useState("");
  const q = useDebounced(query, 400);
  const [sort, setSort] = useState({ by: null, dir: "asc" });
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // The record window: { row, editing } — row null for a new one.
  const [record, setRecord] = useState(null);
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumn, setNewColumn] = useState("");
  const requestId = useRef(0);
  const widths = useRef({});
  // Table settings, the spreadsheet view, and a new Excel file for an uploaded table.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sheetViewOpen, setSheetViewOpen] = useState(false);
  const [replacing, setReplacing] = useState(null); // null | { file }
  const [rights, setRights] = useState({ canManage: false, canRemove: false });

  const isDeveloper = me?.role === "developer";
  // Both switches are enforced by the server; here they only decide what to draw.
  const editingOn = ucdsSettings?.datasets?.editing !== false;
  const exportOn = ucdsSettings?.datasets?.export !== false;
  const canEdit = me?.capabilities?.canManageData === true && editingOn;

  useEffect(() => {
    fetchCurrentUser().then(setMe).catch(() => setMe({}));
  }, []);

  // The configured page size applies the moment it is saved, even to a table
  // that is already open; the selector on the screen still overrides it here.
  const configuredPageSize = ucdsSettings?.datasets?.pageSize;
  useEffect(() => {
    if (configuredPageSize) {
      setPageSize(configuredPageSize);
      setPage(1);
    }
  }, [configuredPageSize]);

  const loadDataset = useCallback(async () => {
    setNotFound(false);
    const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}`);
    if (res.status === 404) {
      setNotFound(true);
      setDataset(null);
      return;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      setError(body.message || "Could not load the dataset.");
      return;
    }
    setDataset(body.dataset);
    setRights({ canManage: Boolean(body.canManage), canRemove: Boolean(body.canRemove) });
    // The tabs the table shows (a hidden tab is skipped), first one by default.
    const shown = visibleSheets(body.dataset);
    setSheet((s) => (s && shown.some((x) => x.name === s) ? s : shown[0]?.name || null));
  }, [key]);

  // A table renamed, re-shaped or removed elsewhere (its settings, Data Management).
  useEffect(() => {
    // This table only (an event without a table is for every one); a burst of
    // changes is read once.
    let t = null;
    const onChanged = (e) => {
      const d = e?.detail;
      if (d?.key && (d.key !== key || (d.year && Number(d.year) !== Number(activeYear)))) return;
      clearTimeout(t);
      t = setTimeout(() => {
        if (!d || d.what !== "rows") widths.current = {};
        loadDataset();
      }, 250);
    };
    window.addEventListener("ucds:datasets-changed", onChanged);
    return () => {
      clearTimeout(t);
      window.removeEventListener("ucds:datasets-changed", onChanged);
    };
  }, [loadDataset, key, activeYear]);

  useEffect(() => {
    setPage(1);
    setQuery("");
    setSort({ by: null, dir: "asc" });
    setRecord(null);
    widths.current = {};
    setLoading(true);
    loadDataset().finally(() => setLoading(false));
  }, [loadDataset]);

  // The record window's suggestions: a column's values already in the sheet,
  // kept by the table's version so the same letters are asked once.
  const suggestCache = useRef(new Map());
  const suggestValues = useCallback(
    async (column, text) => {
      if (!sheet || !dataset?.imported) return [];
      const params = new URLSearchParams({ sheet, column, q: text || "", v: String(dataset.dataVersion ?? 0) });
      const id = `${activeYear}|${key}|${params}`;
      const kept = suggestCache.current.get(id);
      if (kept) return kept;
      const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/values?${params}`);
      if (!res.ok) return [];
      const items = (await res.json().catch(() => ({}))).items || [];
      if (suggestCache.current.size > 400) suggestCache.current.clear();
      suggestCache.current.set(id, items);
      return items;
    },
    [activeYear, key, sheet, dataset?.imported, dataset?.dataVersion],
  );

  const loadRows = useCallback(async () => {
    if (!dataset?.imported || !sheet) {
      setData({ items: [], total: 0 });
      return;
    }
    const id = ++requestId.current;
    const params = new URLSearchParams({ sheet, page: String(page), pageSize: String(pageSize) });
    if (q) params.set("q", q);
    if (sort.by) {
      params.set("sortBy", sort.by);
      params.set("sortDir", sort.dir);
    }
    // The table's version names the page: the browser and this screen may keep it.
    params.set("v", String(dataset.dataVersion ?? 0));
    const cacheId = `${activeYear}|${key}|${params}`;
    const kept = pageCache.get(cacheId);
    if (kept) {
      setError(null);
      setBusy(false);
      setData(kept);
      return;
    }
    setBusy(true);
    try {
      const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/rows?${params}`);
      const body = await res.json().catch(() => ({}));
      if (id !== requestId.current) return; // a newer request has superseded this one
      if (!res.ok) {
        setError(body.message || "Could not load rows.");
        return;
      }
      setError(null);
      const answer = { items: body.items || [], total: body.total || 0 };
      keepPage(cacheId, answer);
      setData(answer);
    } catch {
      if (id === requestId.current) setError("Could not reach the server to load the rows.");
    } finally {
      if (id === requestId.current) setBusy(false);
    }
  }, [dataset, sheet, page, pageSize, q, sort, key, activeYear]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  // The sheet's establishments with a place, for "See on map" (3 Dec 2026):
  // asked for only when its headings include coordinates, and only the points
  // come back (GET …/points). No point on the sheet, no button.
  const { isDark } = useTheme();
  const [mapPoints, setMapPoints] = useState({ sheet: null, points: null, total: 0, loading: false });
  const sheetHasPlaces = useMemo(() => hasMapColumns(dataset?.sheets?.find((s) => s.name === sheet)?.columns || []), [dataset, sheet]);
  useEffect(() => {
    if (!dataset?.imported || !sheet || !sheetHasPlaces) {
      setMapPoints({ sheet, points: null, total: 0, loading: false });
      return undefined;
    }
    let live = true;
    setMapPoints({ sheet, points: null, total: 0, loading: true });
    const params = new URLSearchParams({ sheet, v: String(dataset.dataVersion ?? 0) });
    api(`/api/ucds/datasets/${encodeURIComponent(key)}/points?${params}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => {
        if (!live) return;
        const points = (body?.points || []).map(([id, lat, lng, title, address, province, outside]) => ({ key: id, lat, lng, title, address, group: province, outside: Boolean(outside) }));
        setMapPoints({ sheet, points, total: body?.total || 0, loading: false });
      })
      .catch(() => live && setMapPoints({ sheet, points: [], total: 0, loading: false }));
    return () => {
      live = false;
    };
  }, [dataset?.imported, dataset?.dataVersion, sheet, sheetHasPlaces, key]);

  // A dot's "Open record": the row read by its id, in the record window.
  const openRowById = async (id) => {
    const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/rows/${encodeURIComponent(id)}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.row) return message.error(body.message || "That row could not be opened.");
    return setRecord({ row: body.row, editing: false });
  };

  const currentSheet = useMemo(() => dataset?.sheets?.find((s) => s.name === sheet) || null, [dataset, sheet]);
  const sheetColumns = useMemo(() => currentSheet?.columns || [], [currentSheet]);
  // The sheet as its settings show it: labels, formats, hidden and merged columns.
  const sheetSettings = useMemo(() => sheetSettingsOf(dataset?.settings, sheet), [dataset, sheet]);
  const shownColumns = useMemo(() => displayColumns(sheetSettings, sheetColumns), [sheetSettings, sheetColumns]);
  // Every column with its label and format, for the record window.
  const allColumns = useMemo(
    () => (sheetSettings?.columns?.length ? sheetSettings.columns : sheetColumns.map((k) => ({ key: k, label: k, format: "text", hidden: false }))),
    [sheetSettings, sheetColumns]
  );
  const sheetTabs = useMemo(() => visibleSheets(dataset), [dataset]);
  // The numbering column ("Serial No"): the sheet's serial, its running number, or the row's place ("").
  const serial = useMemo(() => serialOf(sheetSettings, sheetColumns), [sheetSettings, sheetColumns]);

  // Widths are worked out once per sheet, from the first page that has rows.
  // (Only from this sheet's rows: just after a switch the table still holds the last sheet's.)
  if (sheet && data.items[0]?.sheet === sheet && !widths.current[sheet]) {
    widths.current[sheet] = Object.fromEntries(shownColumns.map((c) => [c.key, widthFor(c, data.items)]));
  }

  const columns = useMemo(() => {
    const w = widths.current[sheet] || {};
    return [
      // The one numbering column, "Serial No": the sheet's serial, else its
      // running number ("No."), else the row's place (Table settings choose).
      {
        title: "Serial No",
        key: serial || "__n",
        width: serial ? 110 : 80,
        fixed: "left",
        className: "ds-n",
        sorter: true,
        sortOrder: sort.by === (serial || "__n") ? (sort.dir === "asc" ? "ascend" : "descend") : null,
        render: (_, row) => <span className="ds-n-value">{serial ? (blank(row.data?.[serial]) ? "—" : String(row.data[serial])) : row.n}</span>,
      },
      ...shownColumns.map((c) => {
        // A merged column sorts by its first column.
        const sortKey = c.merge ? c.merge.columns[0]?.key : c.key;
        return {
          // A merged column says on hover what it holds and from which columns.
          title: c.merge ? <MergedHeading merge={c.merge} label={c.label} /> : c.label,
          key: sortKey,
          align: alignOf(c),
          // A width set in Table settings, else worked out from the heading and the first page.
          width: c.width || w[c.key] || widthFor(c, []),
          sorter: true,
          sortOrder: sort.by === sortKey ? (sort.dir === "asc" ? "ascend" : "descend") : null,
          render: (_, row) => {
            if (c.merge) {
              const text = mergedText(row, c.merge);
              return text ? (
                <div className={`ds-cell ds-cell-merged${c.merge.separator === "chips" ? " ds-cell-list" : ""}`} aria-label={text}>
                  <MergedValue row={row} merge={c.merge} />
                </div>
              ) : (
                <Text type="secondary">—</Text>
              );
            }
            const v = row.data?.[c.key];
            if (blank(v)) return <Text type="secondary">—</Text>;
            return (
              <div className={`ds-cell ds-format-${c.format || "text"}`} title={formatText(v, c.format)}>
                <FormattedValue value={v} format={c.format} />
              </div>
            );
          },
        };
      }),
    ];
    // widths.current changes with data.items, which re-renders this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownColumns, sort, sheet, data.items, serial]);

  const tableWidth = columns.reduce((sum, c) => sum + (c.width || 120), 0);

  const openRecord = (row, editing = false) => setRecord({ row, editing });

  // A new Excel file for a table imported from an uploaded one (no file in the folder).
  const replaceFromFile = async () => {
    if (!replacing?.file) return;
    setBusy(true);
    try {
      const r = await uploadWorkbook({ key, file: replacing.file });
      message.success(`Re-imported: ${r.rowCount.toLocaleString()} rows in ${r.sheets.length} tab${r.sheets.length === 1 ? "" : "s"}.`);
      setReplacing(null);
      widths.current = {};
      await loadDataset();
      window.dispatchEvent(new Event("ucds:datasets-changed"));
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const save = async (values) => {
    setBusy(true);
    try {
      const isNew = !record?.row;
      const res = await api(
        isNew
          ? `/api/ucds/datasets/${encodeURIComponent(key)}/rows`
          : `/api/ucds/datasets/${encodeURIComponent(key)}/rows/${record.row._id}`,
        {
          method: isNew ? "POST" : "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sheet, data: values }),
        }
      );
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        message.error(body.message || "Could not save the row.");
        return;
      }
      message.success(isNew ? "Row added." : "Row saved.");
      if (isNew) {
        setRecord(null);
        await loadDataset();
      } else {
        setRecord({ row: { ...record.row, data: values }, editing: false });
      }
      await loadRows();
    } finally {
      setBusy(false);
    }
  };

  // A new column is empty on every existing row of the sheet; the value is
  // then supplied row by row through the record window.
  const addColumn = async () => {
    const name = newColumn.trim();
    if (!name) return;
    setBusy(true);
    try {
      const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/columns`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sheet, name }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        message.error(body.message || "Could not add the column.");
        return;
      }
      message.success(`Column "${body.column || name}" added.`);
      setAddingColumn(false);
      setNewColumn("");
      delete widths.current[sheet];
      await loadDataset();
      await loadRows();
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row) => {
    const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/rows/${row._id}`, { method: "DELETE" });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message.error(body.message || "Could not delete the row.");
      return;
    }
    message.success("Row deleted.");
    setRecord(null);
    await loadRows();
    await loadDataset();
  };

  const runImport = () => {
    modal.confirm({
      title: dataset?.imported ? `Re-import ${dataset.label}?` : `Import ${dataset?.label}?`,
      content: dataset?.imported
        ? "The rows currently in the application for this year are replaced by the spreadsheet in the data folder. Edits made here since the last import are lost."
        : "The spreadsheet in this year's data folder is read into the application. This takes a moment for large files.",
      okText: dataset?.imported ? "Replace and import" : "Import",
      okButtonProps: { danger: Boolean(dataset?.imported) },
      onOk: async () => {
        const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/import`, { method: "POST" });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          message.error(body.message || "Import failed.");
          return;
        }
        message.success(`Imported ${fmt.format(body.rowCount)} rows across ${body.sheets.length} sheet(s).`);
        widths.current = {};
        await loadDataset();
      },
    });
  };

  const switchSheet = (name) => {
    setSheet(name);
    setPage(1);
    setSort({ by: null, dir: "asc" });
  };

  // The table, made again only when what it shows changes — not on every
  // keystroke in the search box or toolbar, which re-rendered every cell.
  const loadingRows = busy && !data.items.length;
  const tableElement = useMemo(
    () => (
      <Table
        size="small"
        bordered
        rowKey="_id"
        className="custom-table ucds-table dataset-table"
        tableLayout="fixed"
        loading={loadingRows}
        columns={columns}
        dataSource={data.items}
        scroll={{ x: tableWidth, y: "calc(100vh - 360px)" }}
        pagination={false}
        // A double-click opens the row, as a record does on the Monitoring Plan.
        onRow={(row) => ({ onDoubleClick: () => setRecord({ row, editing: false }) })}
        onChange={(_pagination, _filters, sorter) => {
          setPage(1);
          if (sorter && sorter.columnKey && sorter.order) {
            setSort({ by: sorter.columnKey, dir: sorter.order === "ascend" ? "asc" : "desc" });
          } else {
            setSort({ by: null, dir: "asc" });
          }
        }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={q ? "No rows match the search" : "No rows on this sheet"} /> }}
      />
    ),
    [columns, data.items, loadingRows, tableWidth, q]
  );

  if (loading) return <ContentLoading />;

  if (notFound || !dataset) {
    return (
      <ErrorCard
        kind="notfound"
        code="404"
        title={`No "${key}" dataset in the ${activeYear} container`}
        description="Pick a dataset from the year's list in the sidebar. If the spreadsheet was added to the data folder recently, it appears within a minute."
        details={error || undefined}
      />
    );
  }

  const recordTitle = record?.row ? titleOf(record.row, sheetColumns) : "";
  const sheetLabel = sheetTabs.find((s) => s.name === sheet)?.label || sheet;
  const accentTabs = { components: { Tabs: { itemHoverColor: UCDS_ACCENT, itemSelectedColor: UCDS_ACCENT, itemActiveColor: UCDS_ACCENT, inkBarColor: UCDS_ACCENT } } };

  return (
    <div className="province-container-card dataset-page">
      {/* The Universe Central DB's page header, as the Monitoring Plan's. */}
      <UcdsHeader
        title={`${dataset.label} — ${activeYear}`}
        description={
          dataset.imported
            ? `${fmt.format(dataset.rowCount)} rows in ${dataset.sheets.length} sheet${dataset.sheets.length === 1 ? "" : "s"} · imported ${new Date(dataset.importedAt).toLocaleDateString()}`
            : "Not imported yet."
        }
        actions={
          <>
            {dataset.imported && (
              <Tooltip title="Reload the table">
                <Button icon={<ReloadOutlined />} onClick={loadRows} loading={busy} aria-label="Reload" />
              </Tooltip>
            )}
            {dataset.imported && (
              <Button icon={<TableOutlined />} onClick={() => setSheetViewOpen(true)} disabled={!sheet}>
                Spreadsheet
              </Button>
            )}
            {dataset.imported && sheetHasPlaces && mapPoints.sheet === sheet && (
              <EstablishmentsMapButton
                points={mapPoints.points}
                total={mapPoints.total}
                loading={mapPoints.loading}
                title={`${dataset.label}${sheetTabs.length > 1 ? ` · ${sheetTabs.find((s) => s.name === sheet)?.label || sheet}` : ""} — on the map`}
                dark={isDark}
                onOpen={openRowById}
              />
            )}
            {dataset.imported && exportOn && (
              <Button
                icon={<FileExcelOutlined />}
                href={withSessionToken(`${API_BASE_URL}/api/ucds/datasets/${encodeURIComponent(key)}/export.xlsx${sheet ? `?sheet=${encodeURIComponent(sheet)}` : ""}`)}
              >
                Export to Excel
              </Button>
            )}
            {/* Re-import: from the data folder (Developer), or a new file for an uploaded table. */}
            {dataset.source === "upload"
              ? rights.canManage && (
                  <Button icon={<CloudUploadOutlined />} onClick={() => setReplacing({ file: null })}>
                    Re-import
                  </Button>
                )
              : isDeveloper && (
                  <Button icon={<CloudUploadOutlined />} onClick={runImport}>
                    {dataset.imported ? "Re-import" : "Import"}
                  </Button>
                )}
            {dataset.imported && (rights.canManage || rights.canRemove) && (
              <Tooltip title="Column names and formats, merged columns, tab and menu names">
                <Button icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)}>
                  Table settings
                </Button>
              </Tooltip>
            )}
            {dataset.imported && canEdit && (
              <>
                <Button icon={<InsertRowRightOutlined />} onClick={() => setAddingColumn(true)}>
                  Add column
                </Button>
                <Button type="primary" icon={<PlusOutlined />} onClick={() => openRecord(null, true)}>
                  Add row
                </Button>
              </>
            )}
          </>
        }
      />

      {!dataset.imported ? (
        <Card size="small" className="ucds-toolbar">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              isDeveloper
                ? `${dataset.fileCount} spreadsheet file(s) in this year's folder have not been imported yet.`
                : "This dataset has not been imported yet. Ask the system developer."
            }
          >
            {isDeveloper && (
              <Button type="primary" icon={<CloudUploadOutlined />} onClick={runImport}>
                Import now
              </Button>
            )}
          </Empty>
        </Card>
      ) : (
        <div className="table-container">
          <Card size="small" className="ucds-toolbar">
            {/* The workbook's sheets, as its tabs. */}
            {sheetTabs.length > 1 && (
              <ConfigProvider theme={accentTabs}>
                <Tabs
                  className="ds-sheet-tabs"
                  size="small"
                  activeKey={sheet || undefined}
                  onChange={switchSheet}
                  items={sheetTabs.map((s) => ({
                    key: s.name,
                    label: (
                      <span>
                        {s.label} <span className="ds-sheet-count">{fmt.format(s.rows)}</span>
                      </span>
                    ),
                  }))}
                />
              </ConfigProvider>
            )}
            <div className="ds-toolbar-row">
              <h4 className="total-count-label">
                Row Count: <strong>{fmt.format(data.total)}</strong>
                {q && <span className="ds-of"> of {fmt.format(currentSheet?.rows || 0)}</span>}
              </h4>
              <div className="ds-toolbar-controls">
                <Input
                  allowClear
                  size="small"
                  prefix={<SearchOutlined />}
                  placeholder={`Search ${sheet || "this sheet"}`}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  className="ds-search"
                />
                {(q || sort.by) && (
                  <Button
                    size="small"
                    onClick={() => {
                      setQuery("");
                      setSort({ by: null, dir: "asc" });
                      setPage(1);
                    }}
                  >
                    Reset
                  </Button>
                )}
                <Pagination
                  simple={{ readOnly: true }}
                  current={page}
                  total={data.total}
                  pageSize={pageSize}
                  onChange={setPage}
                  showSizeChanger={false}
                  size="small"
                  className="custom-pagination"
                />
                <div className="custom-page-size-selector-container">
                  <Select
                    size="small"
                    value={pageSize}
                    onChange={(v) => {
                      setPageSize(v);
                      setPage(1);
                    }}
                    options={[10, 25, 50, 100, 200].map((n) => ({ value: n, label: `${n} / page` }))}
                  />
                </div>
              </div>
            </div>
          </Card>

          {busy && (
            <div className="ucds-refresh-bar" role="progressbar" aria-label="Loading the rows">
              <span style={{ width: "60%" }} />
            </div>
          )}
          {error ? (
            <Card size="small">
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={error}>
                <Button icon={<ReloadOutlined />} onClick={loadRows}>
                  Try again
                </Button>
              </Empty>
            </Card>
          ) : (
            tableElement
          )}
        </div>
      )}

      {/* The row, in tabs, in the Monitoring Plan's record window (DatasetRecordWindow). */}
      <DatasetRecordWindow
        record={record}
        columns={allColumns}
        sheetLabel={sheetLabel}
        serial={serial}
        title={recordTitle}
        canEdit={canEdit}
        busy={busy}
        suggest={suggestValues}
        onClose={() => setRecord(null)}
        onEdit={() => openRecord(record.row, true)}
        onCancelEdit={() => (record?.row ? openRecord(record.row) : setRecord(null))}
        onSave={save}
        onDelete={() => remove(record.row)}
      />

      <Modal
        open={addingColumn}
        title={
          <Space>
            <InsertRowRightOutlined style={{ color: UCDS_ACCENT }} />
            Add a column to {sheet}
          </Space>
        }
        okText="Add column"
        okButtonProps={{ disabled: !newColumn.trim(), icon: <PlusOutlined /> }}
        confirmLoading={busy}
        onOk={addColumn}
        onCancel={() => {
          setAddingColumn(false);
          setNewColumn("");
        }}
        destroyOnHidden
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text type="secondary">The column is added to every row of this sheet, empty. Fill it in row by row afterwards.</Text>
          <Input autoFocus maxLength={80} placeholder="Column name" value={newColumn} onChange={(e) => setNewColumn(e.target.value)} onPressEnter={addColumn} />
        </Space>
      </Modal>

      {/* Column names and formats, merged columns, tab and menu names; removal (Developer). */}
      <DatasetSettingsModal
        open={settingsOpen}
        datasetKey={key}
        onClose={(result) => {
          setSettingsOpen(false);
          if (result?.removed) setNotFound(true);
        }}
      />

      {sheetViewOpen && (
        <DatasetSpreadsheet
          open={sheetViewOpen}
          onClose={() => {
            setSheetViewOpen(false);
            loadRows();
          }}
          datasetKey={key}
          year={activeYear}
          dataset={dataset}
          sheets={sheetTabs}
          initialSheet={sheet}
          canEdit={canEdit}
          exportOn={exportOn}
        />
      )}

      <Modal
        open={replacing !== null}
        title={
          <Space>
            <CloudUploadOutlined style={{ color: UCDS_ACCENT }} />
            Re-import {dataset.label} from Excel
          </Space>
        }
        okText="Replace and import"
        okButtonProps={{ danger: true, disabled: !replacing?.file }}
        confirmLoading={busy}
        onOk={replaceFromFile}
        onCancel={() => setReplacing(null)}
        destroyOnHidden
      >
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text type="secondary">The table’s rows for {activeYear} are replaced by the workbook’s. Its settings are kept for the columns still there; edits made here since the last import are lost.</Text>
          <WorkbookDrop file={replacing?.file || null} onFile={(file) => setReplacing({ file })} />
        </Space>
      </Modal>
    </div>
  );
};

export default DatasetPage;
