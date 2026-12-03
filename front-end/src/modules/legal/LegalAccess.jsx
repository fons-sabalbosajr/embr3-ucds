import { useMemo, useState } from "react";
import { Alert, Input, Segmented, Select, Space, Table, Tag, Typography } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import axios from "axios";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "../../config/api";
import { message } from "../../shared/feedback";
import { legalAccessList } from "./legalService";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Who holds the Legal Docket (Settings › Access, 3 Dec 2026): every account,
// its level — No access, View, Encode, Manage — and where the level comes
// from (its type, or set for it). The Developer or an Administrator changes a
// level here as in User Accounts (the same PUT /api/users/:id/legal-access);
// whoever manages the docket reads it.
// ---------------------------------------------------------------------------

const LABEL = { none: "No access", view: "View", edit: "Encode", manage: "Manage" };
const COLOR = { none: "default", view: "blue", edit: "purple", manage: "magenta" };
const TYPE = { developer: "Developer", admin: "Administrator", planning: "Planning Admin", records: "ERMS User", viewer: "Encoder" };

export default function LegalAccess() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["legal", "access"], queryFn: legalAccessList });
  const [show, setShow] = useState("holders");
  const [q, setQ] = useState("");
  const [saving, setSaving] = useState(null);
  const accounts = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (data?.accounts || []).filter((a) => (show === "all" || a.level !== "none") && (!s || `${a.name} ${a.username} ${a.email} ${a.division}`.toLowerCase().includes(s)));
  }, [data, show, q]);

  const set = async (a, value) => {
    setSaving(a.id);
    try {
      await axios.put(`${API_BASE_URL}/api/users/${encodeURIComponent(a.id)}/legal-access`, { legalAccess: value }, { withCredentials: true });
      queryClient.invalidateQueries({ queryKey: ["legal", "access"] });
      message.success(`${a.name || a.username}: ${value === "default" ? "follows the account type" : LABEL[value]}. It applies on their next request.`);
    } catch (e) {
      message.error(e?.response?.data?.error || e?.response?.data?.message || "The access could not be saved.");
    } finally {
      setSaving(null);
    }
  };

  if (error) return <Alert type="error" showIcon message={error?.response?.data?.message || "The accounts could not be read."} />;
  const counts = (data?.accounts || []).reduce((m, a) => ({ ...m, [a.level]: (m[a.level] || 0) + 1 }), {});
  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Paragraph type="secondary" style={{ margin: 0 }}>
        <b>View</b> reads the docket, its counts and tables. <b>Encode</b> also opens cases (taking the next docket number), encodes them, schedules conferences and runs VERA&rsquo;s check. <b>Manage</b> also changes the settings and lists, imports, applies VERA&rsquo;s fixes, removes cases and keeps the year containers. By type, the Developer and an Administrator manage, and an ERMS User of the Legal Services Unit encodes.
      </Paragraph>
      {!data?.canGrant && <Alert type="info" showIcon message="Only the Developer or an Administrator changes who holds the Legal Docket — here, or in Admin Settings › User Accounts." />}
      <Space wrap>
        <Segmented value={show} onChange={setShow} options={[{ value: "holders", label: `Holding it (${(data?.accounts || []).filter((a) => a.level !== "none").length})` }, { value: "all", label: `Every account (${(data?.accounts || []).length})` }]} />
        <Input allowClear prefix={<SearchOutlined />} placeholder="Name, username, division" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        {Object.entries(LABEL).map(([k, l]) => (
          <Tag key={k} color={COLOR[k]}>{l}: {counts[k] || 0}</Tag>
        ))}
      </Space>
      <Table
        size="small"
        rowKey="id"
        loading={isLoading}
        dataSource={accounts}
        pagination={{ pageSize: 20, size: "small", showSizeChanger: false }}
        columns={[
          { key: "name", title: "Account", render: (_, a) => <Space direction="vertical" size={0}><Text strong>{a.name || a.username}</Text><Text type="secondary" style={{ fontSize: 12 }}>{a.username}{a.division ? ` · ${a.division}` : ""}</Text></Space> },
          { key: "type", title: "Type", width: 200, render: (_, a) => <Space size={4} wrap><Tag>{TYPE[a.type] || a.type}</Tag>{a.ermsUnit && <Tag bordered={false}>{a.ermsUnit}</Tag>}</Space> },
          { key: "level", title: "Legal Docket", width: 150, render: (_, a) => <Tag color={COLOR[a.level]}>{LABEL[a.level]}</Tag> },
          { key: "from", title: "From", width: 140, render: (_, a) => <Text type="secondary" style={{ fontSize: 12 }}>{a.byType || !a.set ? "the account type" : "set for the account"}</Text> },
          {
            key: "change",
            title: "",
            width: 200,
            render: (_, a) =>
              data?.canGrant && !a.byType ? (
                <Select
                  size="small"
                  value={a.set || "default"}
                  loading={saving === a.id}
                  onChange={(v) => set(a, v)}
                  style={{ width: 180 }}
                  options={[{ value: "default", label: "By account type" }, ...Object.entries(LABEL).map(([value, label]) => ({ value, label }))]}
                />
              ) : null,
          },
        ]}
      />
    </Space>
  );
}
