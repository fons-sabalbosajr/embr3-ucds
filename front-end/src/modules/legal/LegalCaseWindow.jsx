import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Col, Empty, Popconfirm, Row, Space, Spin, Tabs, Tag, Timeline, Tooltip, Typography } from "antd";
import { CloseOutlined, DeleteOutlined, FileProtectOutlined, EditOutlined, FolderOpenOutlined, HistoryOutlined, SaveOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import FloatingModal from "../../shared/components/FloatingModal";
import { message, modal } from "../../shared/feedback";
import { caseErmsDocuments, caseHistory, deleteCase, getCase, updateCase } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import FieldInput, { AddressBuilder } from "./FieldInput";
import { DriveAccountChip, openDrive } from "./driveAccess";
import { FieldValue, blank, showDay, statusColor } from "./legalFormat";
import RegisterLink from "./RegisterLink";
import LegalErmsDocuments from "./LegalErmsDocuments";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A case of the Legal Docket, in a window: the workbook's bands as four tabs
// of the sections read together (server schema.js TABS — the case and the
// establishment; the report, NOV and violations; the conference and the
// proceedings; the payment and referrals), each section under its heading,
// read or changed in place, and its history. The first tab also shows the
// establishment in the Universe Central DB, or the matches waiting for approval.
//
// Opened from a table (double-click), from the TC schedule, from VERA's check
// (on the section and fields she flagged, already editing), or just made.
// The docket number opens the case's folder on Google Drive.
// ---------------------------------------------------------------------------

const ACTION_LABEL = { created: "Opened", updated: "Changed", imported: "Imported from the workbook", "vera-fix": "Fixed by VERA's check", "vera-undo": "VERA's fix undone", deleted: "Removed", linked: "Linked to the Universe Central DB", unlinked: "Unlinked from the Universe Central DB" };

export default function LegalCaseWindow({ year, caseId, initial, focus, startEditing = false, onClose, onSaved, onDeleted }) {
  const { meta, field, can, choices } = useLegalMeta();
  const queryClient = useQueryClient();
  const open = Boolean(caseId);
  const { data: row, isLoading, error } = useQuery({
    queryKey: ["legal", "case", year, caseId],
    queryFn: () => getCase(year, caseId),
    enabled: open,
    initialData: initial && initial.id === caseId ? initial : undefined,
    staleTime: 0,
  });
  const [tab, setTab] = useState("case");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState({});
  const [saving, setSaving] = useState(false);

  const tabOf = (sectionKey) => meta?.tabs?.find((t) => t.sections.includes(sectionKey))?.key || "case";

  // Each opening: the tab of the section asked for (VERA's check), editing if asked and allowed.
  useEffect(() => {
    if (!open) return;
    setTab(focus?.section ? tabOf(focus.section) : "case");
    setEditing(Boolean(startEditing && can?.("edit")));
    setDraft({});
  }, [caseId, focus?.section, startEditing]); // eslint-disable-line react-hooks/exhaustive-deps

  const history = useQuery({ queryKey: ["legal", "case-history", year, caseId], queryFn: () => caseHistory(year, caseId), enabled: open && tab === "history" });
  // What ERMS Legal filed under the docket number (connected by it), counted on the tab.
  const erms = useQuery({ queryKey: ["legal", "case-erms", year, caseId, row?.docketNo], queryFn: () => caseErmsDocuments(year, caseId), enabled: open && Boolean(row?.docketNo), staleTime: 30 * 1000 });

  const valueOf = (key) => (key in draft ? draft[key] : row?.[key]);
  const set = (key, v) => setDraft((d) => ({ ...d, [key]: v }));
  const changed = useMemo(() => Object.fromEntries(Object.entries(draft).filter(([k, v]) => String(v ?? "") !== String(row?.[k] ?? ""))), [draft, row]);
  const dirty = Object.keys(changed).length > 0;
  const required = meta?.settings?.required || [];
  const missing = required.filter((k) => blank(valueOf(k)));
  const flagged = new Set(focus?.fields || []);

  const save = async () => {
    if (missing.length) return message.error(`Fill in ${missing.map((k) => field[k]?.label).join(", ")}.`);
    setSaving(true);
    try {
      const res = await updateCase(year, caseId, changed);
      queryClient.setQueryData(["legal", "case", year, caseId], res.case);
      queryClient.invalidateQueries({ queryKey: ["legal", "case-history", year, caseId] });
      message.success(res.changed ? `Saved: ${res.changed} field${res.changed === 1 ? "" : "s"} changed.` : "Nothing had changed.");
      setDraft({});
      setEditing(false);
      onSaved?.(res.case);
    } catch (e) {
      message.error(e?.response?.data?.message || "The case could not be saved.");
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    try {
      await deleteCase(year, caseId);
      message.success(`${row?.docketNo || "The case"} removed. Its docket number stays taken.`);
      onDeleted?.(caseId);
    } catch (e) {
      message.error(e?.response?.data?.message || "The case could not be removed.");
    }
  };

  // The company chosen from the docket or the register: what it fills in, where still empty.
  const fill = (values, item) => {
    const filled = Object.entries(values).filter(([k, v]) => v && blank(valueOf(k)));
    if (!filled.length) return;
    setDraft((d) => ({ ...d, ...Object.fromEntries(filled) }));
    message.info(`Filled ${filled.map(([k]) => field[k]?.label.toLowerCase()).join(", ")} from ${item.source === "register" ? `the register (${item.serial})` : "the docket"}.`);
  };

  // The address written from the built-in places; the barangay's centre where the case has no coordinates.
  const applyAddress = (values, point) => {
    const next = { ...values };
    if (point && blank(valueOf("latitude")) && blank(valueOf("longitude"))) Object.assign(next, { latitude: point.latitude, longitude: point.longitude });
    setDraft((d) => ({ ...d, ...next }));
    message.info(point && next.latitude ? `Address written; coordinates set to the ${point.of === "barangay" ? "barangay" : "town"}'s centre — replace them with the GPS reading when you have it.` : "Address written.");
  };

  const pattern = (f, v) => (f.pattern && v && !new RegExp(f.pattern).test(v) ? "warning" : undefined);

  const section = (key) => {
    const fields = meta.fields.filter((f) => f.section === key && f.type !== "register");
    return (
      <Row gutter={[16, 10]} className="lg-form">
        {fields.map((f) => {
          const v = valueOf(f.key);
          const wide = ["longtext"].includes(f.type) || ["company", "address", "emedCompliance", "driveUrl"].includes(f.key) || f.type === "multi";
          return (
            <Col key={f.key} xs={24} md={wide ? 24 : 12} xl={wide ? 24 : 8}>
              <div className={`lg-field${flagged.has(f.key) ? " is-flagged" : ""}${f.key in changed ? " is-changed" : ""}`}>
                <div className="lg-field__label">
                  <Tooltip title={f.hint}>
                    <span>
                      {f.label}
                      {required.includes(f.key) && <span className="lg-required"> *</span>}
                    </span>
                  </Tooltip>
                  {f.band && <span className="lg-field__band">{f.band}</span>}
                </div>
                {editing && !["docket", "computed"].includes(f.type) ? (
                  <FieldInput field={f} value={v} onChange={(x) => set(f.key, x)} onFill={fill} choices={choices(f, row?.province)} year={year} province={row?.province} status={required.includes(f.key) && blank(v) ? "error" : pattern(f, v)} />
                ) : (
                  <div className="lg-field__value">
                    <FieldValue field={f} row={{ ...row, ...draft }} holidays={meta.settings.holidays} />
                  </div>
                )}
                {editing && pattern(f, v) && <Text type="warning" style={{ fontSize: 11 }}>{f.hint}</Text>}
                {editing && f.key === "address" && <AddressBuilder provinceLabel={meta.provinces.find((p) => p.key === row?.province)?.label} town={valueOf("municipality")} onApply={applyAddress} />}
              </div>
            </Col>
          );
        })}
      </Row>
    );
  };

  const historyPane = history.isLoading ? (
    <Spin />
  ) : !history.data?.length ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No history yet." />
  ) : (
    <Timeline
      items={history.data.map((h) => ({
        color: h.action === "deleted" ? "red" : h.action === "created" ? "green" : h.action.startsWith("vera") ? "purple" : "blue",
        children: (
          <div className="lg-history">
            <div>
              <Text strong>{ACTION_LABEL[h.action] || h.action}</Text> <Text type="secondary">by {h.by} · {dayjs(h.at).format("MMM D, YYYY h:mm A")}</Text>
            </div>
            {h.changes?.map((c) => (
              <div key={c.field} className="lg-history__change">
                <span className="lg-history__field">{field[c.field]?.label || c.field}:</span> <Text delete type="secondary">{(field[c.field]?.type === "date" ? showDay(c.from) : c.from) || "empty"}</Text> → <Text>{(field[c.field]?.type === "date" ? showDay(c.to) : c.to) || "empty"}</Text>
              </div>
            ))}
          </div>
        ),
      }))}
    />
  );

  const title = row ? (
    <Space size={8}>
      <span className="lg-window-docket">{row.docketNo || "No docket number"}</span>
      <strong className="lg-window-company">{row.company || ""}</strong>
    </Space>
  ) : (
    "Case"
  );

  return (
    <FloatingModal
      open={open}
      onCancel={() => (dirty ? modal.confirm({ title: "Leave without saving?", content: "The changes made here are lost.", okText: "Leave", onOk: () => onClose?.() }) : onClose?.())}
      title={title}
      extra={
        row ? (
          <Space size={6}>
            <Tag>{meta?.provinces.find((p) => p.key === row.province)?.label}</Tag>
            {row.status && <Tag color={statusColor(row.status)}>{row.status}</Tag>}
          </Space>
        ) : null
      }
      width={1180}
      height="min(88vh, 900px)"
      maxHeight="min(88vh, 900px)"
      bodyStyle={{ overflow: "hidden", display: "flex", flexDirection: "column" }}
      resizable={false}
      footer={
        row && (
          <div className="lg-window-foot">
            <Space wrap>
              {row.driveUrl ? (
                <Button icon={<FolderOpenOutlined />} onClick={() => openDrive(row.driveUrl)}>
                  Case folder (Google Drive)
                </Button>
              ) : (
                <Tooltip title="Link the folder on the Case tab, then the docket number opens it">
                  <Button icon={<FolderOpenOutlined />} disabled>
                    No Drive folder yet
                  </Button>
                </Tooltip>
              )}
              <DriveAccountChip compact />
              <Text type="secondary" style={{ fontSize: 12 }}>
                {row.updatedAt ? `Changed ${dayjs(row.updatedAt).format("MMM D, YYYY h:mm A")} by ${row.updatedBy}` : row.createdBy ? `${row.source === "import" ? "Imported" : "Opened"} by ${row.createdBy}` : ""}
              </Text>
            </Space>
            <Space wrap>
              {can?.("manage") && !editing && (
                <Popconfirm title={`Remove ${row.docketNo}?`} description="The case leaves the docket; its number stays taken. Its history keeps what it held." okText="Remove" okButtonProps={{ danger: true }} onConfirm={remove}>
                  <Button danger icon={<DeleteOutlined />}>
                    Remove
                  </Button>
                </Popconfirm>
              )}
              {editing ? (
                <>
                  <Popconfirm title="Leave without saving?" disabled={!dirty} onConfirm={() => { setDraft({}); setEditing(false); }}>
                    <Button icon={<CloseOutlined />} onClick={() => !dirty && setEditing(false)}>
                      Cancel
                    </Button>
                  </Popconfirm>
                  <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={save}>
                    Save{dirty ? ` (${Object.keys(changed).length})` : ""}
                  </Button>
                </>
              ) : (
                <>
                  <Button onClick={onClose}>Close</Button>
                  {can?.("edit") && (
                    <Button type="primary" icon={<EditOutlined />} onClick={() => setEditing(true)}>
                      Edit
                    </Button>
                  )}
                </>
              )}
            </Space>
          </div>
        )
      }
      className="lg-window"
    >
      {error ? (
        <Alert type="error" showIcon message={error?.response?.data?.message || "The case could not be read."} />
      ) : isLoading || !row || !meta ? (
        <div style={{ display: "grid", placeItems: "center", minHeight: 240 }}>
          <Spin />
        </div>
      ) : (
        <>
          {focus?.detail && <Alert type="warning" showIcon className="lg-window-focus" message={<span>VERA: {focus.detail}</span>} />}
          {editing && dirty && <Alert type="info" showIcon className="lg-window-focus" message={`${Object.keys(changed).length} change(s) not saved yet: ${Object.keys(changed).map((k) => field[k]?.label).join(", ")}.`} />}
          <Tabs
            className="lg-window-tabs"
            activeKey={tab}
            onChange={setTab}
            items={[
              ...meta.tabs.map((t) => {
                const s = { key: t.key, label: t.label };
                const fields = meta.fields.filter((f) => t.sections.includes(f.section) && f.type !== "register");
                const filled = fields.filter((f) => !blank(valueOf(f.key)) && f.type !== "computed").length;
                const hasFlag = fields.some((f) => flagged.has(f.key));
                return {
                  key: s.key,
                  label: (
                    <span className={hasFlag ? "lg-tab-flag" : undefined}>
                      {s.label} <span className="lg-tab-count">{filled}</span>
                    </span>
                  ),
                  children: (
                    <div className="lg-window-pane">
                      {t.key === "case" && <RegisterLink year={year} row={row} canEdit={can("edit")} onChanged={(c) => { queryClient.setQueryData(["legal", "case", year, caseId], c); onSaved?.(c); }} />}
                      {t.sections.map((key) => (
                        <div key={key} className="lg-window-section">
                          {t.sections.length > 1 && <div className="lg-window-section__head">{meta.sections.find((x) => x.key === key)?.label}</div>}
                          {section(key)}
                        </div>
                      ))}
                    </div>
                  ),
                };
              }),
              {
                key: "erms",
                label: (
                  <span>
                    <FileProtectOutlined /> ERMS documents {erms.data?.count > 0 && <span className="lg-tab-count">{erms.data.count}</span>}
                  </span>
                ),
                children: (
                  <div className="lg-window-pane">
                    <LegalErmsDocuments query={row?.docketNo ? erms : { data: { docketNo: null } }} />
                  </div>
                ),
              },
              { key: "history", label: <span><HistoryOutlined /> History</span>, children: <div className="lg-window-pane">{historyPane}</div> },
            ]}
          />
        </>
      )}
    </FloatingModal>
  );
}
