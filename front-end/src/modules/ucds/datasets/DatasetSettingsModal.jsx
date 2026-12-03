import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, AutoComplete, Button, Col, Empty, Form, Input, InputNumber, Modal, Popconfirm, Row, Select, Space, Switch, Table, Tabs, Tag, Typography } from "antd";
import { ColumnWidthOutlined, DeleteOutlined, FileExcelOutlined, MergeCellsOutlined, PlusOutlined, SaveOutlined, SettingOutlined, TableOutlined } from "@ant-design/icons";
import { message } from "../../../shared/feedback";
import { API_BASE_URL } from "../../../config/api";
import ContentLoading from "../../../shared/components/ContentLoading";
import { ALIGN_OPTIONS, FORMAT_OPTIONS, SEPARATORS, alignOf, groupOf, serialOf } from "./datasetFormat";
import { UCDS_ACCENT } from "../ucdsColors";
import { announceDatasetsChanged } from "../../../shared/workbookUpload";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A year table's settings (Universe Central DB > Data Management, or the
// table's own Settings button): its menu name; per sheet the tab's name and
// whether it shows; per column its label, its format and whether it shows;
// and columns merged into one under a name of their own. The Developer may
// also remove the table. Saved on the server (PUT …/settings), which checks
// every value against the table's sheets and columns.
//
// Also per sheet: its Serial No (the column it is numbered by, or the row's
// place), the record window's tab each column goes in, and adding or
// deleting columns — which change the rows, so the settings in hand are saved
// first and read again after.
// ---------------------------------------------------------------------------

/**
 * A text field that keeps its own value while it is typed in and hands it to
 * the settings when it is left (or on Enter). Typing in one label used to
 * re-render the whole column table — every input, select and switch of up to
 * 56 columns — on each key.
 */
const CommitInput = ({ value, onCommit, ...rest }) => {
  const [text, setText] = useState(value ?? "");
  useEffect(() => setText(value ?? ""), [value]);
  return (
    <Input
      {...rest}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== (value ?? "") && onCommit(text)}
      onPressEnter={(e) => e.currentTarget.blur()}
    />
  );
};

const DEFAULT_TABS = ["General information", "Permits and clearances", "Monitoring", "Other details"];

/** Settings as edited here: every column with its tab, every sheet with its Serial No. */
const withDefaults = (settings) => ({
  ...settings,
  sheets: settings.sheets.map((sh) => ({
    ...sh,
    serial: serialOf(sh),
    columns: sh.columns.map((c) => ({ ...c, group: groupOf(c), align: alignOf(c) })),
  })),
});

const api = (path, options = {}) => fetch(`${API_BASE_URL}${path}`, { credentials: "include", ...options });

export { announceDatasetsChanged };

const DatasetSettingsModal = ({ open, year, datasetKey, onClose }) => {
  const [draft, setDraft] = useState(null);
  // The merges the server suggests per sheet, for the columns not merged yet.
  const [suggested, setSuggested] = useState({});
  const [rights, setRights] = useState({ canManage: false, canRemove: false });
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);
  const [sheet, setSheet] = useState(null);
  const [adding, setAdding] = useState({ name: "", format: "text", group: "" });
  const [working, setWorking] = useState(false);
  // The left rail: "__table" (the table itself) or a sheet; and each sheet's inner tab.
  const [pane, setPane] = useState("__table");
  const [inner, setInner] = useState("sheet");
  const query = year ? `?year=${encodeURIComponent(year)}` : "";
  const base = `/api/ucds/datasets/${encodeURIComponent(datasetKey)}`;

  const load = useCallback(async () => {
    const res = await api(`${base}/settings${query}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.message || "Could not load the table's settings.");
    setDraft(withDefaults(body.settings));
    setSuggested(body.suggested || {});
    setRights({ canManage: Boolean(body.canManage), canRemove: Boolean(body.canRemove) });
    const first = body.settings.sheets[0]?.name || null;
    setSheet((s) => (s && body.settings.sheets.some((x) => x.name === s) ? s : first));
    setPane((p) => (p !== "__table" && body.settings.sheets.some((x) => x.name === p) ? p : first || "__table"));
  }, [base, query]);

  useEffect(() => {
    if (!open || !datasetKey) return;
    setDraft(null);
    setError(null);
    setSheet(null);
    load().catch((e) => setError(e.message));
  }, [open, datasetKey, load]);

  /** Save the settings in hand; the server's answer, or null when they were not saved. */
  const persist = async () => {
    const res = await api(`${base}/settings${query}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: draft.label, sheets: draft.sheets }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message.error(body.message || "Could not save the settings.");
      return null;
    }
    return body;
  };

  /** Add or delete a column: the settings in hand saved first, then the change, then read again. */
  const changeColumns = async (path, payload, done) => {
    setWorking(true);
    try {
      if (!(await persist())) return;
      const res = await api(`${base}/settings/${path}${query}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sheet, ...payload }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        message.error(body.message || "The column could not be changed.");
        return;
      }
      message.success(done(body));
      await load();
      announceDatasetsChanged();
    } finally {
      setWorking(false);
    }
  };

  const addColumn = () => {
    const name = adding.name.trim();
    if (!name) return;
    changeColumns("columns", { name, label: name, format: adding.format, group: adding.group }, (b) => {
      setAdding((a) => ({ name: "", format: "text", group: a.group }));
      return `Column "${b.column}" added, empty on every row.`;
    });
  };
  const deleteColumn = (c) => changeColumns("columns/delete", { column: c.key }, (b) => `Column "${c.label}" deleted from ${(b.rows || 0).toLocaleString()} rows.`);

  const readOnly = !rights.canManage;
  const current = useMemo(() => draft?.sheets.find((s) => s.name === sheet) || null, [draft, sheet]);

  const patchSheet = (name, fn) => setDraft((d) => ({ ...d, sheets: d.sheets.map((s) => (s.name === name ? fn(s) : s)) }));
  const patchColumn = (key, change) => patchSheet(sheet, (s) => ({ ...s, columns: s.columns.map((c) => (c.key === key ? { ...c, ...change } : c)) }));
  const patchMerge = (id, change) => patchSheet(sheet, (s) => ({ ...s, merges: s.merges.map((m) => (m.id === id ? { ...m, ...change } : m)) }));

  const save = async () => {
    setSaving(true);
    try {
      const body = await persist();
      if (!body) return;
      message.success("Table settings saved.");
      announceDatasetsChanged();
      onClose?.(body.settings);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const res = await api(`/api/ucds/datasets/${encodeURIComponent(datasetKey)}${query}`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ year }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message.error(body.message || "Could not remove the table.");
      return;
    }
    message.success(`${draft?.label || "The table"} was removed (${(body.deletedRows || 0).toLocaleString()} rows).`);
    announceDatasetsChanged();
    onClose?.({ removed: true });
  };

  const columnOptions = (current?.columns || []).map((c) => ({ value: c.key, label: c.label === c.key ? c.key : `${c.label} (${c.key})` }));
  // The tabs to choose from: the four kinds, and every tab already named on the sheet.
  const tabOptions = [...new Set([...DEFAULT_TABS, ...(current?.columns || []).map((c) => c.group).filter(Boolean)])].map((value) => ({ value }));

  const columnTable = current && (
    <Table
      size="middle"
      bordered
      rowKey="key"
      pagination={false}
      scroll={{ x: 1180, y: 520 }}
      virtual
      dataSource={current.columns}
      className="ds-settings-columns"
      columns={[
        { title: "Column in the file", dataIndex: "key", width: 210, fixed: "left", render: (v) => <Text code className="ds-settings-key">{v}</Text> },
        {
          title: "Label on the screen",
          dataIndex: "label",
          width: 230,
          render: (v, c) => <CommitInput value={v} disabled={readOnly} maxLength={120} onCommit={(label) => patchColumn(c.key, { label })} />,
        },
        {
          title: "Format",
          dataIndex: "format",
          width: 200,
          render: (v, c) => <Select value={v} disabled={readOnly} options={FORMAT_OPTIONS} onChange={(format) => patchColumn(c.key, { format })} style={{ width: "100%" }} />,
        },
        {
          title: "Align",
          dataIndex: "align",
          width: 104,
          render: (v, c) => <Select value={v} disabled={readOnly} options={ALIGN_OPTIONS} onChange={(align) => patchColumn(c.key, { align })} style={{ width: "100%" }} />,
        },
        {
          title: (
            <span>
              <ColumnWidthOutlined /> Width
            </span>
          ),
          dataIndex: "width",
          width: 120,
          render: (v, c) => (
            <InputNumber value={v ?? null} disabled={readOnly} min={60} max={800} step={10} placeholder="Auto" addonAfter="px" onChange={(width) => patchColumn(c.key, { width: width || null })} style={{ width: "100%" }} />
          ),
        },
        {
          title: "Tab in the record window",
          dataIndex: "group",
          width: 210,
          render: (v, c) => (
            <AutoComplete value={v} disabled={readOnly} options={tabOptions} onChange={(group) => patchColumn(c.key, { group })} filterOption={(input, o) => o.value.toLowerCase().includes(input.toLowerCase())} style={{ width: "100%" }} placeholder="Tab" />
          ),
        },
        {
          title: "Shown",
          dataIndex: "hidden",
          width: 74,
          align: "center",
          render: (v, c) => <Switch checked={!v} disabled={readOnly} onChange={(on) => patchColumn(c.key, { hidden: !on })} />,
        },
        ...(readOnly
          ? []
          : [
              {
                title: "",
                key: "delete",
                width: 52,
                align: "center",
                fixed: "right",
                render: (_, c) => (
                  <Popconfirm
                    title={`Delete the column "${c.label}"?`}
                    description="Its values are deleted from every row of this sheet. It cannot be undone."
                    okText="Delete column"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => deleteColumn(c)}
                    disabled={current.columns.length <= 1}
                  >
                    <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Delete ${c.label}`} disabled={working || current.columns.length <= 1} />
                  </Popconfirm>
                ),
              },
            ]),
      ]}
    />
  );

  const addColumnRow = current && !readOnly && (
    <div className="ds-settings-add">
      <Text strong>
        <PlusOutlined /> Add a column
      </Text>
      <Input placeholder="New column's name" value={adding.name} maxLength={80} onChange={(e) => setAdding((a) => ({ ...a, name: e.target.value }))} onPressEnter={addColumn} style={{ width: 260 }} />
      <Select value={adding.format} options={FORMAT_OPTIONS} onChange={(format) => setAdding((a) => ({ ...a, format }))} style={{ width: 210 }} />
      <AutoComplete value={adding.group} options={tabOptions} placeholder="Tab (worked out if empty)" onChange={(group) => setAdding((a) => ({ ...a, group }))} style={{ width: 220 }} />
      <Button type="primary" icon={<PlusOutlined />} loading={working} disabled={!adding.name.trim()} onClick={addColumn}>
        Add column
      </Button>
      <Text type="secondary" className="ds-settings-help">Added empty to every row of this sheet; fill it in row by row.</Text>
    </div>
  );

  // The suggestions still open: none of their columns merged in the settings in hand.
  const inMerges = new Set((current?.merges || []).flatMap((m) => m.columns));
  const openSuggestions = (suggested[sheet] || []).filter((m) => !m.columns.some((c) => inMerges.has(c)) && !(current?.merges || []).some((x) => x.id === m.id));
  const labelOfColumn = (key) => current?.columns.find((c) => c.key === key)?.label || key;
  const takeSuggestions = (list) => patchSheet(sheet, (x) => ({ ...x, merges: [...x.merges, ...list.map((m) => ({ align: "left", width: null, ...m }))] }));

  const mergeList = current && (
    <div className="ds-settings-merges">
      <Text type="secondary" className="ds-settings-help">
        A merged column shows its columns’ values in one cell, in place of the first of them: one under the other (the first in bold), one under the other with each column’s name, joined, or as a checklist — one line each, a checkbox and its column’s label. Each part names its column on hover, and the description shows on hover over the column’s heading. It needs at least two columns; the columns themselves and their data stay as they are.
      </Text>
      {/* Families of columns that read better as one (server datasetSettings.suggestMerges). */}
      {!readOnly && openSuggestions.length > 0 && (
        <Alert
          type="info"
          showIcon
          icon={<MergeCellsOutlined />}
          message={`${openSuggestions.length} merge${openSuggestions.length === 1 ? "" : "s"} suggested for this sheet`}
          description={
            <Space direction="vertical" size={6} style={{ width: "100%" }}>
              {openSuggestions.map((m) => (
                <div key={m.id} className="ds-settings-suggestion">
                  <div>
                    <Text strong>{m.label}</Text>{" "}
                    <Text type="secondary">({SEPARATORS.find((s) => s.value === m.separator)?.label || m.separator})</Text>
                    <div>
                      <Text type="secondary" style={{ fontSize: 12 }}>{m.columns.map(labelOfColumn).join(" · ")}</Text>
                    </div>
                  </div>
                  <Button size="small" icon={<PlusOutlined />} onClick={() => takeSuggestions([m])}>
                    Add
                  </Button>
                </div>
              ))}
              <Space>
                <Button size="small" type="primary" icon={<MergeCellsOutlined />} onClick={() => takeSuggestions(openSuggestions)}>
                  Add all {openSuggestions.length}
                </Button>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  Added here first; nothing changes until you save. No data changes.
                </Text>
              </Space>
            </Space>
          }
        />
      )}
      {current.merges.length ? (
        current.merges.map((m) => (
          <div key={m.id} className="ds-settings-merge-card">
            <Form layout="vertical" disabled={readOnly} component="div">
              <Row gutter={[20, 4]}>
                <Col xs={24} md={9}>
                  <Form.Item label="Name of the merged column">
                    <CommitInput value={m.label} placeholder="e.g. Applicable laws" onCommit={(label) => patchMerge(m.id, { label })} />
                  </Form.Item>
                </Col>
                <Col xs={24} md={7}>
                  <Form.Item label="Shown as">
                    <Select value={m.separator} options={SEPARATORS} onChange={(separator) => patchMerge(m.id, { separator })} />
                  </Form.Item>
                </Col>
                <Col xs={12} md={4}>
                  <Form.Item label="Align">
                    <Select value={m.align || "left"} options={ALIGN_OPTIONS} onChange={(align) => patchMerge(m.id, { align })} />
                  </Form.Item>
                </Col>
                <Col xs={12} md={4}>
                  <Form.Item label="Width">
                    <InputNumber value={m.width ?? null} min={60} max={800} step={10} placeholder="Auto" addonAfter="px" onChange={(width) => patchMerge(m.id, { width: width || null })} style={{ width: "100%" }} />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Form.Item label="Columns, in the order they are shown">
                    <Select mode="multiple" value={m.columns} placeholder="Choose two or more columns" options={columnOptions} onChange={(columns) => patchMerge(m.id, { columns })} />
                  </Form.Item>
                </Col>
                <Col span={24}>
                  <Form.Item label="What it holds" extra="Shown on hover over the column's heading." style={{ marginBottom: 0 }}>
                    <CommitInput value={m.description || ""} maxLength={240} placeholder="e.g. The laws the survey covers for this establishment" onCommit={(description) => patchMerge(m.id, { description })} />
                  </Form.Item>
                </Col>
              </Row>
            </Form>
            {!readOnly && (
              <Popconfirm title="Remove this merged column?" description="Its columns show on their own again; no data changes." okText="Remove" onConfirm={() => patchSheet(sheet, (x) => ({ ...x, merges: x.merges.filter((y) => y.id !== m.id) }))}>
                <Button danger type="text" icon={<DeleteOutlined />} className="ds-settings-merge-remove">
                  Remove
                </Button>
              </Popconfirm>
            )}
          </div>
        ))
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No merged columns on this sheet." />
      )}
      {!readOnly && (
        <Button
          icon={<PlusOutlined />}
          onClick={() => patchSheet(sheet, (x) => ({ ...x, merges: [...x.merges, { id: `merge-${Date.now()}`, label: "Merged column", columns: [], separator: "line", description: "", align: "left", width: null }] }))}
          style={{ alignSelf: "flex-start" }}
        >
          Add a merged column
        </Button>
      )}
    </div>
  );

  // The sheet's own settings: its tab, whether it shows, its Serial No.
  const sheetPane = (s) => (
    <Form layout="vertical" disabled={readOnly} component="div" className="ds-settings-form">
      <Row gutter={[24, 8]}>
        <Col xs={24} md={12}>
          <Form.Item label="Tab name" extra={s.label !== s.name ? `Sheet in the file: ${s.name}` : "The sheet's tab over the table."}>
            <CommitInput value={s.label} maxLength={60} onCommit={(label) => patchSheet(s.name, (x) => ({ ...x, label }))} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="Show this tab" extra="A hidden tab keeps its rows; it is only not shown.">
            <Switch checked={!s.hidden} onChange={(on) => patchSheet(s.name, (x) => ({ ...x, hidden: !on }))} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="Serial No" extra="The one numbering column: first in the table and in the record window's title.">
            <Select
              value={s.serial ?? ""}
              onChange={(serial) => patchSheet(s.name, (x) => ({ ...x, serial }))}
              options={[{ value: "", label: "The row’s place (1, 2, 3…)" }, ...s.columns.map((c) => ({ value: c.key, label: c.label === c.key ? c.key : `${c.label} (${c.key})` }))]}
              showSearch
              optionFilterProp="label"
            />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item label="On this sheet">
            <Space wrap>
              <Tag>{s.columns.length} columns</Tag>
              <Tag>{s.columns.filter((c) => c.hidden).length} hidden</Tag>
              <Tag>{s.merges.length} merged</Tag>
            </Space>
          </Form.Item>
        </Col>
      </Row>
    </Form>
  );

  // The table itself: its menu name, what it is, and (Developer) removing it.
  const tablePane = draft && (
    <div className="ds-settings-pane">
      <Form layout="vertical" disabled={readOnly} component="div" className="ds-settings-form">
        <Row gutter={[24, 8]}>
          <Col xs={24} md={14}>
            <Form.Item label="Menu name" extra="The table’s name in the year’s menu and on its page.">
              <CommitInput value={draft.label} maxLength={60} onCommit={(label) => setDraft((d) => ({ ...d, label }))} />
            </Form.Item>
          </Col>
          <Col xs={24} md={10}>
            <Form.Item label="What it is">
              <Space wrap>
                {year && <Tag>{year}</Tag>}
                <Tag icon={draft.source === "upload" ? <FileExcelOutlined /> : <TableOutlined />} color={draft.source === "upload" ? "purple" : "blue"}>
                  {draft.source === "upload" ? "imported from an uploaded file" : "from the year's data folder"}
                </Tag>
                <Tag>
                  {draft.sheets.length} sheet{draft.sheets.length === 1 ? "" : "s"}
                </Tag>
              </Space>
            </Form.Item>
          </Col>
        </Row>
      </Form>
      {rights.canRemove && (
        <div className="ds-settings-danger">
          <div>
            <Text strong>Remove this table</Text>
            <div className="ds-settings-help">Its rows are deleted from this year and it leaves the menu. A Developer can import it again.</div>
          </div>
          <Popconfirm title={`Remove ${draft.label}?`} description="Its rows are deleted from this year. It cannot be undone here." okText="Remove" okButtonProps={{ danger: true }} onConfirm={remove}>
            <Button danger icon={<DeleteOutlined />}>
              Remove table
            </Button>
          </Popconfirm>
        </div>
      )}
    </div>
  );

  return (
    <Modal
      open={open}
      onCancel={() => onClose?.(null)}
      width="min(1520px, 98vw)"
      style={{ top: 24 }}
      className="ds-settings-modal"
      title={
        <Space>
          <SettingOutlined style={{ color: UCDS_ACCENT }} />
          Table settings{draft ? ` — ${draft.label}` : ""}
        </Space>
      }
      footer={
        draft && (
          <Space>
            <Button onClick={() => onClose?.(null)}>{readOnly ? "Close" : "Cancel"}</Button>
            {!readOnly && (
              <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={save}>
                Save settings
              </Button>
            )}
          </Space>
        )
      }
      destroyOnHidden
    >
      {error ? (
        <Alert type="error" showIcon message={error} />
      ) : !draft ? (
        <ContentLoading rows={6} />
      ) : (
        <div className="ds-settings">
          {readOnly && <Alert type="info" showIcon message="Only the Developer, an Administrator or the Planning Admin changes a table’s settings." style={{ marginBottom: 16 }} />}
          {/* The table and its sheets as tabs across the top; a sheet's own
              Sheet / Columns / Merged columns under it. */}
          <Tabs
            type="card"
            className="ds-settings-nav"
            activeKey={pane}
            onChange={(k) => {
              setPane(k);
              if (k !== "__table") setSheet(k);
            }}
            items={[
              { key: "__table", label: <span><SettingOutlined /> Table</span>, children: tablePane },
              ...draft.sheets.map((s) => ({
                key: s.name,
                label: (
                  <span className={s.hidden ? "ds-settings-hidden" : undefined}>
                    <TableOutlined /> {s.label || s.name}
                    {s.hidden && " (hidden)"}
                  </span>
                ),
                children:
                  s.name === sheet ? (
                    <div className="ds-settings-pane">
                      <Tabs
                        activeKey={inner}
                        onChange={setInner}
                        items={[
                          { key: "sheet", label: "Sheet", children: sheetPane(s) },
                          {
                            key: "columns",
                            label: `Columns (${s.columns.length})`,
                            children: (
                              <div className="ds-settings-stack">
                                {columnTable}
                                {addColumnRow}
                              </div>
                            ),
                          },
                          { key: "merges", label: <span><MergeCellsOutlined /> Merged columns ({s.merges.length})</span>, children: mergeList },
                        ]}
                      />
                    </div>
                  ) : null,
              })),
            ]}
          />
        </div>
      )}
    </Modal>
  );
};

export default DatasetSettingsModal;
