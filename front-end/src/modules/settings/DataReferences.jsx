import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Col, DatePicker, Descriptions, Empty, Form, Input, Modal, Popconfirm, Radio, Row, Segmented, Select, Space, Switch, Table, Tabs, Tag, Tooltip, Typography, Upload } from "antd";
import { CalendarOutlined, CloudUploadOutlined, DeleteOutlined, EditOutlined, FileExcelOutlined, PlusOutlined, ReloadOutlined, SaveOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { API_BASE_URL } from "../../config/api";
import { message } from "../../shared/feedback";
import ContentLoading from "../../shared/components/ContentLoading";
import { DEFAULT_DAY_COUNT, closedDays, countWorkDays, daysText } from "../../shared/workDays";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Universe Central DB › Settings › Data references (1 Dec 2026).
//
// Each year container's references — the data center's reference workbook
// (data/1_DATA_CENTER_REFERENCE) or the year's own Monitoring Plan workbook,
// which carry the same lookup sheets: where they were read from, the year's
// holidays and work suspensions (editable), how "Total no. of days" counts
// with them, and the lists the dropdowns offer (sections and staff,
// municipalities, project types, protected areas).
//
// server: routes/dataReferenceRoutes.js, modules/ucds/services/dataReferences.js
// the count: shared/workDays.js, used by the record window (useWorkCalendar)
// ---------------------------------------------------------------------------

const api = (path, options = {}) => fetch(`${API_BASE_URL}${path}`, { credentials: "include", ...options });
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });

const KIND = {
  regular: { label: "Regular holiday", color: "red" },
  special: { label: "Special non-working day", color: "volcano" },
  working: { label: "Special working day", color: "gold" },
  local: { label: "Local holiday", color: "purple" },
  suspension: { label: "Work suspension", color: "blue" },
};
const KIND_OPTIONS = Object.entries(KIND).map(([value, k]) => ({ value, label: k.label }));
const PROVINCES = ["Aurora", "Bataan", "Bulacan", "Nueva Ecija", "Pampanga", "Tarlac", "Zambales"];
const when = (d) => (d ? new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");
const dayLabel = (iso) => {
  const d = dayjs(iso, "YYYY-MM-DD");
  return d.isValid() ? d.format("MM/DD/YYYY") : iso;
};

/** One rule of the day count: a label, a line on what it does, and its control. */
const Rule = ({ label, hint, children }) => (
  <div className="dr-rule">
    <div className="dr-rule-text">
      <Text strong>{label}</Text>
      {hint && <Text type="secondary" className="dr-rule-hint">{hint}</Text>}
    </div>
    <div className="dr-rule-control">{children}</div>
  </div>
);

export default function DataReferences() {
  const [overview, setOverview] = useState(null);
  const [year, setYear] = useState(null);
  const [detail, setDetail] = useState(null); // { references, sources, canManage }
  const [draft, setDraft] = useState(null); // { holidays, dayCount }
  const [busy, setBusy] = useState(false);
  const [source, setSource] = useState(null);
  const [notice, setNotice] = useState(null);
  const [editing, setEditing] = useState(null); // a holiday being added or changed
  const [kindFilter, setKindFilter] = useState("all");

  const loadOverview = useCallback(async () => {
    const res = await api("/api/ucds/data-references");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message.error(body.message || "Could not load the data references.");
      return;
    }
    setOverview(body);
    setYear((y) => y || body.years?.[0]?.year || null);
  }, []);

  const loadYear = useCallback(async (y) => {
    if (!y) return;
    setDetail(null);
    const res = await api(`/api/ucds/data-references/${y}`);
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message.error(body.message || `Could not load ${y}'s references.`);
      return;
    }
    setDetail(body);
    setDraft({ holidays: body.references.holidays || [], dayCount: body.references.dayCount });
    setSource((s) => (body.sources.some((x) => x.id === s) ? s : body.sources[0]?.id || null));
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);
  useEffect(() => {
    setNotice(null);
    loadYear(year);
  }, [year, loadYear]);

  const refs = detail?.references;
  const canManage = Boolean(detail?.canManage);
  const dirty = Boolean(refs && draft && JSON.stringify({ h: draft.holidays, d: draft.dayCount }) !== JSON.stringify({ h: refs.holidays || [], d: refs.dayCount }));
  const rules = draft?.dayCount || DEFAULT_DAY_COUNT;
  const setRule = (k, v) => setDraft((d) => ({ ...d, dayCount: { ...d.dayCount, [k]: v } }));

  const afterImport = async (body) => {
    setDetail((d) => ({ ...d, references: body.references }));
    setDraft({ holidays: body.references.holidays || [], dayCount: body.references.dayCount });
    const skipped = body.skipped?.holidays || 0;
    setNotice(
      skipped
        ? {
            type: "warning",
            text: `Read. ${skipped} holiday${skipped === 1 ? " is" : "s are"} dated ${body.skipped.years.join(", ")}, not ${year}, so ${skipped === 1 ? "it was" : "they were"} left out. Add ${year}'s holidays below, or read the ${year} workbook.`,
          }
        : { type: "success", text: "Read. The lists and the workbook's holidays were replaced; holidays added here were kept." },
    );
    loadOverview();
  };

  const importFromFolder = async () => {
    setBusy(true);
    try {
      const res = await api(`/api/ucds/data-references/${year}/import`, json("POST", { source }));
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return message.error(body.message || "Could not read that workbook.");
      return afterImport(body);
    } finally {
      setBusy(false);
    }
  };

  const importUpload = async (file) => {
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await api(`/api/ucds/data-references/${year}/upload`, { method: "POST", body: form });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) message.error(body.message || "Could not read that workbook.");
      else await afterImport(body);
    } finally {
      setBusy(false);
    }
    return false;
  };

  const save = async () => {
    setBusy(true);
    try {
      const res = await api(`/api/ucds/data-references/${year}`, json("PUT", draft));
      const body = await res.json().catch(() => ({}));
      if (!res.ok) return message.error(body.message || "Could not save.");
      setDetail((d) => ({ ...d, references: body.references }));
      setDraft({ holidays: body.references.holidays || [], dayCount: body.references.dayCount });
      message.success(`${year}'s data references saved. The record windows count with them from now on.`);
      return loadOverview();
    } finally {
      setBusy(false);
    }
  };

  // --- holidays ---------------------------------------------------------------
  const putHoliday = (values) => {
    const h = { date: values.date.format("YYYY-MM-DD"), name: values.name.trim(), kind: values.kind, location: (values.location || "").trim(), manual: true };
    setDraft((d) => {
      const rest = editing?.id ? d.holidays.filter((x) => x.id !== editing.id) : d.holidays;
      const next = [...rest, { ...h, id: editing?.id && editing.manual ? editing.id : `manual-${Date.now()}` }];
      return { ...d, holidays: next.sort((a, b) => a.date.localeCompare(b.date)) };
    });
    setEditing(null);
  };
  const dropHoliday = (id) => setDraft((d) => ({ ...d, holidays: d.holidays.filter((h) => h.id !== id) }));

  const shown = useMemo(() => (draft?.holidays || []).filter((h) => kindFilter === "all" || h.kind === kindFilter), [draft, kindFilter]);

  if (!overview) return <ContentLoading rows={6} />;
  if (!overview.years?.length) return <Empty description="No year containers yet." />;

  const yearOptions = overview.years.map((y) => ({
    value: y.year,
    label: (
      <Space size={6}>
        <span>{y.label}</span>
        {y.source?.kind && y.source.kind !== "none" ? <Badge status="success" /> : <Badge status="default" />}
      </Space>
    ),
  }));

  const holidayColumns = [
    {
      title: "Date",
      dataIndex: "date",
      width: 150,
      render: (d) => (
        <Space direction="vertical" size={0}>
          <Text style={{ fontVariantNumeric: "tabular-nums" }}>{dayLabel(d)}</Text>
          <Text type="secondary" style={{ fontSize: 12 }}>
            {dayjs(d).format("dddd")}
          </Text>
        </Space>
      ),
    },
    { title: "Holiday or suspension", dataIndex: "name", render: (n) => <Text>{n}</Text> },
    { title: "Kind", dataIndex: "kind", width: 200, render: (k) => <Tag color={KIND[k]?.color}>{KIND[k]?.label || k}</Tag> },
    { title: "Where", dataIndex: "location", width: 260, render: (l, h) => (l ? <Text>{l}</Text> : <Text type="secondary">{h.kind === "local" ? "—" : "Nationwide"}</Text>) },
    { title: "From", dataIndex: "manual", width: 110, render: (m) => (m ? <Tag>Added here</Tag> : <Tag icon={<FileExcelOutlined />}>Workbook</Tag>) },
    ...(canManage
      ? [
          {
            title: "",
            key: "act",
            width: 92,
            render: (_, h) => (
              <Space size={2}>
                <Tooltip title="Change">
                  <Button type="text" size="small" icon={<EditOutlined />} onClick={() => setEditing(h)} />
                </Tooltip>
                <Popconfirm title="Remove this date?" okText="Remove" okButtonProps={{ danger: true }} onConfirm={() => dropHoliday(h.id)}>
                  <Button type="text" size="small" danger icon={<DeleteOutlined />} />
                </Popconfirm>
              </Space>
            ),
          },
        ]
      : []),
  ];

  return (
    <div className="dr">
      <Space direction="vertical" size={20} style={{ width: "100%" }}>
        <Paragraph type="secondary" style={{ marginBottom: 0, maxWidth: 980 }}>
          Each year container keeps its own data references: the lists the Central DB&apos;s dropdowns offer, and the holidays and work suspensions the{" "}
          <Text strong>Total no. of days</Text> fields skip. They are read from the data center&apos;s reference workbook or the year&apos;s Monitoring Plan workbook, and the holidays can be
          changed here.
        </Paragraph>

        <Space wrap size={12} align="center">
          <Text strong>Year container</Text>
          <Segmented value={year} options={yearOptions} onChange={setYear} />
          <Button icon={<ReloadOutlined />} onClick={() => loadYear(year)}>
            Reload
          </Button>
        </Space>

        {!detail || !draft ? (
          <ContentLoading rows={6} />
        ) : (
          <>
            {notice && <Alert type={notice.type} showIcon closable message={notice.text} onClose={() => setNotice(null)} />}
            {!canManage && <Alert type="info" showIcon message="Only the Developer, an Administrator or the Planning Admin changes the data references." />}

            <Row gutter={[20, 20]}>
              {/* Where they came from. */}
              <Col xs={24} xl={11}>
                <Card title={<Space><FileExcelOutlined /> Source</Space>} className="dr-card" styles={{ body: { padding: 20 } }}>
                  <Descriptions column={1} size="small" bordered labelStyle={{ width: 150 }}>
                    <Descriptions.Item label="Read from">
                      {refs.source?.file ? <Text code>{refs.source.file}</Text> : <Text type="secondary">{refs.source?.kind === "manual" ? "Entered here" : "Nothing read yet"}</Text>}
                      {refs.source?.kind === "upload" && <Tag style={{ marginLeft: 8 }}>Uploaded</Tag>}
                    </Descriptions.Item>
                    <Descriptions.Item label="Read on">{when(refs.source?.importedAt)}</Descriptions.Item>
                    <Descriptions.Item label="By">{refs.source?.importedBy || "—"}</Descriptions.Item>
                    <Descriptions.Item label="Sheets">{refs.source?.sheets?.length ? refs.source.sheets.map((s) => <Tag key={s}>{s}</Tag>) : "—"}</Descriptions.Item>
                    <Descriptions.Item label="Holds">
                      <Space size={[6, 6]} wrap>
                        <Tag color="red">{refs.counts.holidays} holidays</Tag>
                        <Tag color="blue">{refs.counts.sections} sections</Tag>
                        <Tag color="cyan">{refs.counts.municipalities} municipalities</Tag>
                        <Tag color="geekblue">{refs.counts.projectTypes} project types</Tag>
                        <Tag color="green">{refs.counts.protectedAreas} protected-area rows</Tag>
                      </Space>
                    </Descriptions.Item>
                  </Descriptions>

                  {canManage && (
                    <div className="dr-source-actions">
                      <Text strong>Read again</Text>
                      <Select
                        value={source}
                        onChange={setSource}
                        style={{ width: "100%" }}
                        placeholder="A workbook in the data folder"
                        options={(detail.sources || []).map((s) => ({ value: s.id, label: `${s.label} — ${s.file}` }))}
                        notFoundContent="No workbook with reference sheets in the data folder"
                      />
                      <Space wrap>
                        <Popconfirm
                          title={`Read ${year}'s references from this workbook?`}
                          description={`Its lists replace ${year}'s, and its ${year} holidays replace those read before. Holidays added here are kept.`}
                          okText="Read"
                          onConfirm={importFromFolder}
                          disabled={!source}
                        >
                          <Button type="primary" icon={<ReloadOutlined />} loading={busy} disabled={!source}>
                            Read from the data folder
                          </Button>
                        </Popconfirm>
                        <Upload accept=".xlsx,.xls" showUploadList={false} beforeUpload={importUpload} disabled={busy}>
                          <Button icon={<CloudUploadOutlined />} loading={busy}>
                            Upload a workbook
                          </Button>
                        </Upload>
                      </Space>
                    </div>
                  )}
                </Card>
              </Col>

              {/* How the days are counted. */}
              <Col xs={24} xl={13}>
                <Card title={<Space><CalendarOutlined /> Total no. of days</Space>} className="dr-card" styles={{ body: { padding: 20 } }}>
                  <Rule label="Saturdays and Sundays" hint="Not counted, as the workbook's NETWORKDAYS.">
                    <Switch checked={rules.weekends} disabled={!canManage} onChange={(v) => setRule("weekends", v)} checkedChildren="skip" unCheckedChildren="count" />
                  </Rule>
                  <Rule label="Regular holidays">
                    <Switch checked={rules.regular} disabled={!canManage} onChange={(v) => setRule("regular", v)} checkedChildren="skip" unCheckedChildren="count" />
                  </Rule>
                  <Rule label="Special non-working days">
                    <Switch checked={rules.special} disabled={!canManage} onChange={(v) => setRule("special", v)} checkedChildren="skip" unCheckedChildren="count" />
                  </Rule>
                  <Rule label="Special working days" hint="Offices are open, but the workbook lists them with the holidays and skips them. Turn to count to treat them as working days.">
                    <Switch checked={rules.working} disabled={!canManage} onChange={(v) => setRule("working", v)} checkedChildren="skip" unCheckedChildren="count" />
                  </Rule>
                  <Rule label="Work suspensions">
                    <Switch checked={rules.suspension} disabled={!canManage} onChange={(v) => setRule("suspension", v)} checkedChildren="skip" unCheckedChildren="count" />
                  </Rule>
                  <Rule label="Local holidays" hint="The workbook skips every local holiday for every record. Only in their place: skipped for a record in that city or province.">
                    <Segmented
                      value={rules.local}
                      disabled={!canManage}
                      onChange={(v) => setRule("local", v)}
                      options={[
                        { value: "all", label: "For everyone" },
                        { value: "place", label: "Only in their place" },
                        { value: "none", label: "Count them" },
                      ]}
                    />
                  </Rule>
                  <Rule label="Counting" hint="The workbook's rule counts both dates and takes one off unless they are the same day; inclusive keeps both. Never less than 1.">
                    <Radio.Group value={rules.rule} disabled={!canManage} onChange={(e) => setRule("rule", e.target.value)} optionType="button" buttonStyle="solid">
                      <Radio.Button value="workbook">Workbook rule</Radio.Button>
                      <Radio.Button value="inclusive">Inclusive</Radio.Button>
                    </Radio.Group>
                  </Rule>
                  <TryCount rules={rules} holidays={draft.holidays} />
                </Card>
              </Col>
            </Row>

            {/* The year's holidays and suspensions. */}
            <Card
              className="dr-card"
              title={
                <Space>
                  <CalendarOutlined /> Holidays and work suspensions, {year}
                  <Tag>{draft.holidays.length}</Tag>
                </Space>
              }
              extra={
                <Space wrap>
                  <Select
                    value={kindFilter}
                    onChange={setKindFilter}
                    style={{ width: 220 }}
                    options={[{ value: "all", label: "Every kind" }, ...KIND_OPTIONS]}
                  />
                  {canManage && (
                    <Button icon={<PlusOutlined />} onClick={() => setEditing({ kind: "suspension" })}>
                      Add a date
                    </Button>
                  )}
                </Space>
              }
              styles={{ body: { padding: 0 } }}
            >
              <Table
                size="middle"
                rowKey="id"
                columns={holidayColumns}
                dataSource={shown}
                pagination={false}
                scroll={{ x: 900, y: 420 }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`No ${year} holidays yet. Read the ${year} workbook, or add them here.`} /> }}
              />
            </Card>

            {canManage && (
              <div className="dr-save">
                <Button type="primary" icon={<SaveOutlined />} loading={busy} disabled={!dirty} onClick={save}>
                  Save changes
                </Button>
                <Button disabled={!dirty} onClick={() => setDraft({ holidays: refs.holidays || [], dayCount: refs.dayCount })}>
                  Discard
                </Button>
                <Text type="secondary">{dirty ? "Unsaved: the day-count rules or the holidays have changed." : refs.updatedAt ? `Last changed ${when(refs.updatedAt)}${refs.updatedBy ? ` by ${refs.updatedBy}` : ""}` : ""}</Text>
              </div>
            )}

            <ReferenceLists lists={refs.lists} year={year} />
          </>
        )}
      </Space>

      <HolidayModal holiday={editing} onCancel={() => setEditing(null)} onSave={putHoliday} />
    </div>
  );
}

/** A quick check of the rules: two dates (and a province) and the count they give. */
function TryCount({ rules, holidays }) {
  const [range, setRange] = useState(null);
  const [province, setProvince] = useState(null);
  const closed = useMemo(() => closedDays(holidays, rules, { province }), [holidays, rules, province]);
  const n = range ? countWorkDays(range[0]?.toDate(), range[1]?.toDate(), { rules, closed }) : null;
  return (
    <div className="dr-try">
      <Text strong>Try it</Text>
      <Space wrap size={10}>
        <DatePicker.RangePicker value={range} onChange={setRange} format="MM/DD/YYYY" />
        <Select allowClear placeholder="Province (local holidays)" value={province} onChange={setProvince} style={{ width: 210 }} options={PROVINCES.map((p) => ({ value: p, label: p }))} />
        <Tag color={n == null ? "default" : "green"} className="dr-try-result">
          {n == null ? "Pick two dates" : daysText(n)}
        </Tag>
      </Space>
    </div>
  );
}

/** Adding or changing one date. */
function HolidayModal({ holiday, onCancel, onSave }) {
  const [form] = Form.useForm();
  useEffect(() => {
    if (!holiday) return;
    form.resetFields();
    form.setFieldsValue({ ...holiday, date: holiday.date ? dayjs(holiday.date, "YYYY-MM-DD") : null });
  }, [holiday, form]);
  const kind = Form.useWatch("kind", form);
  return (
    <Modal
      open={Boolean(holiday)}
      title={holiday?.id ? "Change the date" : "Add a holiday or work suspension"}
      okText={holiday?.id ? "Apply" : "Add"}
      onCancel={onCancel}
      onOk={() => form.submit()}
      destroyOnHidden
      width={560}
    >
      <Form form={form} layout="vertical" onFinish={onSave} requiredMark={false} style={{ marginTop: 12 }}>
        <Row gutter={12}>
          <Col span={10}>
            <Form.Item name="date" label="Date" rules={[{ required: true, message: "Pick the date." }]}>
              <DatePicker format="MM/DD/YYYY" style={{ width: "100%" }} />
            </Form.Item>
          </Col>
          <Col span={14}>
            <Form.Item name="kind" label="Kind" rules={[{ required: true }]}>
              <Select options={KIND_OPTIONS} />
            </Form.Item>
          </Col>
        </Row>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: "Name it." }]}>
          <Input maxLength={160} placeholder={kind === "suspension" ? "e.g. Work suspension – Typhoon Kristine" : "e.g. Independence Day – Regular Holiday"} />
        </Form.Item>
        <Form.Item name="location" label="Where" extra={kind === "local" || kind === "suspension" ? "The city or province it covers; empty for nationwide." : "Empty for a nationwide holiday."}>
          <Input maxLength={160} placeholder="e.g. Entire Province of Pampanga" />
        </Form.Item>
      </Form>
    </Modal>
  );
}

/** The year's lists, as the dropdowns offer them. */
function ReferenceLists({ lists, year }) {
  const [q, setQ] = useState("");
  const match = (row) => !q || Object.values(row).some((v) => String(Array.isArray(v) ? v.join(" ") : v).toLowerCase().includes(q.toLowerCase()));
  const tab = (key, label, rows, columns, rowKey) => ({
    key,
    label: (
      <Space size={6}>
        {label}
        <Tag style={{ marginInlineEnd: 0 }}>{rows?.length || 0}</Tag>
      </Space>
    ),
    children: (
      <Table
        size="small"
        rowKey={rowKey}
        columns={columns}
        dataSource={(rows || []).filter(match)}
        pagination={{ pageSize: 25, showSizeChanger: false, hideOnSinglePage: true }}
        scroll={{ x: 760 }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={`Not read for ${year} yet.`} /> }}
      />
    ),
  });
  return (
    <Card className="dr-card" title={`Reference lists, ${year}`} extra={<Input.Search allowClear placeholder="Search the lists" onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />}>
      <Tabs
        items={[
          tab(
            "sections",
            "Sections and staff",
            lists?.sections,
            [
              { title: "Section / unit", dataIndex: "code", width: 200, render: (c) => <Tag color="blue">{c}</Tag> },
              { title: "Staff", dataIndex: "staff", render: (s) => (s?.length ? <Space size={[4, 4]} wrap>{s.map((n) => <Tag key={n}>{n}</Tag>)}</Space> : <Text type="secondary">—</Text>) },
            ],
            "code",
          ),
          tab(
            "municipalities",
            "Municipalities",
            lists?.municipalities,
            [
              { title: "Province", dataIndex: "province", width: 150 },
              { title: "City / municipality", dataIndex: "name" },
              { title: "ZIP", dataIndex: "zip", width: 90 },
              { title: "District", dataIndex: "district", width: 90 },
              { title: "Receiving waterbody", dataIndex: "waterbody", render: (w) => w || <Text type="secondary">—</Text> },
            ],
            (r) => `${r.province}|${r.name}`,
          ),
          tab(
            "projectTypes",
            "Project types (PSIC)",
            lists?.projectTypes,
            [
              { title: "Industry category", dataIndex: "category" },
              { title: "PSIC", dataIndex: "psic", width: 100 },
              { title: "Project type", dataIndex: "type" },
              { title: "Subtype", dataIndex: "subtype" },
            ],
            (r) => `${r.category}|${r.psic}|${r.subtype}`,
          ),
          tab(
            "protectedAreas",
            "Protected areas",
            lists?.protectedAreas,
            [
              { title: "Protected area", dataIndex: "area" },
              { title: "Province", dataIndex: "province", width: 140 },
              { title: "City / municipality", dataIndex: "city", width: 200 },
              { title: "Barangay", dataIndex: "barangay", width: 180 },
            ],
            (r) => `${r.area}|${r.city}|${r.barangay}`,
          ),
        ]}
      />
    </Card>
  );
}
