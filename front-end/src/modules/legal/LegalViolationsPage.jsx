import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Alert, Button, Card, Col, List, Progress, Row, Space, Statistic, Table, Tabs, Tag, Tooltip, Typography } from "antd";
import { BulbOutlined, ReloadOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import ContentLoading from "../../shared/components/ContentLoading";
import ErrorCard from "../../shared/components/ErrorCard";
import { useTheme } from "../../theme/ThemeProvider";
import { summary } from "./legalService";
import LegalHeader from "./LegalHeader";
import { DonutChart, MagnitudeBars, ProvinceStack } from "./legalCharts";
import { LEGAL_ACCENT } from "./legalFormat";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Violations (3 Dec 2026): the workbook's VIOLATIONS sheet, in tabs.
//
//   Overview      the cases under each law, by province, each law's share,
//                 and what stands out (the most common violations, the
//                 province carrying the most, each law's leading one)
//   one tab a law PD 1586, RA 9275, RA 8749, RA 6969 (hazardous waste and
//                 toxic chemicals), RA 9003: its violations ranked, the same
//                 by province, and the table, as the workbook counts it
//
// Worked out from the docket, read again whenever it changes. A violation
// written outside the settings' list is counted too, marked.
// ---------------------------------------------------------------------------

const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const pct = (n, whole) => (whole ? Math.round((n / whole) * 1000) / 10 : 0);

export default function LegalViolationsPage() {
  const { year: y } = useParams();
  const year = Number(y);
  const { isDark } = useTheme();
  const [tab, setTab] = useState("overview");
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["legal", "summary", year], queryFn: () => summary(year) });

  const insights = useMemo(() => {
    if (!data) return [];
    const provinces = data.provinces;
    const all = data.violations.flatMap((v) => v.rows.map((r) => ({ ...r, law: v.law })));
    const top = [...all].sort((a, b) => b.total - a.total).slice(0, 5).filter((r) => r.total);
    const casesTotal = data.cases.total || 0;
    const byProvince = provinces.map((p) => ({ ...p, n: data.violations.reduce((a, v) => a + (v.cases[p.key] || 0), 0) })).sort((a, b) => b.n - a.n);
    const lead = data.violations.filter((v) => v.cases.total).sort((a, b) => b.cases.total - a.cases.total)[0];
    const out = [];
    if (lead) out.push(`${lead.law} is the law most violated: ${fmt(lead.cases.total)} cases, ${pct(lead.cases.total, casesTotal)}% of the docket.`);
    if (top[0]) out.push(`The most common violation is “${top[0].violation}” (${top[0].law}): ${fmt(top[0].total)} cases.`);
    if (byProvince[0]?.n) out.push(`${byProvince[0].label} carries the most violations (${fmt(byProvince[0].n)}), then ${byProvince[1]?.label} (${fmt(byProvince[1]?.n)}).`);
    for (const v of data.violations) {
      const first = [...v.rows].sort((a, b) => b.total - a.total)[0];
      if (first?.total) out.push(`Under ${v.law}, “${first.violation}” leads with ${fmt(first.total)} of ${fmt(v.cases.total)} cases.`);
    }
    const other = all.filter((r) => r.other && r.total);
    if (other.length) out.push(`${other.length} violation(s) are written outside the settings' lists — add them in Legal Docket › Settings, or correct the cases.`);
    return out;
  }, [data]);

  if (isLoading) return <ContentLoading />;
  if (error) return <ErrorCard title="The violations could not be counted." description={error?.response?.data?.message} />;

  const provinces = data.provinces;
  const provinceCols = provinces.map((p) => ({ key: p.key, dataIndex: p.key, title: p.label, align: "right", width: 95, render: (v) => (v ? fmt(v) : <Text type="secondary">0</Text>) }));
  const totalCol = { key: "total", dataIndex: "total", title: "Total", align: "right", width: 90, render: (v) => <b>{fmt(v)}</b> };
  const width = 280 + provinceCols.length * 95 + 90;
  const lawsWithCases = data.violations.reduce((a, v) => a + v.cases.total, 0);

  const overview = (
    <Space direction="vertical" size="middle" style={{ width: "100%" }}>
      <Row gutter={[12, 12]}>
        {data.violations.map((v) => (
          <Col key={v.field} xs={12} md={8} xl={4}>
            <Card size="small" hoverable onClick={() => setTab(v.field)} className="lg-kpi">
              <Statistic title={v.law} value={v.cases.total} />
              <Progress percent={pct(v.cases.total, data.cases.total)} size="small" strokeColor={LEGAL_ACCENT} format={(p) => `${p}%`} />
            </Card>
          </Col>
        ))}
      </Row>
      <Row gutter={[12, 12]}>
        <Col xs={24} xl={15}>
          <Card size="small" className="lg-card" title="Cases under each law, by province">
            <ProvinceStack rows={data.violations.map((v) => ({ label: v.law, ...v.cases }))} provinces={provinces} dark={isDark} height={320} />
          </Card>
        </Col>
        <Col xs={24} xl={9}>
          <Card size="small" className="lg-card" title="Each law's share">
            <DonutChart rows={data.violations.map((v) => ({ key: v.field, label: v.law, count: v.cases.total }))} total={lawsWithCases} dark={isDark} height={320} />
          </Card>
        </Col>
      </Row>
      <Row gutter={[12, 12]}>
        <Col xs={24} xl={10}>
          <Card size="small" className="lg-card" title={<Space><BulbOutlined />What stands out</Space>}>
            <List size="small" dataSource={insights} renderItem={(t) => <List.Item>{t}</List.Item>} locale={{ emptyText: "No violation in the docket yet." }} />
          </Card>
        </Col>
        <Col xs={24} xl={14}>
          <Card size="small" className="lg-card" title="Violation per law (the workbook's VIOLATION PER LAW)">
            <Table size="small" bordered rowKey="field" pagination={false} className="custom-table ucds-table" columns={[{ key: "law", dataIndex: "law", title: "Law", width: 220, fixed: "left", render: (v, r) => <a onClick={() => setTab(r.field)}>{v}</a> }, ...provinceCols, totalCol]} dataSource={data.violations.map((v) => ({ field: v.field, law: v.law, ...v.cases }))} scroll={{ x: width - 60 }} />
          </Card>
        </Col>
      </Row>
    </Space>
  );

  const lawTab = (v) => {
    const rows = v.rows.filter((r) => r.total > 0 || !r.other);
    const ranked = rows.filter((r) => r.total).map((r) => ({ label: r.violation, count: r.total }));
    const top = [...rows].sort((a, b) => b.total - a.total)[0];
    return (
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Row gutter={[12, 12]}>
          <Col xs={12} md={6}><Card size="small"><Statistic title={`Cases under ${v.law}`} value={v.cases.total} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Share of the docket" value={pct(v.cases.total, data.cases.total)} suffix="%" /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Kinds of violation found" value={rows.filter((r) => r.total).length} /></Card></Col>
          <Col xs={12} md={6}><Card size="small"><Statistic title="Most common" value={top?.total ? top.violation : "—"} valueStyle={{ fontSize: 16 }} /></Card></Col>
        </Row>
        {!v.cases.total ? (
          <Alert type="info" showIcon message={`No case in the ${year} docket is under ${v.law}.`} />
        ) : (
          <Row gutter={[12, 12]}>
            <Col xs={24} xl={10}>
              <Card size="small" className="lg-card" title="Its violations, most common first">
                <MagnitudeBars rows={ranked} color={LEGAL_ACCENT} dark={isDark} height={Math.max(220, ranked.length * 30)} name="Cases" />
              </Card>
            </Col>
            <Col xs={24} xl={14}>
              <Card size="small" className="lg-card" title="By province">
                <ProvinceStack rows={rows.filter((r) => r.total).map((r) => ({ label: r.violation, ...r }))} provinces={provinces} dark={isDark} height={Math.max(260, ranked.length * 32)} horizontal />
              </Card>
            </Col>
          </Row>
        )}
        <Card size="small" className="lg-card" title={`${v.law} — the table`} extra={<Text type="secondary">{fmt(v.cases.total)} cases</Text>}>
          <Table
            size="small"
            bordered
            rowKey="violation"
            pagination={false}
            className="custom-table ucds-table"
            columns={[
              { key: "violation", dataIndex: "violation", title: "Violation", width: 280, fixed: "left", render: (x, r) => (r.other ? <Tooltip title="Written outside the settings' list"><span>{x} <Tag bordered={false}>not in the list</Tag></span></Tooltip> : x) },
              ...provinceCols,
              totalCol,
              { key: "share", title: "Share", width: 120, render: (_, r) => <Progress percent={pct(r.total, v.cases.total)} size="small" strokeColor={LEGAL_ACCENT} /> },
            ]}
            dataSource={rows}
            scroll={{ x: width + 120 }}
            summary={() => (
              <Table.Summary.Row className="lg-summary-row">
                <Table.Summary.Cell index={0}><b>Cases with any</b></Table.Summary.Cell>
                {provinces.map((p, i) => <Table.Summary.Cell key={p.key} index={i + 1} align="right"><b>{fmt(v.cases[p.key])}</b></Table.Summary.Cell>)}
                <Table.Summary.Cell index={provinces.length + 1} align="right"><b>{fmt(v.cases.total)}</b></Table.Summary.Cell>
                <Table.Summary.Cell index={provinces.length + 2} />
              </Table.Summary.Row>
            )}
          />
        </Card>
      </Space>
    );
  };

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`Violations — ${year}`}
        description="Each violation by law and province, as the workbook's VIOLATIONS sheet counts it — worked out from the docket, read again whenever it changes."
        actions={
          <Tooltip title="Count again">
            <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
          </Tooltip>
        }
      />
      <Card size="small" className="lg-card">
        <Tabs
          activeKey={tab}
          onChange={setTab}
          items={[
            { key: "overview", label: "Overview", children: overview },
            ...data.violations.map((v) => ({ key: v.field, label: <span>{v.law} <Tag bordered={false} style={{ marginInlineStart: 4 }}>{fmt(v.cases.total)}</Tag></span>, children: lawTab(v) })),
          ]}
        />
      </Card>
    </div>
  );
}
