import { useMemo, useState } from "react";
import { Card, Col, Input, Modal, Row, Space, Statistic, Table, Tag, Typography } from "antd";
import { SearchOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { useTheme } from "../../theme/ThemeProvider";
import { listCases } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import LegalCaseWindow from "./LegalCaseWindow";
import { DocketLink, showDay, statusColor } from "./legalFormat";
import { MagnitudeBars, MonthColumns } from "./legalCharts";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A status of the docket, in summary (3 Dec 2026; Cases and status): how many
// cases hold it, their share of the docket, how they spread over the
// provinces and the months they were docketed, how long they have waited —
// and the cases themselves, searchable, each opening in the case window.
// ---------------------------------------------------------------------------

const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const fold = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const NO_STATUS = "(no status yet)";

export default function StatusModal({ year, status, onClose }) {
  const { meta } = useLegalMeta();
  const { isDark } = useTheme();
  const [q, setQ] = useState("");
  const [openId, setOpenId] = useState(null);
  const { data: all = [], isLoading } = useQuery({ queryKey: ["legal", "cases", year, "all"], queryFn: () => listCases(year, "all"), enabled: Boolean(status) });
  const cases = useMemo(() => (status ? all.filter((c) => (status === NO_STATUS ? !String(c.status || "").trim() : fold(c.status) === fold(status))) : []), [all, status]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? cases.filter((c) => `${c.docketNo} ${c.company} ${c.address} ${c.municipality} ${c.pabCaseNo}`.toLowerCase().includes(s)) : cases;
  }, [cases, q]);
  if (!status || !meta) return null;

  const provinceLabel = (k) => meta.provinces.find((p) => p.key === k)?.label || k;
  const perProvince = meta.provinces.map((p) => ({ label: p.label, count: cases.filter((c) => c.province === p.key).length })).filter((r) => r.count);
  const months = [...cases.reduce((m, c) => {
    const k = /^(\d{4}-\d{2})/.exec(String(c.dateDocketed || ""))?.[1];
    if (k) m.set(k, (m.get(k) || 0) + 1);
    return m;
  }, new Map())].sort((a, b) => a[0].localeCompare(b[0])).map(([month, count]) => ({ month, count }));
  const days = cases.map((c) => c.daysProcessed).filter((n) => Number.isFinite(n));
  const avg = days.length ? Math.round(days.reduce((a, n) => a + n, 0) / days.length) : 0;
  const share = all.length ? Math.round((cases.length / all.length) * 1000) / 10 : 0;

  const columns = [
    { key: "docketNo", title: "Docket number", width: 170, fixed: "left", sorter: (a, b) => String(a.docketNo).localeCompare(String(b.docketNo), undefined, { numeric: true }), render: (_, c) => <DocketLink row={c} /> },
    { key: "province", dataIndex: "province", title: "Province", width: 110, render: provinceLabel, filters: meta.provinces.map((p) => ({ text: p.label, value: p.key })), onFilter: (v, c) => c.province === v },
    { key: "company", dataIndex: "company", title: "Company", ellipsis: true, sorter: (a, b) => String(a.company).localeCompare(String(b.company)) },
    { key: "municipality", dataIndex: "municipality", title: "Municipality", width: 140, ellipsis: true },
    { key: "dateDocketed", dataIndex: "dateDocketed", title: "Docketed", width: 110, sorter: (a, b) => String(a.dateDocketed).localeCompare(String(b.dateDocketed)), render: showDay },
    { key: "daysProcessed", dataIndex: "daysProcessed", title: "Days", width: 80, align: "right", sorter: (a, b) => (a.daysProcessed ?? -1) - (b.daysProcessed ?? -1), defaultSortOrder: "descend" },
    { key: "pabCaseNo", dataIndex: "pabCaseNo", title: "PAB case no.", width: 140, render: (v) => <span className="lg-mono">{v}</span> },
    { key: "tcScheduled", dataIndex: "tcScheduled", title: "TC", width: 110, render: showDay },
  ];

  return (
    <Modal
      open
      onCancel={onClose}
      footer={null}
      width="min(1180px, 96vw)"
      style={{ top: 24 }}
      className="lg-modal"
      destroyOnHidden
      title={
        <Space wrap>
          <span>Status:</span>
          {status === NO_STATUS ? <Tag>{status}</Tag> : <Tag color={statusColor(status)}>{status}</Tag>}
          <Text type="secondary" style={{ fontWeight: 400, fontSize: 12 }}>{year} docket</Text>
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Row gutter={[12, 12]}>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Cases" value={cases.length} loading={isLoading} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Share of the docket" value={share} suffix="%" loading={isLoading} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Average days processed" value={avg} loading={isLoading} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Longest waiting" value={days.length ? Math.max(...days) : 0} suffix="days" loading={isLoading} /></Card></Col>
        </Row>
        <Row gutter={[12, 12]}>
          <Col xs={24} lg={10}>
            <Card size="small" className="lg-card" title="By province">
              <MagnitudeBars rows={perProvince} colorBy="category" dark={isDark} height={220} name="Cases" />
            </Card>
          </Col>
          <Col xs={24} lg={14}>
            <Card size="small" className="lg-card" title="Docketed per month">
              <MonthColumns months={months} dark={isDark} height={220} name="Cases" />
            </Card>
          </Col>
        </Row>
        <Card size="small" className="lg-card" title="The cases" extra={<Input allowClear size="small" prefix={<SearchOutlined />} placeholder="Docket, company, address" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />}>
          <Table
            size="small"
            bordered
            rowKey="id"
            loading={isLoading}
            className="custom-table ucds-table lg-table"
            columns={columns}
            dataSource={shown}
            tableLayout="fixed"
            pagination={{ pageSize: 10, size: "small", showSizeChanger: true, pageSizeOptions: [10, 25, 50, 100], showTotal: (t) => `${fmt(t)} cases` }}
            onRow={(c) => ({ onDoubleClick: () => setOpenId(c.id) })}
          />
          <Text type="secondary" style={{ fontSize: 12 }}>Double-click a case to open it.</Text>
        </Card>
      </Space>
      <LegalCaseWindow year={year} caseId={openId} initial={cases.find((c) => c.id === openId)} onClose={() => setOpenId(null)} onDeleted={() => setOpenId(null)} />
    </Modal>
  );
}
