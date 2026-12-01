import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import {
  Button,
  Card,
  Col,
  ConfigProvider,
  Descriptions,
  Empty,
  Form,
  Input,
  Modal,
  Pagination,
  Popconfirm,
  Row,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import {
  CloseOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  EditOutlined,
  FileExcelOutlined,
  InsertRowRightOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
  SearchOutlined,
} from "@ant-design/icons";
import { message, modal } from "../../../shared/feedback";
import { fetchCurrentUser } from "../../../api/universeService";
import { useYear } from "../../../context/YearContext";
import { useUcdsSettings } from "../../../context/UcdsSettingsContext";
import { API_BASE_URL } from "../../../config/api";
import { withSessionToken } from "../../../shared/sessionToken";
import ErrorCard from "../../../shared/components/ErrorCard";
import ContentLoading from "../../../shared/components/ContentLoading";
import FloatingModal from "../../../shared/components/FloatingModal";
import { UcdsHeader } from "../ucdsTheme";
import { UCDS_ACCENT } from "../ucdsColors";
// The Monitoring Plan's own look: its page, toolbar, table and record window.
import "../province/province.css";
import "../province/provincemodal.css";
import "../province/ucds-modern.css";
import "./datasets.css";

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
  const lengths = rows.map((r) => String(r.data?.[column] ?? "").length).sort((a, b) => a - b);
  const typical = lengths.length ? lengths[Math.floor(lengths.length * 0.8)] : 0;
  const heading = Math.min(column.length, 28) * 7.2 + 26;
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
  const [form] = Form.useForm();
  const [addingColumn, setAddingColumn] = useState(false);
  const [newColumn, setNewColumn] = useState("");
  const requestId = useRef(0);
  const widths = useRef({});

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
    setSheet((s) => (s && body.dataset.sheets.some((x) => x.name === s) ? s : body.dataset.sheets[0]?.name || null));
  }, [key]);

  useEffect(() => {
    setPage(1);
    setQuery("");
    setSort({ by: null, dir: "asc" });
    setRecord(null);
    widths.current = {};
    setLoading(true);
    loadDataset().finally(() => setLoading(false));
  }, [loadDataset]);

  const loadRows = useCallback(async () => {
    if (!dataset?.imported || !sheet) {
      setData({ items: [], total: 0 });
      return;
    }
    const id = ++requestId.current;
    setBusy(true);
    try {
      const params = new URLSearchParams({ sheet, page: String(page), pageSize: String(pageSize) });
      if (q) params.set("q", q);
      if (sort.by) {
        params.set("sortBy", sort.by);
        params.set("sortDir", sort.dir);
      }
      const res = await api(`/api/ucds/datasets/${encodeURIComponent(key)}/rows?${params}`);
      const body = await res.json().catch(() => ({}));
      if (id !== requestId.current) return; // a newer request has superseded this one
      if (!res.ok) {
        setError(body.message || "Could not load rows.");
        return;
      }
      setError(null);
      setData({ items: body.items || [], total: body.total || 0 });
    } catch {
      if (id === requestId.current) setError("Could not reach the server to load the rows.");
    } finally {
      if (id === requestId.current) setBusy(false);
    }
  }, [dataset, sheet, page, pageSize, q, sort, key]);

  useEffect(() => {
    loadRows();
  }, [loadRows]);

  const currentSheet = useMemo(() => dataset?.sheets?.find((s) => s.name === sheet) || null, [dataset, sheet]);
  const sheetColumns = useMemo(() => currentSheet?.columns || [], [currentSheet]);

  // Widths are worked out once per sheet, from the first page that has rows.
  // (Only from this sheet's rows: just after a switch the table still holds the last sheet's.)
  if (sheet && data.items[0]?.sheet === sheet && !widths.current[sheet]) {
    widths.current[sheet] = Object.fromEntries(sheetColumns.map((c) => [c, widthFor(c, data.items)]));
  }

  const columns = useMemo(() => {
    const w = widths.current[sheet] || {};
    return [
      {
        title: "#",
        key: "__n",
        dataIndex: "n",
        width: 62,
        fixed: "left",
        className: "ds-n",
        render: (n) => <span className="ds-n-value">{n}</span>,
      },
      ...sheetColumns.map((c) => ({
        title: c,
        dataIndex: ["data", c],
        key: c,
        width: w[c] || widthFor(c, []),
        sorter: true,
        sortOrder: sort.by === c ? (sort.dir === "asc" ? "ascend" : "descend") : null,
        render: (v) =>
          blank(v) ? (
            <Text type="secondary">—</Text>
          ) : (
            <div className="ds-cell" title={String(v)}>
              {String(v)}
            </div>
          ),
      })),
    ];
    // widths.current changes with data.items, which re-renders this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetColumns, sort, sheet, data.items]);

  const tableWidth = columns.reduce((sum, c) => sum + (c.width || 120), 0);

  const openRecord = (row, editing = false) => {
    form.resetFields();
    form.setFieldsValue(row ? { ...row.data } : {});
    setRecord({ row, editing });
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
        setRecord({ row: { ...record.row, data: { ...record.row.data, ...values } }, editing: false });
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
            {dataset.imported && exportOn && (
              <Button
                icon={<FileExcelOutlined />}
                href={withSessionToken(`${API_BASE_URL}/api/ucds/datasets/${encodeURIComponent(key)}/export.csv${sheet ? `?sheet=${encodeURIComponent(sheet)}` : ""}`)}
              >
                Export CSV
              </Button>
            )}
            {isDeveloper && (
              <Button icon={<CloudUploadOutlined />} onClick={runImport}>
                {dataset.imported ? "Re-import" : "Import"}
              </Button>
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
            {dataset.sheets.length > 1 && (
              <ConfigProvider theme={accentTabs}>
                <Tabs
                  className="ds-sheet-tabs"
                  size="small"
                  activeKey={sheet || undefined}
                  onChange={switchSheet}
                  items={dataset.sheets.map((s) => ({
                    key: s.name,
                    label: (
                      <span>
                        {s.name} <span className="ds-sheet-count">{fmt.format(s.rows)}</span>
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
            <Table
              size="small"
              bordered
              rowKey="_id"
              className="custom-table ucds-table dataset-table"
              tableLayout="fixed"
              loading={busy && !data.items.length}
              columns={columns}
              dataSource={data.items}
              scroll={{ x: tableWidth, y: "calc(100vh - 360px)" }}
              pagination={false}
              // A double-click opens the row, as a record does on the Monitoring Plan.
              onRow={(row) => ({ onDoubleClick: () => openRecord(row) })}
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
          )}
        </div>
      )}

      {/* The row, in the Monitoring Plan's record window. */}
      <FloatingModal
        open={record !== null}
        title={
          <span>
            <span className="ds-record-serial">{record?.row ? `#${record.row.n}` : "New row"}</span>
            <strong>{record?.row ? recordTitle : ""}</strong>
          </span>
        }
        extra={sheet ? <Tag color="blue" style={{ marginInlineEnd: 0 }}>{sheet}</Tag> : null}
        onCancel={() => setRecord(null)}
        width={1100}
        height="min(86vh, 900px)"
        maxHeight="min(86vh, 900px)"
        bodyStyle={{ overflow: "hidden", display: "flex", flexDirection: "column" }}
        resizable={false}
        top={40}
        className="ucds-record-modal"
      >
        {record && (
          <div className="ucds-record ds-record">
            <ConfigProvider theme={{ components: { Tabs: { ...accentTabs.components.Tabs, titleFontSize: 16 } } }}>
              <Tabs
                className="ucds-record-tabs"
                items={[
                  {
                    key: "details",
                    label: record.editing ? (record.row ? "Edit row" : "New row") : "Row details",
                    children: record.editing ? (
                      <Form form={form} layout="vertical" onFinish={save} className="ds-record-form">
                        <Row gutter={16}>
                          {sheetColumns.map((c) => (
                            <Col key={c} xs={24} md={12}>
                              <Form.Item name={c} label={c}>
                                <Input allowClear placeholder={c} />
                              </Form.Item>
                            </Col>
                          ))}
                        </Row>
                      </Form>
                    ) : (
                      <Descriptions bordered size="small" column={{ xs: 1, md: 2 }} className="ds-record-details">
                        {sheetColumns.map((c) => (
                          <Descriptions.Item key={c} label={c}>
                            {blank(record.row?.data?.[c]) ? <Text type="secondary">—</Text> : String(record.row.data[c])}
                          </Descriptions.Item>
                        ))}
                      </Descriptions>
                    ),
                  },
                ]}
              />
            </ConfigProvider>

            {/* The row's actions, fixed at the foot of the window. */}
            <div className="ucds-record-footer">
              <span className="ucds-record-footer__note">
                {record.editing
                  ? record.row
                    ? "Editing — save to keep the changes."
                    : `A new row on ${sheet}.`
                  : canEdit
                    ? "Viewing. Edit to change the row."
                    : "Viewing (read only)."}
              </span>
              <Space size={8} wrap>
                {record.editing ? (
                  <>
                    <Button icon={<CloseOutlined />} onClick={() => (record.row ? openRecord(record.row) : setRecord(null))}>
                      Cancel
                    </Button>
                    <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={() => form.submit()}>
                      Save
                    </Button>
                  </>
                ) : (
                  canEdit && (
                    <>
                      <Popconfirm
                        title="Delete this row?"
                        description="It is removed from this year's dataset. It cannot be undone."
                        okText="Delete"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => remove(record.row)}
                      >
                        <Button danger icon={<DeleteOutlined />}>
                          Delete
                        </Button>
                      </Popconfirm>
                      <Button type="primary" icon={<EditOutlined />} onClick={() => openRecord(record.row, true)}>
                        Edit
                      </Button>
                    </>
                  )
                )}
              </Space>
            </div>
          </div>
        )}
      </FloatingModal>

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
    </div>
  );
};

export default DatasetPage;
