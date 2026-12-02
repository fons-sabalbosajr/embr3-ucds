/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Descriptions, Empty, Form, Input, Modal, Radio, Segmented, Space, Spin, Table, Tag, Tooltip, Typography } from "antd";
import { CheckOutlined, CloseOutlined, ReloadOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useYear } from "../../../context/YearContext";
import { UcdsHeader } from "../ucdsTheme";
import { VeraFlame } from "../../vera/VeraMark";
import { message, modal } from "../../../shared/feedback";
import { approveRegisterIntake, dismissRegisterIntake, fetchRegisterIntake, fetchRegisterIntakeProposal } from "../ucdsService";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Universe Central DB › Register intake (2 Dec 2026).
//
// The ECCs the Records Unit filed in ERMS — new ECCs not yet in the register,
// and amended ECCs — for the Planning Unit to add to the active year's
// register. VERA has read each one against the register: an ECC Ref No it
// already holds means updating that establishment (never adding a second);
// a firm of the same name is shown so a duplicate is seen before it is made.
// On approval VERA writes the row and links the ERMS record to it
// (server services/vera/registerIntake.js).
// ---------------------------------------------------------------------------

const FIELD_LABELS = {
  name: "Proponent",
  title: "Project title",
  ecc_cnc: "ECC/CNC No.",
  permit_process: "Permit process",
  date_approved: "Date approved",
  date_amended: "Date amended",
  industry_type: "Industry type",
  city: "City/Municipality",
  brgy: "Barangay",
  address: "Address",
};

const KIND = {
  new: { label: "New ECC", color: "blue" },
  amended: { label: "Amended ECC", color: "purple" },
};
const STATUS = {
  pending: { label: "Waiting", color: "gold" },
  approved: { label: "Added", color: "green" },
  dismissed: { label: "Dismissed", color: "default" },
};

const fmt = (d) => (d ? dayjs(d).format("D MMM YYYY") : "—");

/** VERA's proposal for one entry, and Planning's decision on it. */
function DecideModal({ entryId, onClose, onDone }) {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [action, setAction] = useState(null);
  const [target, setTarget] = useState(null);
  const { data: p, isLoading, error } = useQuery({
    queryKey: ["register-intake", "proposal", entryId],
    queryFn: () => fetchRegisterIntakeProposal(entryId),
    enabled: Boolean(entryId),
  });

  // The establishments Planning may update: the one VERA chose, and every
  // other the ECC Ref No could mean.
  const choices = useMemo(() => {
    if (!p) return [];
    const list = [p.target, ...(p.sameNumber || [])].filter(Boolean);
    return [...new Map(list.map((r) => [r.sort_key, r])).values()];
  }, [p]);

  useEffect(() => {
    if (!p) return;
    setAction(p.action);
    setTarget(p.target?.sort_key || null);
  }, [p]);

  // The fields follow the decision: an update's changes for the chosen
  // establishment, or the new row VERA built from the record.
  useEffect(() => {
    if (!p || !action) return;
    form.resetFields();
    form.setFieldsValue(action === "update" ? p.amendments?.[target] || {} : p.newRow || {});
  }, [p, action, target, form]);

  const shown = action === "update" ? ["ecc_cnc", "date_amended", "title"] : Object.keys(FIELD_LABELS);
  const canAdd = Boolean(p?.newRow);

  const submit = async () => {
    if (action === "update" && !target) {
      message.warning("Choose the establishment to update.");
      return;
    }
    setSaving(true);
    try {
      const fields = form.getFieldsValue();
      const result = await approveRegisterIntake(entryId, { action, sortKey: action === "update" ? target : undefined, fields });
      message.success(`${result.action === "add" ? "Added" : "Updated"} ${result.sortKey} in the register${result.linked ? ", and linked the ERMS record" : ""}.`);
      onDone();
    } catch (e) {
      message.error(e?.response?.data?.message || "VERA could not write it to the register.");
    } finally {
      setSaving(false);
    }
  };

  const e = p?.entry;
  return (
    <Modal
      open={Boolean(entryId)}
      onCancel={onClose}
      width={820}
      title={
        <Space>
          <VeraFlame size={20} label="VERA" />
          <span>{e ? `${KIND[e.kind]?.label || "ECC"} · ${e.permitNumber || e.serialNo}` : "Register intake"}</span>
        </Space>
      }
      okText={action === "update" ? "Approve — update the register" : "Approve — add to the register"}
      okButtonProps={{ icon: <CheckOutlined />, loading: saving, disabled: !p || (action === "add" && !canAdd) }}
      onOk={submit}
      destroyOnHidden
    >
      {isLoading && <Spin style={{ display: "block", margin: "32px auto" }} />}
      {error && <Alert type="error" showIcon message={error?.response?.data?.message || "Could not read this entry."} />}
      {p && e && (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Descriptions size="small" bordered column={2}>
            <Descriptions.Item label="ERMS record">{e.serialNo}</Descriptions.Item>
            <Descriptions.Item label="Filed">{`${fmt(e.filedAt)}${e.filedBy ? ` by ${e.filedBy}` : ""}`}</Descriptions.Item>
            <Descriptions.Item label="Proponent" span={2}>{e.proponentName || "—"}</Descriptions.Item>
            <Descriptions.Item label="Project" span={2}>{e.projectTitle || "—"}</Descriptions.Item>
            <Descriptions.Item label="ECC Ref No">{[e.permitNumber, ...(e.refs || [])].filter(Boolean).join(", ") || "—"}</Descriptions.Item>
            <Descriptions.Item label="Province">{e.provinceLabel || "—"}</Descriptions.Item>
          </Descriptions>

          {/* What VERA found in the register. */}
          {p.sameNumber?.length > 0 ? (
            <Alert
              type="info"
              showIcon
              message={`The ECC Ref No is already in the ${p.register} register`}
              description={
                <Space direction="vertical" size={2}>
                  {p.sameNumber.map((r) => (
                    <Text key={r.sort_key} style={{ fontSize: 12 }}>
                      <Text code>{r.sort_key}</Text> {r.name || r.title || "—"} · {r.ecc_cnc}
                      {r.sure ? "" : <Text type="secondary"> (the number may also mean this one)</Text>}
                    </Text>
                  ))}
                  <Text type="secondary" style={{ fontSize: 12 }}>Update that establishment: adding it again would make a duplicate.</Text>
                </Space>
              }
            />
          ) : (
            <Alert type="success" showIcon message={`Not in the ${p.register} register yet`} description={`VERA will add it as ${p.sortKey || "a new establishment"}.`} />
          )}
          {p.sameName?.length > 0 && (
            <Alert
              type="warning"
              showIcon
              message="A firm of the same name is in the register"
              description={
                <Space direction="vertical" size={2}>
                  {p.sameName.map((r) => (
                    <Text key={r.sort_key} style={{ fontSize: 12 }}>
                      <Text code>{r.sort_key}</Text> {r.name || "—"} · {r.title || "—"} · {r.ecc_cnc || "no ECC/CNC"}
                    </Text>
                  ))}
                  <Text type="secondary" style={{ fontSize: 12 }}>If it is the same project, update it instead of adding a new one.</Text>
                </Space>
              }
            />
          )}

          <Space wrap>
            <Text strong>Decision</Text>
            <Radio.Group value={action} onChange={(ev) => setAction(ev.target.value)} optionType="button" buttonStyle="solid">
              <Radio.Button value="update" disabled={!choices.length && !p.sameName?.length}>Update an establishment</Radio.Button>
              <Radio.Button value="add" disabled={!canAdd}>
                <Tooltip title={canAdd ? "" : "The ECC Ref No is already in the register."}>Add a new establishment</Tooltip>
              </Radio.Button>
            </Radio.Group>
          </Space>
          {action === "update" && (
            <Radio.Group value={target} onChange={(ev) => setTarget(ev.target.value)} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {[...choices, ...(p.sameName || []).filter((r) => !choices.some((c) => c.sort_key === r.sort_key))].map((r) => (
                <Radio key={r.sort_key} value={r.sort_key}>
                  <Text code>{r.sort_key}</Text> {r.name || r.title || "—"}
                </Radio>
              ))}
            </Radio.Group>
          )}

          <div>
            <Paragraph type="secondary" style={{ marginBottom: 8 }}>
              {action === "update" ? "What VERA will change on the establishment. Correct anything before approving." : "The register row VERA built from the ERMS record. Correct anything before approving."}
            </Paragraph>
            <Form form={form} layout="vertical" size="small" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", columnGap: 12 }}>
              {shown.map((k) => (
                <Form.Item key={k} name={k} label={FIELD_LABELS[k]} style={{ marginBottom: 8, gridColumn: ["title", "address", "name"].includes(k) ? "1 / -1" : undefined }}>
                  <Input allowClear />
                </Form.Item>
              ))}
            </Form>
          </div>
        </Space>
      )}
    </Modal>
  );
}

const RegisterIntake = () => {
  const { activeYear } = useYear();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("pending");
  const [page, setPage] = useState(1);
  const [deciding, setDeciding] = useState(null);
  useEffect(() => setPage(1), [status]);

  const { data, isLoading, isFetching, refetch, error } = useQuery({
    queryKey: ["register-intake", status, page],
    queryFn: () => fetchRegisterIntake({ status, page, pageSize: 25 }),
    placeholderData: (prev) => prev,
  });
  const changed = () => queryClient.invalidateQueries({ queryKey: ["register-intake"] });

  const dismiss = (row) => {
    let reason = "";
    modal.confirm({
      title: `Dismiss ${row.permitNumber || row.serialNo}?`,
      content: (
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text type="secondary">It stays out of the register. Say why, for the record (optional).</Text>
          <Input.TextArea rows={3} maxLength={500} onChange={(e) => (reason = e.target.value)} placeholder="e.g. Not a Region III project" />
        </Space>
      ),
      okText: "Dismiss",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await dismissRegisterIntake(row._id, reason);
          message.success("Dismissed");
          changed();
        } catch (e) {
          message.error(e?.response?.data?.message || "Could not dismiss it.");
        }
      },
    });
  };

  const columns = [
    { title: "Filed", dataIndex: "filedAt", width: 120, render: (d, r) => <Tooltip title={r.filedBy ? `by ${r.filedBy}` : ""}>{fmt(d)}</Tooltip> },
    { title: "Type", dataIndex: "kind", width: 120, render: (k) => <Tag color={KIND[k]?.color}>{KIND[k]?.label || k}</Tag> },
    { title: "ECC Ref No", dataIndex: "permitNumber", width: 200, render: (v, r) => <Text style={{ fontFamily: "monospace", fontSize: 12 }}>{v || r.serialNo}</Text> },
    {
      title: "Proponent / project",
      key: "who",
      ellipsis: true,
      render: (_, r) => (
        <Space direction="vertical" size={0} style={{ minWidth: 0 }}>
          <Text strong ellipsis={{ tooltip: r.proponentName }}>{r.proponentName || "—"}</Text>
          <Text type="secondary" style={{ fontSize: 12 }} ellipsis={{ tooltip: r.projectTitle }}>{r.projectTitle || "—"}</Text>
        </Space>
      ),
    },
    { title: "Province", dataIndex: "provinceLabel", width: 120 },
    {
      title: "Status",
      dataIndex: "status",
      width: 150,
      render: (s, r) => (
        <Space direction="vertical" size={0}>
          <Tag color={STATUS[s]?.color}>{s === "approved" && r.result?.action === "update" ? "Updated" : STATUS[s]?.label || s}</Tag>
          {r.result?.sortKey && <Text type="secondary" style={{ fontSize: 12 }}>{r.result.sortKey}</Text>}
          {r.decidedBy && <Text type="secondary" style={{ fontSize: 12 }}>{`by ${r.decidedBy}`}</Text>}
        </Space>
      ),
    },
    {
      title: "",
      key: "actions",
      width: 190,
      render: (_, r) =>
        r.status === "pending" ? (
          <Space size={4}>
            <Button type="primary" size="small" icon={<CheckOutlined />} onClick={() => setDeciding(r._id)}>Review</Button>
            <Button size="small" icon={<CloseOutlined />} onClick={() => dismiss(r)}>Dismiss</Button>
          </Space>
        ) : null,
    },
  ];

  return (
    <Space direction="vertical" size={10} style={{ width: "100%" }}>
      <UcdsHeader
        title={`Register intake — ${activeYear || ""}`}
        description="New and amended ECCs the Records Unit filed in ERMS. Review each one: VERA checks it against the register, then adds it (or updates the establishment for an amendment) and links the ERMS record."
        extra={null}
        actions={<VeraFlame size={28} label="VERA" />}
      />
      <Space wrap>
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { label: "Waiting", value: "pending" },
            { label: "Added", value: "approved" },
            { label: "Dismissed", value: "dismissed" },
            { label: "All", value: "all" },
          ]}
        />
        <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()} aria-label="Refresh" />
      </Space>
      {error && <Alert type="error" showIcon message={error?.response?.data?.message || "Could not load the intake."} />}
      <Table
        size="small"
        rowKey="_id"
        loading={isLoading}
        columns={columns}
        dataSource={data?.items || []}
        tableLayout="fixed"
        scroll={{ x: 1000 }}
        pagination={{ current: page, pageSize: 25, total: data?.total || 0, onChange: setPage, showTotal: (t) => `${t} ${t === 1 ? "entry" : "entries"}` }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={status === "pending" ? "Nothing waiting. New ECCs from Records appear here." : "No entries"} /> }}
      />
      <DecideModal
        entryId={deciding}
        onClose={() => setDeciding(null)}
        onDone={() => {
          setDeciding(null);
          changed();
        }}
      />
    </Space>
  );
};

export default RegisterIntake;
