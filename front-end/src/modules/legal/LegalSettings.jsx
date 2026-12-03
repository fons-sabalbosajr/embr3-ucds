import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Col, DatePicker, Form, Input, InputNumber, Row, Select, Space, Tabs, Tag, Typography } from "antd";
import { SaveOutlined, UndoOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { message } from "../../shared/feedback";
import ContentLoading from "../../shared/components/ContentLoading";
import { saveSettings } from "./legalService";
import { LEGAL_META_KEY, useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import { municipalitiesOf } from "./builtIn";
import LegalAccess from "./LegalAccess";
import "./legal.css";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// The Legal Docket's settings (3 Dec 2026): the lists its dropdowns offer —
// the workbook's own, to begin with — the municipalities of each province,
// the docket's rules, and each province's case folder on Google Drive.
// Read by every Legal Docket account; changed by one that manages it.
// ---------------------------------------------------------------------------

/** A list as tags: typed and Enter to add, × to remove, in the order given. */
function ListEditor({ value, onChange, disabled }) {
  return (
    <Select
      mode="tags"
      value={value}
      onChange={(v) => onChange(v.map((x) => String(x).trim()).filter(Boolean))}
      tokenSeparators={[";"]}
      disabled={disabled}
      open={false}
      suffixIcon={null}
      placeholder="Type a choice and press Enter"
      style={{ width: "100%" }}
    />
  );
}

export default function LegalSettings() {
  const { meta, can, isLoading } = useLegalMeta();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (meta?.settings) setDraft(structuredClone(meta.settings));
  }, [meta?.settings]);
  const dirty = useMemo(() => draft && meta && JSON.stringify(draft) !== JSON.stringify(meta.settings), [draft, meta]);

  if (isLoading || !meta || !draft) return <ContentLoading />;
  const readOnly = !can("manage");
  const setList = (key, v) => setDraft((d) => ({ ...d, lists: { ...d.lists, [key]: v } }));
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const editable = meta.fields.filter((f) => !["docket", "computed"].includes(f.type));

  const save = async () => {
    setSaving(true);
    try {
      const settings = await saveSettings(draft);
      queryClient.setQueryData(LEGAL_META_KEY, (old) => ({ ...old, settings }));
      message.success("Legal Docket settings saved.");
    } catch (e) {
      message.error(e?.response?.data?.message || "The settings could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const lists = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Paragraph type="secondary" style={{ margin: 0 }}>
        What each dropdown of a case offers, as the workbook&rsquo;s own lists had it. A value outside a list can still be typed where the workbook allowed it; VERA&rsquo;s check puts a value spelled otherwise than its list right.
      </Paragraph>
      <Row gutter={[16, 12]}>
        {Object.entries(meta.listLabels).map(([key, label]) => (
          <Col key={key} xs={24} xl={12}>
            <Card size="small" title={label} extra={<Text type="secondary">{draft.lists[key]?.length || 0}</Text>}>
              <ListEditor value={draft.lists[key] || []} onChange={(v) => setList(key, v)} disabled={readOnly} />
            </Card>
          </Col>
        ))}
      </Row>
    </Space>
  );

  // The towns come from the app's built-in places (builtIn.js); these lists add the
  // names the sheets also use (a freeport zone, an old spelling), never replace them.
  const municipalities = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Alert
        type="info"
        showIcon
        message="Built in: Region III's cities and municipalities, and their barangays"
        description="A case's municipality, barangay and approximate coordinates come from the places the whole app uses. Add here only names the docket also needs beyond them; the built-in ones are always offered."
      />
      <Row gutter={[16, 12]}>
        {meta.provinces.map((p) => {
          const builtIn = municipalitiesOf(p.label);
          return (
            <Col key={p.key} xs={24} xl={12}>
              <Card size="small" title={p.label} extra={<Text type="secondary">{builtIn.length} built in</Text>}>
                <div className="lg-builtin-list">{builtIn.join(" · ")}</div>
                <div className="lg-field__label" style={{ marginTop: 8 }}>Also offered</div>
                <ListEditor value={(draft.municipalities[p.key] || []).filter((m) => !builtIn.includes(m))} onChange={(v) => set({ municipalities: { ...draft.municipalities, [p.key]: v } })} disabled={readOnly} />
              </Card>
            </Col>
          );
        })}
      </Row>
    </Space>
  );

  const example = `EMBR3-${new Date().getFullYear()}-AU-${String(7).padStart(draft.docketPad || 2, "0")}`;
  const rules = (
    <Form layout="vertical" disabled={readOnly} component="div" style={{ maxWidth: 820 }}>
      <Row gutter={16}>
        <Col xs={24} md={8}>
          <Form.Item label="Docket number padding" extra={`The next number reads ${example}. The counter is the Legal unit's, shared with ERMS.`}>
            <InputNumber min={1} max={6} value={draft.docketPad} onChange={(v) => set({ docketPad: v || 2 })} style={{ width: "100%" }} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="Open case with no action after" extra="Working days since docketing with no status, conference or order: VERA's check flags it.">
            <InputNumber min={5} max={720} value={draft.staleDays} onChange={(v) => set({ staleDays: v || 60 })} addonAfter="days" style={{ width: "100%" }} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item label="Conference coming within" extra="The TC schedule's and VERA's notice of conferences coming up.">
            <InputNumber min={1} max={90} value={draft.tcSoonDays} onChange={(v) => set({ tcSoonDays: v || 10 })} addonAfter="days" style={{ width: "100%" }} />
          </Form.Item>
        </Col>
      </Row>
      <Form.Item label="Required to open or save a case">
        <Select mode="multiple" value={draft.required} onChange={(v) => set({ required: v })} options={editable.map((f) => ({ value: f.key, label: f.label }))} />
      </Form.Item>
      <Form.Item label="Statuses that close a case" extra="Counted as closed on Cases and status, and never flagged as stale.">
        <Select mode="multiple" value={draft.closedStatuses} onChange={(v) => set({ closedStatuses: v })} options={(draft.lists.statuses || []).map((s) => ({ value: s, label: s }))} />
      </Form.Item>
      <Form.Item label="Holidays" extra={`Not counted in the days processed. The holidays and work suspensions in Universe Central DB › Data References (${(meta.holidays || []).length - draft.holidays.length > 0 ? (meta.holidays || []).length - draft.holidays.length : 0} days) are skipped already; add here only what the docket also skips.`}>
        <Space direction="vertical" style={{ width: "100%" }}>
          <DatePicker format="MM/DD/YYYY" placeholder="Add a holiday" value={null} onChange={(d) => d && set({ holidays: [...new Set([...draft.holidays, d.format("YYYY-MM-DD")])].sort() })} />
          <div>
            {draft.holidays.length ? (
              draft.holidays.map((h) => (
                <Tag key={h} closable={!readOnly} onClose={() => set({ holidays: draft.holidays.filter((x) => x !== h) })}>
                  {dayjs(h).format("MMM D, YYYY")}
                </Tag>
              ))
            ) : (
              <Text type="secondary">None</Text>
            )}
          </div>
        </Space>
      </Form.Item>
    </Form>
  );

  const drive = (
    <Form layout="vertical" disabled={readOnly} component="div" style={{ maxWidth: 820 }}>
      <Paragraph type="secondary">
        Each case&rsquo;s documents are kept in a folder on Google Drive, and its docket number opens it. Give each province&rsquo;s parent folder: opening a case offers a button to it, to make the new case&rsquo;s folder there and paste its link on the case.
      </Paragraph>
      {meta.provinces.map((p) => (
        <Form.Item key={p.key} label={p.label}>
          <Input value={draft.driveFolders[p.key]} onChange={(e) => set({ driveFolders: { ...draft.driveFolders, [p.key]: e.target.value.trim() } })} placeholder="https://drive.google.com/drive/folders/…" allowClear />
        </Form.Item>
      ))}
    </Form>
  );

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title="Legal Docket settings"
        description="The dropdowns' lists, the municipalities, the docket's rules and its Google Drive folders."
        actions={
          !readOnly && (
            <>
              <Button icon={<UndoOutlined />} disabled={!dirty} onClick={() => setDraft(structuredClone(meta.settings))}>
                Discard changes
              </Button>
              <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} loading={saving} onClick={save}>
                Save settings
              </Button>
            </>
          )
        }
      />
      {readOnly && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Only an account that manages the Legal Docket changes its settings." />}
      {meta.settings.updatedBy && (
        <Text type="secondary" style={{ display: "block", marginBottom: 8, fontSize: 12 }}>
          Last saved {dayjs(meta.settings.updatedAt).format("MMM D, YYYY h:mm A")} by {meta.settings.updatedBy}
        </Text>
      )}
      <Card size="small">
        <Tabs
          items={[
            { key: "lists", label: "Dropdown lists", children: lists },
            { key: "municipalities", label: "Municipalities", children: municipalities },
            { key: "rules", label: "Docket rules", children: rules },
            { key: "drive", label: "Google Drive", children: drive },
            // Who holds the Legal Docket, and at what level (LegalAccess.jsx).
            ...(can("manage") ? [{ key: "access", label: "Access", children: <LegalAccess /> }] : []),
          ]}
        />
      </Card>
    </div>
  );
}
