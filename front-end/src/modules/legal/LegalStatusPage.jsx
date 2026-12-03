import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Card, Col, Empty, Row, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { ReloadOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import ContentLoading from "../../shared/components/ContentLoading";
import ErrorCard from "../../shared/components/ErrorCard";
import { summary } from "./legalService";
import LegalHeader from "./LegalHeader";
import StatusModal from "./StatusModal";
import { peso, statusColor } from "./legalFormat";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Cases and status (3 Dec 2026): the workbook's TOTAL CASES AND STATUS and
// Summary sheets — each status by province — with the cases and open cases
// per province, the fines collected, and the cases docketed each month.
// Worked out from the docket itself; a count opens the province's cases.
// ---------------------------------------------------------------------------

const fmt = (n) => Number(n || 0).toLocaleString("en-US");

export default function LegalStatusPage() {
  const { year: y } = useParams();
  const year = Number(y);
  const navigate = useNavigate();
  // The status whose summary is open.
  const [showing, setShowing] = useState(null);
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["legal", "summary", year], queryFn: () => summary(year) });

  const provinceColumns = useMemo(
    () =>
      (data?.provinces || []).map((p) => ({
        key: p.key,
        dataIndex: p.key,
        title: p.label,
        align: "right",
        width: 100,
        render: (v) => (v ? <a onClick={() => navigate(`/e-universe/legal/${year}/cases/${p.key}`)}>{fmt(v)}</a> : <Text type="secondary">0</Text>),
      })),
    [data, navigate, year]
  );

  if (isLoading) return <ContentLoading />;
  if (error) return <ErrorCard title="The counts could not be worked out." description={error?.response?.data?.message} />;

  const statusRows = data.statuses.filter((r) => r.total > 0 || !r.other);
  const columns = [
    // A status opens its summary and its cases (StatusModal).
    { key: "status", dataIndex: "status", title: "Status", fixed: "left", width: 300, render: (v, r) => <Tooltip title="See the summary and the cases"><a onClick={() => r.total && setShowing(v)}>{r.status.startsWith("(") ? <Text type="secondary">{v}</Text> : <Tag color={statusColor(v)} style={{ cursor: "pointer" }}>{v}</Tag>}</a></Tooltip> },
    ...provinceColumns,
    { key: "total", dataIndex: "total", title: "Total", align: "right", width: 100, render: (v) => <b>{fmt(v)}</b> },
  ];
  const months = data.monthly.filter((m) => m.month !== "undated");

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`Cases and status — ${year}`}
        description="Each status by province, as the workbook's TOTAL CASES AND STATUS and Summary sheets count them — worked out from the docket."
        actions={
          <Tooltip title="Count again">
            <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
          </Tooltip>
        }
      />
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        <Col xs={12} md={6}>
          <Card size="small"><Statistic title="Cases docketed" value={data.cases.total} /></Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small"><Statistic title="Open (not closed)" value={data.open.total} /></Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small"><Statistic title="Fines collected" value={peso(data.fines.total)} /></Card>
        </Col>
        <Col xs={12} md={6}>
          <Card size="small"><Statistic title="Payments" value={data.fines.payments.total} /></Card>
        </Col>
      </Row>

      <Card size="small" title="Total cases and status" className="lg-card" extra={<Text type="secondary" style={{ fontSize: 12 }}>Click a status for its summary and cases</Text>}>
        <Table
          size="small"
          bordered
          rowKey="status"
          pagination={false}
          className="custom-table ucds-table"
          columns={columns}
          dataSource={statusRows}
          scroll={{ x: 300 + provinceColumns.length * 100 + 100 }}
          summary={() => (
            <Table.Summary fixed>
              <Table.Summary.Row className="lg-summary-row">
                <Table.Summary.Cell index={0}><b>Total cases</b></Table.Summary.Cell>
                {data.provinces.map((p, i) => (
                  <Table.Summary.Cell key={p.key} index={i + 1} align="right"><b>{fmt(data.cases[p.key])}</b></Table.Summary.Cell>
                ))}
                <Table.Summary.Cell index={data.provinces.length + 1} align="right"><b>{fmt(data.cases.total)}</b></Table.Summary.Cell>
              </Table.Summary.Row>
              <Table.Summary.Row>
                <Table.Summary.Cell index={0}>Collected fines per province</Table.Summary.Cell>
                {data.provinces.map((p, i) => (
                  <Table.Summary.Cell key={p.key} index={i + 1} align="right">{data.fines[p.key] ? peso(data.fines[p.key]) : "—"}</Table.Summary.Cell>
                ))}
                <Table.Summary.Cell index={data.provinces.length + 1} align="right"><b>{peso(data.fines.total)}</b></Table.Summary.Cell>
              </Table.Summary.Row>
            </Table.Summary>
          )}
        />
      </Card>

      <Card size="small" title="Cases docketed per month" className="lg-card" style={{ marginTop: 12 }}>
        {months.length ? (
          <Table
            size="small"
            bordered
            rowKey="month"
            pagination={false}
            className="custom-table ucds-table"
            columns={[
              { key: "month", dataIndex: "month", title: "Month", width: 160, fixed: "left", render: (m) => new Date(`${m}-01T00:00:00`).toLocaleString("en-US", { month: "long", year: "numeric" }) },
              ...provinceColumns.map((c) => ({ ...c, render: (v) => (v ? fmt(v) : <Text type="secondary">0</Text>) })),
              { key: "total", dataIndex: "total", title: "Total", align: "right", width: 100, render: (v) => <b>{fmt(v)}</b> },
            ]}
            dataSource={months}
            scroll={{ x: 160 + provinceColumns.length * 100 + 100 }}
          />
        ) : (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No case docketed yet." />
        )}
      </Card>
      {showing && <StatusModal year={year} status={showing} onClose={() => setShowing(null)} />}
    </div>
  );
}
