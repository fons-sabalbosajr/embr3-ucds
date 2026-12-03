import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { Alert, Button, Card, Checkbox, Input, Popover, Segmented, Select, Space, Table, Tag, Tooltip, Typography } from "antd";
import { ClearOutlined, CloseOutlined, ColumnWidthOutlined, CopyOutlined, ExpandAltOutlined, FileExcelOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, SettingOutlined, TableOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { message } from "../../shared/feedback";
import { copyText } from "../../shared/copyText";
import ErrorCard from "../../shared/components/ErrorCard";
import ContentLoading from "../../shared/components/ContentLoading";
import EstablishmentsMapButton from "../../shared/components/EstablishmentsMapButton";
import { pointOf } from "../../shared/mapPoints";
import { useTheme } from "../../theme/ThemeProvider";
import { exportDocket, exportSelected, listCases, updateCase } from "./legalService";
import LegalTableSettings from "./LegalTableSettings";
import { useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import LegalCaseWindow from "./LegalCaseWindow";
import NewCaseModal from "./NewCaseModal";
import LegalSpreadsheet from "./LegalSpreadsheet";
import { FieldValue, MergedCell, blank, valueText } from "./legalFormat";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The Legal Docket's table (3 Dec 2026): a province's sheet of the workbook,
// all of them together (CONSOLIDATED), or the cases before the PAB.
//
// The workbook's bands head the columns (Report, NOV, Violation, Technical
// conference…); which sections show is chosen, the case's essentials always.
// Search, filters and sorting work on the whole docket in the browser. A
// double-click opens the case; the docket number opens its Drive folder.
// ---------------------------------------------------------------------------

const VIEWS = {
  pab: { title: "PAB cases", description: "Cases with a DENR-PAB case number or endorsed to the PAB.", match: (r) => !blank(r.pabCaseNo) || !blank(r.pabEndorsed) || /PAB/i.test(String(r.status || "")) },
};
const PAGE_SIZES = [25, 50, 100, 200, 500];

export default function LegalCasesPage({ view }) {
  const { year: yearParam, province: provinceParam } = useParams();
  const year = Number(yearParam);
  const province = view ? "all" : provinceParam || "all";
  const { meta, field, can, isLoading: metaLoading } = useLegalMeta();
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const key = ["legal", "cases", year, province];
  const { data: rows = [], isLoading, error, refetch, isFetching } = useQuery({ queryKey: key, queryFn: () => listCases(year, province), enabled: Number.isInteger(year) });

  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState({ status: [], reportType: [], caseHandler: [], law: [], month: [], province: [] });
  const [sections, setSections] = useState(["case", "firm", "report", "violation", "tc"]);
  // Fields read together in one column (merged), or one column each.
  const [merged, setMerged] = useState(true);
  const [sort, setSort] = useState({ key: null, order: null });
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);
  const [openId, setOpenId] = useState(null);
  const [openRow, setOpenRow] = useState(null);
  const [adding, setAdding] = useState(false);
  const [exporting, setExporting] = useState(false);
  // The docket as a spreadsheet (LegalSpreadsheet).
  const [sheetOpen, setSheetOpen] = useState(false);
  // The cases ticked, and what is done to them together.
  const [selected, setSelected] = useState([]);
  const [bulkStatus, setBulkStatus] = useState(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  // The tables' settings (Table settings): every legal user's defaults — a
  // province's own where it has them, else the shared ones.
  const [settingsOpen, setSettingsOpen] = useState(false);
  const ownSettings = !view && province !== "all" ? meta?.settings?.tableByProvince?.[province] : null;
  const ts = ownSettings || meta?.settings?.table;
  useEffect(() => {
    if (!ts) return;
    setMerged(ts.merged);
    setSections(ts.sections);
    setPageSize(ts.pageSize);
  }, [ts]);
  // ?open=<case id>: a case opened from elsewhere (an establishment's record in the Universe Central DB).
  const [params, setParams] = useSearchParams();
  useEffect(() => {
    const id = params.get("open");
    if (!id) return;
    setOpenId(id);
    params.delete("open");
    setParams(params, { replace: true });
  }, [params, setParams]);

  const viewDef = view ? VIEWS[view] : null;
  const base = useMemo(() => (viewDef ? rows.filter(viewDef.match) : rows), [rows, viewDef]);

  // The values each filter offers, from the docket itself.
  const optionsOf = (k) => [...new Set(base.map((r) => String(r[k] || "").trim()).filter(Boolean))].sort().map((v) => ({ value: v, label: v }));
  const months = [...new Set(base.map((r) => /^(\d{4}-\d{2})/.exec(r.dateDocketed || "")?.[1]).filter(Boolean))].sort().map((m) => ({ value: m, label: new Date(`${m}-01T00:00:00`).toLocaleString("en-US", { month: "long", year: "numeric" }) }));
  const laws = meta?.fields.filter((f) => f.section === "violation") || [];

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const searchKeys = ["docketNo", "pabCaseNo", "iisNo", "company", "address", "municipality", "status", "natureOfBusiness", "remarks"];
    let list = base.filter((r) => {
      if (q && !searchKeys.some((k) => String(r[k] || "").toLowerCase().includes(q))) return false;
      for (const k of ["status", "reportType", "caseHandler", "province"]) if (filters[k].length && !filters[k].includes(String(r[k] || "").trim())) return false;
      if (filters.law.length && !filters.law.some((k) => !blank(r[k]))) return false;
      if (filters.month.length && !filters.month.includes(/^(\d{4}-\d{2})/.exec(r.dateDocketed || "")?.[1])) return false;
      return true;
    });
    if (sort.key && sort.order) {
      const f = field?.[sort.key];
      const val = (r) => (sort.key === "daysProcessed" ? r.daysProcessed ?? -1 : sort.key === "docketNo" ? `${r.province}|${String(r.seq || 0).padStart(6, "0")}` : f ? valueText(f, r).toLowerCase() : String(r[sort.key] || "").toLowerCase());
      const dir = sort.order === "ascend" ? 1 : -1;
      list = [...list].sort((a, b) => {
        const x = val(a);
        const y = val(b);
        if (typeof x === "number" && typeof y === "number") return (x - y) * dir;
        if (f?.type === "date") return String(a[sort.key] || "").localeCompare(String(b[sort.key] || "")) * dir;
        return String(x).localeCompare(String(y), undefined, { numeric: true }) * dir;
      });
    }
    return list;
  }, [base, search, filters, sort, field]);

  if (metaLoading) return <ContentLoading />;
  if (!meta) return <ErrorCard title="The Legal Docket could not be loaded." />;
  if (error) return <ErrorCard title="The docket could not be read." description={error?.response?.data?.message} />;

  const provinceLabel = province === "all" ? "All provinces" : meta.provinces.find((p) => p.key === province)?.label || province;
  const title = viewDef ? `${viewDef.title} — ${year}` : `${provinceLabel} — ${year}`;
  const filtered = search || Object.values(filters).some((v) => v.length);

  // The columns: the province (all), then the sections chosen, grouped under their headings.
  const hidden = new Set(ts?.hidden || []);
  const columnOf = (f) => ({
    key: f.key,
    dataIndex: f.key,
    width: ts?.widths?.[f.key] || f.width || 130,
    title: <Tooltip title={f.hint}>{ts?.labels?.[f.key] || f.label.replace(/^(NOV|CPD|EMED|Order|Resolution|Position paper|Motion for reconsideration) — /, "")}</Tooltip>,
    ellipsis: f.type !== "multi",
    sorter: true,
    sortOrder: sort.key === f.key ? sort.order : null,
    fixed: f.key === "docketNo" && ts?.freezeDocket !== false ? "left" : undefined,
    render: (_, r) => <FieldValue field={f} row={r} holidays={meta.settings.holidays} />,
  });
  // A merged column (server schema.js MERGES): its fields in one cell, sorted by the first.
  const mergedColumnOf = (m) => ({
    key: m.fields[0],
    width: ts?.widths?.[m.key] || m.width || 220,
    title: <Tooltip title={`Merged: ${m.fields.map((k) => field[k]?.label).join(", ")}`}>{m.label}</Tooltip>,
    sorter: true,
    sortOrder: sort.key === m.fields[0] ? sort.order : null,
    fixed: m.fields.includes("docketNo") && ts?.freezeDocket !== false ? "left" : undefined,
    render: (_, r) => <MergedCell merge={m} row={r} field={field} holidays={meta.holidays} />,
  });
  // The merges switched on (Table settings), each without its hidden fields.
  const merges = meta.merges.filter((m) => !ts?.merges || ts.merges.includes(m.key)).map((m) => ({ ...m, fields: m.fields.filter((k) => !hidden.has(k)) })).filter((m) => m.fields.length);
  const inMerge = new Set(merges.flatMap((m) => m.fields));
  const groups = meta.sections
    .filter((s) => sections.includes(s.key))
    .map((s) => {
      const fields = meta.fields.filter((f) => f.section === s.key && f.type !== "register" && !hidden.has(f.key) && (f.table || !["case", "firm", "report", "violation", "tc"].includes(s.key)));
      const children = merged
        ? [...merges.filter((m) => m.section === s.key).map(mergedColumnOf), ...fields.filter((f) => !inMerge.has(f.key)).map(columnOf)]
        : fields.map(columnOf);
      return children.length ? { key: s.key, title: s.label, children } : null;
    })
    .filter(Boolean);
  const columns = [
    {
      key: "__open",
      width: 44,
      fixed: "left",
      align: "center",
      render: (_, r) => (
        <Tooltip title="Open the case">
          <Button size="small" type="text" icon={<ExpandAltOutlined />} onClick={() => { setOpenRow(r); setOpenId(r.id); }} />
        </Tooltip>
      ),
    },
    ...(province === "all" ? [{ key: "province", dataIndex: "province", title: "Province", width: 110, fixed: "left", sorter: true, sortOrder: sort.key === "province" ? sort.order : null, render: (v) => meta.provinces.find((p) => p.key === v)?.label }] : []),
    ...groups,
  ];
  const flat = columns.flatMap((c) => c.children || [c]);
  const scrollX = flat.reduce((a, c) => a + (c.width || 120), 0);

  const points = shown
    .map((r) => {
      const p = pointOf(r.latitude, r.longitude);
      return p ? { key: r.id, ...p, title: r.company || r.docketNo, serial: r.docketNo, address: r.address, group: meta.provinces.find((x) => x.key === r.province)?.label } : null;
    })
    .filter(Boolean);

  const doExport = async () => {
    setExporting(true);
    try {
      const n = await exportDocket(year, province);
      message.success(`Exported ${n.toLocaleString("en-US")} cases in the workbook's layout.`);
    } catch (e) {
      message.error(e?.response?.data?.message || "The docket could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  // What is done to the ticked cases together.
  const picked = rows.filter((r) => selected.includes(r.id));
  const setStatusOfPicked = async () => {
    if (!bulkStatus) return;
    setBulkBusy(true);
    let done = 0;
    try {
      for (const r of picked) {
        if (r.status === bulkStatus) continue;
        await updateCase(year, r.id, { status: bulkStatus });
        done += 1;
      }
      message.success(`${done} case(s) set to ${bulkStatus}.`);
      setSelected([]);
      setBulkStatus(null);
    } catch (e) {
      message.error(`${done} done; then: ${e?.response?.data?.message || "a case could not be changed"}.`);
    } finally {
      setBulkBusy(false);
      queryClient.invalidateQueries({ queryKey: ["legal"] });
    }
  };
  const exportPicked = async () => {
    setExporting(true);
    try {
      const n = await exportSelected(year, selected);
      message.success(`Exported the ${n.toLocaleString("en-US")} cases ticked, in the workbook's layout.`);
    } catch (e) {
      message.error(e?.response?.data?.message || "The cases could not be exported.");
    } finally {
      setExporting(false);
    }
  };
  const copyPicked = async () => {
    const keys = ["docketNo", "pabCaseNo", "iisNo", "company", "address", "municipality", "status", "dateDocketed", "tcScheduled"];
    const lines = [keys.map((k) => field[k]?.label), ...picked.map((r) => keys.map((k) => valueText(field[k], r).replace(/[\t\n]/g, " ")))].map((l) => l.join("\t")).join("\n");
    if (await copyText(lines)) message.success(`Copied ${picked.length} case(s) — paste them into Excel.`);
    else message.error("The browser would not copy it — use Export instead.");
  };

  const sectionPicker = (
    <div className="lg-sections-pick">
      <Checkbox.Group value={sections} onChange={(v) => setSections(v.length ? v : ["case"])} options={meta.sections.map((s) => ({ value: s.key, label: s.label }))} />
      <Space>
        <Button size="small" onClick={() => setSections(meta.sections.map((s) => s.key))}>All sections</Button>
        <Button size="small" onClick={() => setSections(["case", "firm", "report", "violation", "tc"])}>The essentials</Button>
      </Space>
    </div>
  );

  const filterSelect = (k, placeholder, options, width = 180) => (
    <Select mode="multiple" allowClear maxTagCount="responsive" placeholder={placeholder} value={filters[k]} onChange={(v) => { setFilters((f) => ({ ...f, [k]: v })); setPage(1); }} options={options} style={{ width }} showSearch />
  );

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={title}
        description={viewDef?.description || `${base.length.toLocaleString("en-US")} cases${province === "all" ? " in all provinces" : ""} · ${base.filter((r) => !blank(r.pabCaseNo)).length.toLocaleString("en-US")} with a DENR-PAB case no.`}
        actions={
          <>
            <Tooltip title="Read the docket again">
              <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
            </Tooltip>
            <Button icon={<TableOutlined />} onClick={() => setSheetOpen(true)} disabled={!base.length}>
              Spreadsheet
            </Button>
            {/* The table's settings: a province's own, or the shared ones (LegalTableSettings). */}
            <Tooltip title={province !== "all" ? `Columns, labels, widths, merged columns and display — for ${provinceLabel}, or every docket table` : "Columns, labels, widths, merged columns and display — for every docket table"}>
              <Button icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)}>
                Table settings
                {ownSettings && <Tag color="purple" bordered={false} style={{ marginInlineStart: 6, marginInlineEnd: 0 }}>own</Tag>}
              </Button>
            </Tooltip>
            <EstablishmentsMapButton points={points} total={shown.length} title={`${title} — on the map`} dark={isDark} onOpen={(id) => { setOpenRow(rows.find((r) => r.id === id)); setOpenId(id); }} />
            <Button icon={<FileExcelOutlined />} onClick={doExport} loading={exporting}>
              Export to Excel
            </Button>
            {can("edit") && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>
                Open a case
              </Button>
            )}
          </>
        }
      />

      <Card size="small" className="ucds-toolbar lg-toolbar">
        <Space wrap size={8}>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Docket, PAB or IIS no., company, address" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} style={{ width: 280 }} />
          {province === "all" && filterSelect("province", "Province", meta.provinces.map((p) => ({ value: p.key, label: p.label })), 150)}
          {filterSelect("status", "Status", optionsOf("status"), 220)}
          {filterSelect("reportType", "Report type", optionsOf("reportType"), 160)}
          {filterSelect("caseHandler", "Case handler", optionsOf("caseHandler"), 160)}
          {filterSelect("law", "Violation under", laws.map((f) => ({ value: f.key, label: f.label })), 170)}
          {filterSelect("month", "Docketed in", months, 170)}
          <Segmented value={merged ? "merged" : "single"} onChange={(v) => setMerged(v === "merged")} options={[{ value: "merged", label: "Merged columns" }, { value: "single", label: "One per field" }]} />
          <Popover content={sectionPicker} trigger="click" title="Sections shown">
            <Button icon={<ColumnWidthOutlined />}>Sections</Button>
          </Popover>
          {filtered && (
            <Button icon={<ClearOutlined />} onClick={() => { setSearch(""); setFilters({ status: [], reportType: [], caseHandler: [], law: [], month: [], province: [] }); }}>
              Reset
            </Button>
          )}
          <Text type="secondary">
            <b>{shown.length.toLocaleString("en-US")}</b>
            {filtered ? ` of ${base.length.toLocaleString("en-US")}` : ""} cases
          </Text>
        </Space>
      </Card>

      {!rows.length && !isLoading && can("manage") && (
        <Alert type="info" showIcon style={{ marginBottom: 8 }} message={`No cases in the ${year} docket yet.`} description="Import them from the docketing workbook in Legal Docket › Tools, or open the first case." />
      )}

      {/* The cases ticked: what is done to them together. */}
      {selected.length > 0 && (
        <div className="lg-selection-bar">
          <Text strong>{selected.length.toLocaleString("en-US")} ticked</Text>
          {can("edit") && (
            <Space.Compact>
              <Select size="small" placeholder="Set their status to…" value={bulkStatus} onChange={setBulkStatus} options={(meta.settings.lists.statuses || []).map((v) => ({ value: v, label: v }))} style={{ width: 260 }} showSearch allowClear />
              <Button size="small" type="primary" disabled={!bulkStatus} loading={bulkBusy} onClick={setStatusOfPicked}>
                Apply
              </Button>
            </Space.Compact>
          )}
          <Button size="small" icon={<FileExcelOutlined />} loading={exporting} onClick={exportPicked}>
            Export to Excel
          </Button>
          <Button size="small" icon={<CopyOutlined />} onClick={copyPicked}>
            Copy
          </Button>
          <Button size="small" type="text" icon={<CloseOutlined />} onClick={() => setSelected([])}>
            Clear
          </Button>
        </div>
      )}

      <Table
        size="small"
        bordered
        rowKey="id"
        className="custom-table ucds-table lg-table"
        rowSelection={{ selectedRowKeys: selected, onChange: setSelected, preserveSelectedRowKeys: true, fixed: true, columnWidth: 40, selections: [Table.SELECTION_ALL, Table.SELECTION_INVERT, Table.SELECTION_NONE] }}
        loading={isLoading}
        columns={columns}
        dataSource={shown}
        scroll={{ x: scrollX, y: "calc(100vh - 330px)" }}
        onChange={(pagination, _f, sorter) => {
          if (pagination.current !== page) setPage(pagination.current);
          if (pagination.pageSize !== pageSize) setPageSize(pagination.pageSize);
          const s = Array.isArray(sorter) ? sorter[0] : sorter;
          setSort(s?.order ? { key: s.columnKey, order: s.order } : { key: null, order: null });
        }}
        pagination={{ current: page, pageSize, pageSizeOptions: PAGE_SIZES, showSizeChanger: true, size: "small", showTotal: (t) => `${t.toLocaleString("en-US")} cases` }}
        onRow={(r) => ({ onDoubleClick: () => { setOpenRow(r); setOpenId(r.id); } })}
        rowClassName={(r) => (r.status && meta.settings.closedStatuses?.includes(r.status) ? "lg-row-closed" : "")}
      />

      <LegalCaseWindow
        year={year}
        caseId={openId}
        initial={openRow}
        onClose={() => setOpenId(null)}
        onSaved={(c) => queryClient.setQueryData(key, (old) => (old || []).map((r) => (r.id === c.id ? c : r)))}
        onDeleted={(id) => {
          queryClient.setQueryData(key, (old) => (old || []).filter((r) => r.id !== id));
          setOpenId(null);
        }}
      />
      <LegalTableSettings open={settingsOpen} onClose={() => setSettingsOpen(false)} province={province !== "all" && !view ? province : null} />
      {sheetOpen && (
        <LegalSpreadsheet
          open={sheetOpen}
          onClose={() => setSheetOpen(false)}
          year={year}
          province={province}
          title={title}
          rows={base}
          onSaved={(c) => c && queryClient.setQueryData(key, (old) => (old || []).map((r) => (r.id === c.id ? c : r)))}
        />
      )}
      <NewCaseModal
        open={adding}
        year={year}
        province={province !== "all" ? province : null}
        onClose={() => setAdding(false)}
        onCreated={(c) => {
          setAdding(false);
          queryClient.invalidateQueries({ queryKey: ["legal", "cases", year] });
          setOpenRow(c);
          setOpenId(c.id);
        }}
      />
    </div>
  );
}

