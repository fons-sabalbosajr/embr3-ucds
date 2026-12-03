import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Checkbox, Form, Input, InputNumber, Modal, Segmented, Select, Space, Switch, Table, Tabs, Tag, Typography } from "antd";
import { SaveOutlined, SettingOutlined, UndoOutlined } from "@ant-design/icons";
import { useQueryClient } from "@tanstack/react-query";
import { message } from "../../shared/feedback";
import { saveSettings } from "./legalService";
import { LEGAL_META_KEY, useLegalMeta } from "./useLegalMeta";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The docket tables' settings (3 Dec 2026), for every legal user — as the
// Universe Central DB's tables have theirs:
//
//   Columns          shown or hidden, renamed, widened; the docket number always shows
//   Merged columns   fields read together in one column (or one column each), which
//                    merges, and their widths
//   Display          rows per page, the docket frozen at the left,
//                    the sections shown when a table opens
//
// Changed by an account that manages the Legal Docket (saved with its settings);
// read by everyone. A table can still be switched for the moment on its page.
// ---------------------------------------------------------------------------

/**
 * `province`: opened from a province's table — its own settings can be set
 * there ("This province only"), else the shared ones every table follows.
 */
export default function LegalTableSettings({ open, onClose, province = null }) {
  const { meta, can } = useLegalMeta();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const own = province ? meta?.settings?.tableByProvince?.[province] : null;
  // What is being edited: the shared settings, or this province's own.
  const [scope, setScope] = useState("all");
  const source = scope === "province" ? own || meta?.settings?.table : meta?.settings?.table;
  useEffect(() => {
    if (open && meta) setScope(province && own ? "province" : "all");
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (open && source) setDraft(structuredClone(source));
  }, [open, source]);
  const dirty = useMemo(() => draft && source && (JSON.stringify(draft) !== JSON.stringify(source) || (scope === "province" && !own)), [draft, source, scope, own]);
  if (!meta || !draft) return null;
  const readOnly = !can("manage");
  const set = (patch) => setDraft((d) => ({ ...d, ...patch }));
  const fields = meta.fields.filter((f) => f.type !== "register");
  const allMerges = meta.merges.map((m) => m.key);
  const mergesOn = draft.merges || allMerges;
  const provinceLabel = meta.provinces.find((p) => p.key === province)?.label;

  const persist = async (body, done) => {
    setSaving(true);
    try {
      const settings = await saveSettings(body);
      queryClient.setQueryData(LEGAL_META_KEY, (old) => ({ ...old, settings }));
      message.success(done);
      onClose?.();
    } catch (e) {
      message.error(e?.response?.data?.message || "The table settings could not be saved.");
    } finally {
      setSaving(false);
    }
  };
  const save = () =>
    scope === "province"
      ? persist({ tableByProvince: { [province]: draft } }, `Table settings saved for ${provinceLabel}: its table follows them.`)
      : persist({ table: draft }, `Table settings saved: every docket table${Object.keys(meta.settings.tableByProvince || {}).length ? " without settings of its own" : ""} follows them.`);
  const useShared = () => persist({ tableByProvince: { [province]: null } }, `${provinceLabel} follows the shared table settings again.`);

  const columnsTab = (
    <Table
      size="small"
      rowKey="key"
      pagination={false}
      scroll={{ y: "52vh" }}
      dataSource={fields}
      columns={[
        { key: "section", title: "Section", width: 150, render: (_, f) => <Tag bordered={false}>{meta.sections.find((s) => s.key === f.section)?.label}</Tag> },
        {
          key: "show",
          title: "Shown",
          width: 70,
          align: "center",
          render: (_, f) => <Checkbox checked={!draft.hidden.includes(f.key)} disabled={readOnly || f.key === "docketNo"} onChange={(e) => set({ hidden: e.target.checked ? draft.hidden.filter((k) => k !== f.key) : [...draft.hidden, f.key] })} />,
        },
        { key: "field", title: "Field", width: 220, render: (_, f) => <Text>{f.label}</Text> },
        { key: "label", title: "Column heading", render: (_, f) => <Input size="small" disabled={readOnly} placeholder={f.label} value={draft.labels[f.key] || ""} onChange={(e) => set({ labels: { ...draft.labels, [f.key]: e.target.value } })} /> },
        { key: "width", title: "Width", width: 120, render: (_, f) => <InputNumber size="small" disabled={readOnly} min={60} max={800} step={10} placeholder={String(f.width || 130)} value={draft.widths[f.key] ?? null} onChange={(v) => set({ widths: { ...draft.widths, [f.key]: v || undefined } })} addonAfter="px" style={{ width: "100%" }} /> },
      ]}
    />
  );

  const mergesTab = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Space>
        <Switch checked={draft.merged} disabled={readOnly} onChange={(v) => set({ merged: v })} />
        <Text>{draft.merged ? "Fields read together show merged in one column" : "One column per field"}</Text>
      </Space>
      <Table
        size="small"
        rowKey="key"
        pagination={false}
        dataSource={meta.merges}
        columns={[
          { key: "on", title: "Merged", width: 80, align: "center", render: (_, m) => <Checkbox checked={mergesOn.includes(m.key)} disabled={readOnly || !draft.merged} onChange={(e) => set({ merges: e.target.checked ? [...mergesOn, m.key] : mergesOn.filter((k) => k !== m.key) })} /> },
          { key: "label", title: "Merged column", width: 230, render: (_, m) => <Text strong>{m.label}</Text> },
          { key: "fields", title: "Its fields", render: (_, m) => <Text type="secondary" style={{ fontSize: 12 }}>{m.fields.map((k) => meta.fields.find((f) => f.key === k)?.label).join(" · ")}</Text> },
          { key: "width", title: "Width", width: 120, render: (_, m) => <InputNumber size="small" disabled={readOnly} min={60} max={800} step={10} placeholder={String(m.width || 220)} value={draft.widths[m.key] ?? null} onChange={(v) => set({ widths: { ...draft.widths, [m.key]: v || undefined } })} addonAfter="px" style={{ width: "100%" }} /> },
        ]}
      />
    </Space>
  );

  const displayTab = (
    <Form layout="vertical" disabled={readOnly} component="div" style={{ maxWidth: 640 }}>
      <Form.Item label="Rows per page">
        <Select value={draft.pageSize} onChange={(v) => set({ pageSize: v })} options={[25, 50, 100, 200, 500].map((n) => ({ value: n, label: `${n} rows` }))} style={{ width: 160 }} />
      </Form.Item>
      <Form.Item label="The docket number frozen at the left" extra="It stays in view as the table scrolls sideways.">
        <Switch checked={draft.freezeDocket} onChange={(v) => set({ freezeDocket: v })} />
      </Form.Item>
      <Form.Item label="Sections shown when a table opens">
        <Checkbox.Group value={draft.sections} onChange={(v) => set({ sections: v.length ? v : ["case"] })} options={meta.sections.map((s) => ({ value: s.key, label: s.label }))} />
      </Form.Item>
    </Form>
  );

  return (
    <Modal
      open={open}
      onCancel={onClose}
      width="min(1000px, 96vw)"
      className="lg-modal"
      destroyOnHidden
      title={
        <Space>
          <SettingOutlined />
          Table settings — {scope === "province" ? provinceLabel : "Legal Docket"}
        </Space>
      }
      footer={
        readOnly ? (
          <Button onClick={onClose}>Close</Button>
        ) : (
          <Space wrap>
            {scope === "province" && own && (
              <Button onClick={useShared} loading={saving}>
                Use the shared settings
              </Button>
            )}
            <Button icon={<UndoOutlined />} disabled={!dirty} onClick={() => setDraft(structuredClone(source))}>
              Discard changes
            </Button>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="primary" icon={<SaveOutlined />} disabled={!dirty} loading={saving} onClick={save}>
              Save table settings
            </Button>
          </Space>
        )
      }
    >
      {readOnly && <Alert type="info" showIcon style={{ marginBottom: 12 }} message="Only an account that manages the Legal Docket changes the table settings. They are shown here as they are." />}
      {/* Opened from a province: its own settings, or the shared ones every table follows. */}
      {province && (
        <div className="lg-settings-scope">
          <Segmented
            value={scope}
            onChange={setScope}
            options={[
              { value: "province", label: `${provinceLabel} only` },
              { value: "all", label: "Every docket table (shared)" },
            ]}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>
            {scope === "province"
              ? own
                ? `${provinceLabel} has settings of its own; the other tables follow the shared ones.`
                : `${provinceLabel} follows the shared settings now. Saving here gives it settings of its own.`
              : `The settings every table follows${own ? `, except ${provinceLabel}, which has its own` : ""}.`}
          </Text>
        </div>
      )}
      <Tabs
        items={[
          { key: "columns", label: `Columns (${fields.length - draft.hidden.length} shown)`, children: columnsTab },
          { key: "merges", label: "Merged columns", children: mergesTab },
          { key: "display", label: "Display", children: displayTab },
        ]}
      />
    </Modal>
  );
}
