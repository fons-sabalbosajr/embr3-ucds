import { useState } from "react";
import { useParams } from "react-router-dom";
import { Button, Card, Input, Segmented, Space, Table, Tag, Tooltip, Typography } from "antd";
import { ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import dayjs from "dayjs";
import { activity } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import LegalCaseWindow from "./LegalCaseWindow";
import { showDay } from "./legalFormat";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The docket's activity log (3 Dec 2026), in place of the workbook's
// Script_Log: every case opened, changed, imported, fixed by VERA's check or
// removed — who, when, and each field before and after. Newest first.
// ---------------------------------------------------------------------------

const ACTIONS = {
  created: { label: "Opened", color: "green" },
  updated: { label: "Changed", color: "blue" },
  imported: { label: "Imported", color: "geekblue" },
  "vera-fix": { label: "VERA fix", color: "purple" },
  "vera-undo": { label: "VERA fix undone", color: "default" },
  deleted: { label: "Removed", color: "red" },
  linked: { label: "Linked to register", color: "green" },
  unlinked: { label: "Unlinked", color: "default" },
};

export default function LegalActivity() {
  const { year: y } = useParams();
  const year = Number(y);
  const { field, meta } = useLegalMeta();
  const [action, setAction] = useState("all");
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(null);
  const { data = [], isLoading, refetch, isFetching } = useQuery({ queryKey: ["legal", "activity", year, action], queryFn: () => activity(year, { limit: 1500, action: action === "all" ? undefined : action }) });
  const s = q.trim().toLowerCase();
  const shown = s ? data.filter((r) => `${r.docketNo} ${r.by} ${(r.changes || []).map((c) => `${c.field} ${c.from} ${c.to}`).join(" ")}`.toLowerCase().includes(s)) : data;
  const show = (k, v) => (field?.[k]?.type === "date" ? showDay(v) : v) || <Text type="secondary">empty</Text>;

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`Activity log — ${year}`}
        description="Every case opened, changed, imported, fixed or removed: who, when, and what changed."
        actions={
          <Tooltip title="Read again">
            <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
          </Tooltip>
        }
      />
      <Card size="small" className="ucds-toolbar lg-toolbar">
        <Space wrap>
          <Segmented value={action} onChange={setAction} options={[{ value: "all", label: "All" }, ...Object.entries(ACTIONS).map(([value, a]) => ({ value, label: a.label }))]} />
          <Input allowClear prefix={<SearchOutlined />} placeholder="Docket, person, field or value" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 260 }} />
          <Text type="secondary">{shown.length.toLocaleString("en-US")} entries (the latest 1,500)</Text>
        </Space>
      </Card>
      <Table
        size="small"
        bordered
        rowKey={(r, i) => `${r.at}-${r.caseId}-${i}`}
        loading={isLoading}
        className="custom-table ucds-table lg-table"
        dataSource={shown}
        pagination={{ pageSize: 50, size: "small", showSizeChanger: false }}
        scroll={{ x: 1100, y: "calc(100vh - 330px)" }}
        onRow={(r) => ({ onDoubleClick: () => r.action !== "deleted" && setOpenId(r.caseId) })}
        columns={[
          { key: "at", dataIndex: "at", title: "When", width: 165, render: (v) => dayjs(v).format("MMM D, YYYY h:mm A") },
          { key: "action", dataIndex: "action", title: "What", width: 130, render: (v) => <Tag color={ACTIONS[v]?.color}>{ACTIONS[v]?.label || v}</Tag> },
          { key: "docketNo", dataIndex: "docketNo", title: "Docket", width: 170, render: (v) => <span className="lg-docket">{v || "—"}</span> },
          { key: "province", dataIndex: "province", title: "Province", width: 110, render: (v) => meta?.provinces.find((p) => p.key === v)?.label },
          { key: "by", dataIndex: "by", title: "By", width: 130 },
          {
            key: "changes",
            title: "Changes",
            render: (_, r) =>
              r.changes?.length ? (
                <div className="lg-changes">
                  {r.changes.slice(0, 6).map((c) => (
                    <div key={c.field}>
                      <span className="lg-history__field">{field?.[c.field]?.label || c.field}:</span> <Text delete type="secondary">{show(c.field, c.from)}</Text> → {show(c.field, c.to)}
                    </div>
                  ))}
                  {r.changes.length > 6 && <Text type="secondary">and {r.changes.length - 6} more</Text>}
                </div>
              ) : (
                <Text type="secondary">—</Text>
              ),
          },
        ]}
      />
      <LegalCaseWindow year={year} caseId={openId} onClose={() => setOpenId(null)} onDeleted={() => setOpenId(null)} />
    </div>
  );
}
