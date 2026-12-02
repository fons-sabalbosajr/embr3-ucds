/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useEffect, useMemo, useState } from "react";
import { Alert, Button, Card, Col, DatePicker, Empty, Input, Popconfirm, Row, Segmented, Select, Skeleton, Space, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { ClearOutlined, DeleteOutlined, DownloadOutlined, LoginOutlined, LogoutOutlined, ReloadOutlined } from "@ant-design/icons";
import axios from "axios";
import dayjs from "dayjs";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE } from "../../../config/api";
import { fetchCurrentUser } from "../../../api/universeService";
import { message, modal } from "../../../shared/feedback";

const { Text, Title } = Typography;

// ---------------------------------------------------------------------------
// Admin Settings › Sign-in History — the sign-in data, managed (2 Dec 2026).
//
// Every sign-in and sign-out, with the address and browser, as the desktop
// ERMS kept per unit. Filtered by text, account, event and period on the
// server and paged there; summed up for the same filters (sign-ins, people,
// addresses, sign-ins per day, the most active accounts); exported as a
// spreadsheet; and, for the Developer, entries removed — chosen rows, or
// everything before a date (counted first, then confirmed). Who is online
// now is on the main dashboard (shared/components/OnlineUsersCard).
// ---------------------------------------------------------------------------

const client = axios.create({ baseURL: `${API_BASE}/sign-in-history`, withCredentials: true });

const ROLE_COLOR = { developer: "geekblue", admin: "blue", planning: "cyan", records: "volcano", viewer: "default" };
const ROLE_LABEL = { developer: "Developer", admin: "Administrator", planning: "Planning", records: "ERMS", viewer: "Encoder" };

/** "Chrome on Windows", from the stored browser string. */
function browserOf(ua) {
  const s = String(ua || "");
  if (!s) return "—";
  const browser = /Edg\//.test(s) ? "Edge" : /OPR\//.test(s) ? "Opera" : /Chrome\//.test(s) ? "Chrome" : /Firefox\//.test(s) ? "Firefox" : /Safari\//.test(s) ? "Safari" : /curl|node|axios|python/i.test(s) ? "A script" : "Browser";
  const os = /Windows/.test(s) ? "Windows" : /Android/.test(s) ? "Android" : /iPhone|iPad/.test(s) ? "iPhone / iPad" : /Mac OS X/.test(s) ? "macOS" : /Linux/.test(s) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}

const paramsOf = (f) => ({
  q: f.q || undefined,
  username: f.username || undefined,
  event: f.event !== "all" ? f.event : undefined,
  from: f.range?.[0] ? f.range[0].startOf("day").toISOString() : undefined,
  to: f.range?.[1] ? f.range[1].endOf("day").toISOString() : undefined,
});

const BLANK = { q: "", username: "", event: "all", range: null };

/** Sign-ins per day, as small bars (the latest 30 days of the filtered period). */
function DayBars({ days = [] }) {
  const max = Math.max(1, ...days.map((d) => d.signIns));
  if (!days.length) return <Text type="secondary">No sign-ins in this period.</Text>;
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 90, paddingTop: 4 }}>
      {days.map((d) => (
        <Tooltip key={d.day} title={`${dayjs(d.day).format("ddd, D MMM")}: ${d.signIns} sign-in${d.signIns === 1 ? "" : "s"}, ${d.accounts} ${d.accounts === 1 ? "person" : "people"}`}>
          <div style={{ flex: 1, minWidth: 4, height: `${Math.max(4, (d.signIns / max) * 100)}%`, background: "var(--ant-color-primary, #1677ff)", opacity: 0.8, borderRadius: "3px 3px 0 0" }} />
        </Tooltip>
      ))}
    </div>
  );
}

export default function SignInHistory() {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState("");
  const [filters, setFilters] = useState(BLANK);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState([]);
  const [isDeveloper, setIsDeveloper] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    fetchCurrentUser().then((me) => setIsDeveloper(me?.role === "developer")).catch(() => {});
  }, []);
  // A new filter starts from the first page, with nothing chosen.
  useEffect(() => {
    setPage(1);
    setSelected([]);
  }, [filters]);

  const params = paramsOf(filters);
  const { data, isLoading, isFetching, error, refetch } = useQuery({
    queryKey: ["admin", "sign-in", "data", params, page, pageSize],
    queryFn: async () => (await client.get("/data", { params: { ...params, page, pageSize } })).data,
    placeholderData: keepPreviousData,
  });
  const { data: summary, isLoading: summing } = useQuery({
    queryKey: ["admin", "sign-in", "summary", params],
    queryFn: async () => (await client.get("/summary", { params })).data,
  });
  // The people, for the account filter (the audit trail's list of accounts).
  const { data: accounts = [] } = useQuery({
    queryKey: ["audit", "actors"],
    queryFn: async () => (await axios.get(`${API_BASE}/audit/actors`, { withCredentials: true })).data.accounts,
    staleTime: 5 * 60 * 1000,
  });
  const roleOf = useMemo(() => new Map(accounts.map((a) => [a.username, a.role])), [accounts]);

  const changed = () => {
    setSelected([]);
    queryClient.invalidateQueries({ queryKey: ["admin", "sign-in"] });
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await client.get("/export.csv", { params, responseType: "blob" });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = `sign-in-history-${dayjs().format("YYYY-MM-DD")}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      message.success(data?.total > 10000 ? "Exported the newest 10,000 entries. Narrow the period for the rest." : "Exported.");
    } catch {
      message.error("The sign-in history could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  const removeSelected = async () => {
    try {
      const { removed } = (await client.post("/remove", { ids: selected })).data;
      message.success(`Removed ${removed} entr${removed === 1 ? "y" : "ies"}.`);
      changed();
    } catch (e) {
      message.error(e?.response?.data?.message || "Could not remove them.");
    }
  };

  // Everything before a date: counted first, then confirmed.
  const purge = () => {
    let before = dayjs().subtract(1, "year").startOf("day");
    modal.confirm({
      title: "Remove sign-in history before a date",
      content: (
        <Space direction="vertical" style={{ width: "100%" }}>
          <Text type="secondary">Every sign-in and sign-out before the date chosen is removed for good, from MongoDB and SQL Server. You are shown how many first.</Text>
          <DatePicker defaultValue={before} onChange={(d) => (before = d)} disabledDate={(d) => d && d.isAfter(dayjs())} style={{ width: "100%" }} />
        </Space>
      ),
      okText: "Count them",
      onOk: async () => {
        if (!before) return;
        try {
          const plan = (await client.post("/purge", { before: before.toISOString(), dryRun: true })).data;
          const n = Math.max(plan.mongo, plan.sql);
          if (!n) {
            message.info(`Nothing is recorded before ${before.format("D MMM YYYY")}.`);
            return;
          }
          modal.confirm({
            title: `Remove ${n.toLocaleString()} entries from before ${before.format("D MMM YYYY")}?`,
            content: <Text type="danger">This cannot be undone.</Text>,
            okText: "Remove them",
            okButtonProps: { danger: true },
            onOk: async () => {
              const done = (await client.post("/purge", { before: before.toISOString(), dryRun: false })).data;
              message.success(`Removed ${done.removed.toLocaleString()} entries.`);
              changed();
            },
          });
        } catch (e) {
          message.error(e?.response?.data?.message || "Could not count them.");
        }
      },
    });
  };

  const columns = [
    {
      title: "When",
      dataIndex: "at",
      key: "at",
      width: 170,
      render: (d) => (
        <Tooltip title={dayjs(d).format("dddd, D MMMM YYYY, h:mm:ss A")}>
          <Space direction="vertical" size={0}>
            <Text style={{ fontSize: 13 }}>{dayjs(d).format("D MMM YYYY")}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>{dayjs(d).format("h:mm:ss A")}</Text>
          </Space>
        </Tooltip>
      ),
    },
    {
      title: "Event",
      dataIndex: "event",
      key: "event",
      width: 120,
      render: (e) => (e === "sign-in" ? <Tag color="green" icon={<LoginOutlined />}>Signed in</Tag> : <Tag icon={<LogoutOutlined />}>Signed out</Tag>),
    },
    {
      title: "Account",
      key: "who",
      width: 240,
      render: (_, r) => (
        <Space direction="vertical" size={0} style={{ minWidth: 0, maxWidth: "100%" }}>
          <Text strong ellipsis={{ tooltip: r.name || r.username }}>{r.name || r.username || "—"}</Text>
          <Space size={4}>
            {r.name && <Text type="secondary" style={{ fontSize: 12 }}>@{r.username}</Text>}
            {roleOf.get(r.username) ? (
              <Tag color={ROLE_COLOR[roleOf.get(r.username)]} style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>{ROLE_LABEL[roleOf.get(r.username)] || roleOf.get(r.username)}</Tag>
            ) : (
              <Tag style={{ fontSize: 11, lineHeight: "16px", marginInlineEnd: 0 }}>no account now</Tag>
            )}
          </Space>
        </Space>
      ),
    },
    { title: "Address", dataIndex: "ip", key: "ip", width: 150, render: (v) => <Text copyable={v ? { text: v } : false} style={{ fontFamily: "monospace", fontSize: 12 }}>{v || "—"}</Text> },
    { title: "Browser", dataIndex: "userAgent", key: "ua", ellipsis: true, render: (v) => <Tooltip title={v}><Text type="secondary" style={{ fontSize: 12 }}>{browserOf(v)}</Text></Tooltip> },
  ];

  const period = summary?.first && summary?.last ? `${dayjs(summary.first).format("D MMM YYYY")} – ${dayjs(summary.last).format("D MMM YYYY")}` : "—";

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Card
        title={
          <Space direction="vertical" size={0}>
            <Title level={4} style={{ margin: 0 }}>Sign-in history</Title>
            <Text type="secondary">
              Every sign-in and sign-out, with the address and browser{data ? `, kept ${data.retentionDays} days` : ""}. Who is online now is on the main dashboard.
            </Text>
          </Space>
        }
        extra={
          <Space wrap>
            <Button icon={<DownloadOutlined />} loading={exporting} onClick={exportCsv} disabled={!data?.total}>Export</Button>
            {isDeveloper && <Button icon={<ClearOutlined />} onClick={purge}>Remove older entries</Button>}
            <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()} aria-label="Refresh" />
          </Space>
        }
      >
        {/* The filters: what the figures, the table and the export all follow. */}
        <Space wrap size={8} style={{ marginBottom: 16 }}>
          <Input.Search allowClear placeholder="Name, username, address or browser" value={draft} onChange={(e) => setDraft(e.target.value)} onSearch={(v) => setFilters((f) => ({ ...f, q: v }))} style={{ width: 300 }} />
          <Select
            allowClear
            showSearch
            placeholder="Any account"
            value={filters.username || undefined}
            onChange={(v) => setFilters((f) => ({ ...f, username: v || "" }))}
            style={{ width: 230 }}
            optionFilterProp="search"
            options={accounts.map((a) => ({ value: a.username, search: `${a.name || ""} ${a.username}`, label: a.name ? `${a.name} (@${a.username})` : a.username }))}
          />
          <Segmented
            value={filters.event}
            onChange={(v) => setFilters((f) => ({ ...f, event: v }))}
            options={[
              { label: "All", value: "all" },
              { label: "Sign-ins", value: "sign-in" },
              { label: "Sign-outs", value: "sign-out" },
            ]}
          />
          <DatePicker.RangePicker
            value={filters.range}
            onChange={(r) => setFilters((f) => ({ ...f, range: r }))}
            allowEmpty={[true, true]}
            presets={[
              { label: "Today", value: [dayjs().startOf("day"), dayjs()] },
              { label: "Last 7 days", value: [dayjs().subtract(6, "day").startOf("day"), dayjs()] },
              { label: "This month", value: [dayjs().startOf("month"), dayjs()] },
              { label: "Last 90 days", value: [dayjs().subtract(89, "day").startOf("day"), dayjs()] },
            ]}
          />
          <Button
            onClick={() => {
              setDraft("");
              setFilters(BLANK);
            }}
          >
            Reset
          </Button>
        </Space>

        {/* The same filters, summed up. */}
        <Row gutter={[12, 12]} style={{ marginBottom: 16 }}>
          <Col xs={24} lg={10}>
            <Row gutter={[12, 12]}>
              {[
                ["Sign-ins", summary?.signIns],
                ["Sign-outs", summary?.signOuts],
                ["People", summary?.accounts],
                ["Addresses", summary?.addresses],
              ].map(([label, value]) => (
                <Col xs={12} key={label}>
                  <Card size="small">
                    <Statistic title={label} value={value ?? 0} loading={summing} />
                  </Card>
                </Col>
              ))}
              <Col xs={24}>
                <Text type="secondary" style={{ fontSize: 12 }}>Period covered: {period}</Text>
              </Col>
            </Row>
          </Col>
          <Col xs={24} md={12} lg={7}>
            <Card size="small" title="Sign-ins per day" style={{ height: "100%" }} extra={<Text type="secondary" style={{ fontSize: 12 }}>latest 30 days</Text>}>
              {summing ? <Skeleton active paragraph={{ rows: 2 }} /> : <DayBars days={summary?.byDay} />}
            </Card>
          </Col>
          <Col xs={24} md={12} lg={7}>
            <Card size="small" title="Most active" style={{ height: "100%" }}>
              {summing ? (
                <Skeleton active paragraph={{ rows: 3 }} />
              ) : summary?.byAccount?.length ? (
                <Space direction="vertical" size={4} style={{ width: "100%" }}>
                  {summary.byAccount.slice(0, 5).map((p) => (
                    <div key={p.username || "none"} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <Typography.Link ellipsis onClick={() => setFilters((f) => ({ ...f, username: p.username }))}>{p.name || p.username || "—"}</Typography.Link>
                      <Tooltip title={`Last seen ${dayjs(p.last).format("D MMM, h:mm A")}`}>
                        <Text type="secondary" style={{ whiteSpace: "nowrap" }}>{p.signIns} sign-in{p.signIns === 1 ? "" : "s"}</Text>
                      </Tooltip>
                    </div>
                  ))}
                </Space>
              ) : (
                <Text type="secondary">Nobody in this period.</Text>
              )}
            </Card>
          </Col>
        </Row>

        {error && <Alert type="error" showIcon style={{ marginBottom: 12 }} message={error?.response?.data?.message || "Could not load the sign-in history."} />}

        {isDeveloper && selected.length > 0 && (
          <Alert
            type="warning"
            showIcon
            style={{ marginBottom: 12 }}
            message={`${selected.length} entr${selected.length === 1 ? "y" : "ies"} chosen`}
            action={
              <Space>
                <Button size="small" onClick={() => setSelected([])}>Clear</Button>
                <Popconfirm title={`Remove ${selected.length} entr${selected.length === 1 ? "y" : "ies"} for good?`} okText="Remove" okButtonProps={{ danger: true }} onConfirm={removeSelected}>
                  <Button size="small" danger icon={<DeleteOutlined />}>Remove</Button>
                </Popconfirm>
              </Space>
            }
          />
        )}

        <Table
          size="small"
          rowKey="id"
          loading={isLoading || isFetching}
          columns={columns}
          dataSource={data?.items || []}
          tableLayout="fixed"
          sticky
          scroll={{ x: 900 }}
          rowSelection={isDeveloper ? { selectedRowKeys: selected, onChange: setSelected, preserveSelectedRowKeys: true } : undefined}
          pagination={{
            current: page,
            pageSize,
            total: data?.total || 0,
            showSizeChanger: true,
            pageSizeOptions: [10, 25, 50, 100, 200],
            showTotal: (t, r) => `${r[0]}–${r[1]} of ${t.toLocaleString()}`,
            onChange: (p, s) => {
              setPage(p);
              setPageSize(s);
            },
          }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={Object.values(params).some(Boolean) ? "Nothing matches these filters" : "No sign-ins recorded yet"} /> }}
        />
      </Card>
    </Space>
  );
}
