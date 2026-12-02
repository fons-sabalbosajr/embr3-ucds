/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useEffect, useState } from "react";
import { Button, Card, DatePicker, Descriptions, Empty, Input, Popconfirm, Segmented, Select, Space, Table, Tabs, Tag, Tooltip, Typography } from "antd";
import { ClearOutlined, DeleteOutlined, EditOutlined, ReloadOutlined } from "@ant-design/icons";
import axios from "axios";
import dayjs from "dayjs";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { API_BASE } from "../../../config/api";
import { fetchCurrentUser } from "../../../api/universeService";
import { updateActivityLog, deleteActivityLog, purgeNonHumanLogs } from "../../../api/developerService";
import { message, modal } from "../../../shared/feedback";

const { Text, Title, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Admin Settings › Audit Logs: the audit trail, one tab per sub-application.
//
// Replaces two screens: System Settings › Activity History (one long table of
// everything) and the unlisted /admin/audit page, whose endpoint handed the
// whole trail, request bodies included, to any signed-in account. The server
// decides which tab an entry belongs to and redacts what it returns
// (services/auditLog.js); this screen only displays it.
//
// The Developer keeps the old screen's two actions, a note on an entry and
// deleting one, except on NAS entries: those are the record of who opened
// which document and the server refuses to change them.
// ---------------------------------------------------------------------------

const TABS = [
  { key: "erms", label: "ERMS", intro: "Records, Legal Services and Laboratory: filing, record edits, searches, access requests and unit settings." },
  { key: "ucds", label: "UCDS", intro: "The Universe Central Database: register edits, surveys, postings, colours and menu changes." },
  { key: "portal", label: "Document Portal", intro: "Requests for scanned documents: requests, decisions, messages, withdrawals and room settings." },
  { key: "nas", label: "NAS", intro: "Every document opened, refused or managed on the shared storage. The security record of file access; it cannot be edited." },
  { key: "admin", label: "Admin", intro: "Accounts, organisation units, profiles and Admin Settings." },
  { key: "vera", label: "VERA", intro: "The assistant: chats, scans, checks and the corrections applied from them." },
];

const UNIT = {
  records: { label: "Records", color: "#b45248" },
  legal: { label: "Legal", color: "#4a2250" },
  laboratory: { label: "Laboratory", color: "#415e20" },
};

// The legacy middleware's action types, in words (with the request method
// for the catch-all "Generic Action").
const LEGACY_ACTION = {
  "Update Data": "Edited",
  Patch: "Edited",
  "Added Data": "Added",
  "Read Data": "Viewed",
};
const METHOD_VERB = { GET: "Viewed", POST: "Submitted", PUT: "Edited", PATCH: "Edited", DELETE: "Deleted" };

/** "portal-decision" -> "Decision", "vera:corrections:apply" -> "Corrections apply". */
const actionName = (type, method) => {
  if (!type) return "—";
  if (type === "Generic Action") return METHOD_VERB[method] || "Action";
  if (LEGACY_ACTION[type]) return LEGACY_ACTION[type];
  // NAS entries keep their operation in the label ("document-view").
  const words = String(type).replace(/^(portal|vera|nas)[-:]/i, "").replace(/[-:_]+/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const ROLE = {
  developer: { label: "Developer", color: "geekblue" },
  admin: { label: "Administrator", color: "blue" },
  planning: { label: "Planning", color: "cyan" },
  records: { label: "ERMS", color: "volcano" },
  viewer: { label: "Encoder", color: "default" },
};

const fetchSummary = async () => (await axios.get(`${API_BASE}/audit/summary`, { withCredentials: true })).data;
const fetchActors = async () => (await axios.get(`${API_BASE}/audit/actors`, { withCredentials: true })).data.accounts;
const fetchLogs = async (category, params) =>
  (await axios.get(`${API_BASE}/audit/logs/${category}`, { params, withCredentials: true })).data;

const Details = ({ row }) => (
  <Descriptions size="small" column={{ xs: 1, md: 2 }} bordered style={{ maxWidth: 1100 }}>
    {row.method && <Descriptions.Item label="Request">{row.method} <Text code>{row.path || "—"}</Text></Descriptions.Item>}
    {row.serialNo && <Descriptions.Item label="Record">{row.serialNo}</Descriptions.Item>}
    {row.fileName && <Descriptions.Item label="File">{row.fileName}</Descriptions.Item>}
    {row.container && <Descriptions.Item label="Container">{row.container}</Descriptions.Item>}
    {row.ip && <Descriptions.Item label="From">{row.ip}</Descriptions.Item>}
    {row.detail && <Descriptions.Item label="Detail" span={2}>{row.detail}</Descriptions.Item>}
    {row.summary && row.summary !== row.actionLabel && <Descriptions.Item label="What happened" span={2}>{row.summary}</Descriptions.Item>}
    {row.actionLabel && <Descriptions.Item label="Recorded as" span={2}><Text style={{ fontSize: 12, wordBreak: "break-word" }}>{row.actionLabel}</Text></Descriptions.Item>}
    {row.message && <Descriptions.Item label="Developer's note" span={2}>{row.message}</Descriptions.Item>}
    {row.requestData && (
      <Descriptions.Item label="Data sent" span={2}>
        <pre style={{ margin: 0, maxHeight: 260, overflow: "auto", fontSize: 12, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
          {JSON.stringify(row.requestData, null, 2)}
        </pre>
        <Text type="secondary" style={{ fontSize: 12 }}>Passwords, codes and keys are hidden by the server.</Text>
      </Descriptions.Item>
    )}
  </Descriptions>
);

const LogTab = ({ category, intro, isDeveloper, actors = [] }) => {
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  const [username, setUsername] = useState("");
  const [range, setRange] = useState(null);
  const [outcome, setOutcome] = useState("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  // A new filter starts from the first page.
  useEffect(() => setPage(1), [q, username, range, outcome]);

  const params = {
    q: q || undefined,
    username: username || undefined,
    start: range?.[0] ? range[0].startOf("day").toISOString() : undefined,
    end: range?.[1] ? range[1].endOf("day").toISOString() : undefined,
    outcome: category === "nas" && outcome !== "all" ? outcome : undefined,
    page,
    pageSize,
  };
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["audit", category, params],
    queryFn: () => fetchLogs(category, params),
    placeholderData: (prev) => prev,
  });

  const changed = () => {
    queryClient.invalidateQueries({ queryKey: ["audit"] });
  };

  const editNote = (row) => {
    let note = row.message || "";
    modal.confirm({
      title: "Note on this entry",
      content: <Input.TextArea rows={4} defaultValue={note} placeholder="Shown with the entry in its details" onChange={(e) => (note = e.target.value)} />,
      okText: "Save",
      onOk: async () => {
        try {
          await updateActivityLog(row._id, { message: note });
          message.success("Note saved");
          changed();
        } catch (e) {
          message.error(e?.response?.data?.message || "Could not save the note");
        }
      },
    });
  };

  const remove = async (row) => {
    try {
      await deleteActivityLog(row._id);
      message.success("Entry deleted");
      changed();
    } catch (e) {
      message.error(e?.response?.data?.message || "Could not delete the entry");
    }
  };

  const columns = [
    {
      title: "When",
      dataIndex: "timestamp",
      width: 150,
      render: (d) =>
        d ? (
          <Tooltip title={dayjs(d).format("dddd, D MMMM YYYY, h:mm:ss A")}>
            <Space direction="vertical" size={0}>
              <Text style={{ fontSize: 13 }}>{dayjs(d).format("D MMM YYYY")}</Text>
              <Text type="secondary" style={{ fontSize: 12 }}>{dayjs(d).format("h:mm A")}</Text>
            </Space>
          </Tooltip>
        ) : (
          "—"
        ),
    },
    {
      title: "Who",
      dataIndex: "username",
      width: 210,
      render: (v, r) => (
        <Space direction="vertical" size={0} style={{ minWidth: 0, maxWidth: "100%" }}>
          <Text strong ellipsis={{ tooltip: r.name || v }}>{r.name || v || "—"}</Text>
          <Space size={4} wrap={false}>
            {r.name && <Text type="secondary" style={{ fontSize: 12 }}>@{v}</Text>}
            {ROLE[r.role] && <Tag color={ROLE[r.role].color} style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>{ROLE[r.role].label}</Tag>}
          </Space>
        </Space>
      ),
    },
    category === "erms" && {
      title: "Unit",
      dataIndex: "unit",
      width: 110,
      render: (u) => (UNIT[u] ? <Tag color={UNIT[u].color}>{UNIT[u].label}</Tag> : <Text type="secondary">—</Text>),
    },
    category === "nas" && {
      title: "Result",
      dataIndex: "success",
      width: 100,
      render: (s) => (s === false ? <Tag color="red">Refused</Tag> : <Tag color="green">OK</Tag>),
    },
    {
      title: "Action",
      dataIndex: "actionType",
      width: 170,
      render: (t, r) => (
        <Text strong ellipsis={{ tooltip: t }}>
          {actionName(category === "nas" && r.actionLabel ? r.actionLabel : t, r.method)}
        </Text>
      ),
    },
    {
      title: "Details",
      key: "details",
      ellipsis: true,
      render: (_, r) => {
        const text = [r.serialNo, r.fileName, r.container, r.detail || r.summary || r.actionLabel].filter(Boolean).join(" · ");
        return text ? <Tooltip title={text}><span>{text}</span></Tooltip> : <Text type="secondary">—</Text>;
      },
    },
    isDeveloper && category !== "nas" && {
      title: "",
      key: "actions",
      width: 90,
      fixed: "right",
      render: (_, r) => (
        <Space size={0}>
          <Tooltip title="Add or edit a note">
            <Button type="text" size="small" icon={<EditOutlined />} onClick={() => editNote(r)} aria-label="Edit note" />
          </Tooltip>
          <Popconfirm title="Delete this entry from the audit trail?" okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => remove(r)}>
            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="Delete entry" />
          </Popconfirm>
        </Space>
      ),
    },
  ].filter(Boolean);

  return (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Paragraph type="secondary" style={{ margin: 0 }}>{intro}</Paragraph>
      <Space wrap>
        <Input.Search allowClear placeholder="Search descriptions, records, files" onSearch={setQ} style={{ width: 280 }} />
        <Select
          allowClear
          showSearch
          placeholder="Anyone"
          value={username || undefined}
          onChange={(v) => setUsername(v || "")}
          style={{ width: 220 }}
          optionFilterProp="search"
          options={actors.map((a) => ({ value: a.username, search: `${a.name || ""} ${a.username}`, label: a.name ? `${a.name} (@${a.username})` : a.username }))}
        />
        <DatePicker.RangePicker value={range} onChange={setRange} allowEmpty={[true, true]} />
        {category === "nas" && (
          <Segmented
            value={outcome}
            onChange={setOutcome}
            options={[
              { label: "All", value: "all" },
              { label: "OK", value: "ok" },
              { label: "Refused", value: "failed" },
            ]}
          />
        )}
        <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()} aria-label="Refresh" />
      </Space>
      {error && <Text type="danger">{error?.response?.data?.message || "Could not load this log."}</Text>}
      <Table
        size="small"
        rowKey="_id"
        loading={isLoading}
        columns={columns}
        dataSource={data?.items || []}
        expandable={{ expandedRowRender: (row) => <Details row={row} /> }}
        tableLayout="fixed"
        sticky
        pagination={{
          current: page,
          pageSize,
          total: data?.total || 0,
          showSizeChanger: true,
          pageSizeOptions: [25, 50, 100, 200],
          showTotal: (t) => `${t.toLocaleString()} entr${t === 1 ? "y" : "ies"}`,
          onChange: (p, s) => {
            setPage(p);
            setPageSize(s);
          },
        }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No entries match" /> }}
        scroll={{ x: 980 }}
      />
    </Space>
  );
};

const AuditLogs = () => {
  const [params, setParams] = useSearchParams();
  const [isDeveloper, setIsDeveloper] = useState(false);
  useEffect(() => {
    fetchCurrentUser().then((me) => setIsDeveloper(me?.role === "developer")).catch(() => {});
  }, []);
  const queryClient = useQueryClient();
  const { data: summary } = useQuery({ queryKey: ["audit", "summary"], queryFn: fetchSummary });
  const { data: actors = [] } = useQuery({ queryKey: ["audit", "actors"], queryFn: fetchActors, staleTime: 5 * 60 * 1000 });
  const [purging, setPurging] = useState(false);

  const active = TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "erms";

  // Entries made by no current account (test runs, probes, scripts,
  // "system"): counted first, removed only once the Developer confirms.
  const purge = async () => {
    setPurging(true);
    try {
      const plan = await purgeNonHumanLogs({ dryRun: true });
      const total = (plan.mongo?.total || 0) + (plan.sql?.total || 0);
      if (!total) {
        message.info("Every entry in the audit trail was made by a current account.");
        return;
      }
      const actorsOut = new Map();
      for (const a of [...(plan.mongo?.byActor || []), ...(plan.sql?.byActor || [])]) actorsOut.set(a.username ?? "(no one)", (actorsOut.get(a.username ?? "(no one)") || 0) + a.entries);
      modal.confirm({
        width: 560,
        title: `Remove ${total.toLocaleString()} entries made by no current account?`,
        content: (
          <Space direction="vertical" size={6} style={{ width: "100%" }}>
            <Text type="secondary">
              Kept: everything by {plan.keep.join(", ")}. Removed for good, from MongoDB and SQL Server:
            </Text>
            <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid var(--ant-color-border-secondary, #eee)", borderRadius: 6, padding: "4px 8px" }}>
              {[...actorsOut].sort((a, b) => b[1] - a[1]).map(([who, n]) => (
                <div key={who} style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <Text code>{who}</Text>
                  <Text>{n.toLocaleString()}</Text>
                </div>
              ))}
            </div>
            {plan.sql?.error && <Text type="warning">SQL Server could not be read: {plan.sql.error}. Only MongoDB entries will be removed.</Text>}
            <Text type="danger">This cannot be undone.</Text>
          </Space>
        ),
        okText: "Remove them",
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            const done = await purgeNonHumanLogs({ dryRun: false });
            message.success(`Removed ${((done.mongo?.removed || 0) + (done.sql?.removed || 0)).toLocaleString()} entries.`);
            queryClient.invalidateQueries({ queryKey: ["audit"] });
          } catch (e) {
            message.error(e?.response?.data?.message || "Could not remove them.");
          }
        },
      });
    } catch (e) {
      message.error(e?.response?.data?.message || "Could not count them.");
    } finally {
      setPurging(false);
    }
  };

  return (
    <Card
      title={
        <Space direction="vertical" size={0}>
          <Title level={4} style={{ margin: 0 }}>Audit logs</Title>
          <Text type="secondary">What the people with an E-Universe account did, and when, in each part of the system. Newest first.</Text>
        </Space>
      }
      extra={
        isDeveloper ? (
          <Tooltip title="Entries made by no current account: test runs, probes, scripts and system processes.">
            <Button icon={<ClearOutlined />} loading={purging} onClick={purge}>
              Remove non-human entries
            </Button>
          </Tooltip>
        ) : null
      }
    >
      <Tabs
        activeKey={active}
        onChange={(key) => setParams({ tab: key }, { replace: true })}
        destroyInactiveTabPane
        items={TABS.map((t) => {
          const s = summary?.[t.key];
          return {
            key: t.key,
            label: (
              <Space size={6}>
                <span>{t.label}</span>
                {s && (
                  <Tooltip title={`${s.total.toLocaleString()} in all, ${s.week.toLocaleString()} in the last 7 days`}>
                    <Tag style={{ marginInlineEnd: 0 }} color={s.week ? "blue" : "default"}>{s.total.toLocaleString()}</Tag>
                  </Tooltip>
                )}
              </Space>
            ),
            children: <LogTab category={t.key} intro={t.intro} isDeveloper={isDeveloper} actors={actors} />,
          };
        })}
      />
    </Card>
  );
};

export default AuditLogs;
