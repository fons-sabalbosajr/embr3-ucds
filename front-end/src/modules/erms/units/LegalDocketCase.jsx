/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { Alert, Button, Card, Descriptions, Empty, Skeleton, Space, Tag, Typography } from "antd";
import { AuditOutlined, ExportOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { describeApiError, fetchLegalDocketCase } from "../api/ermsService";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A Legal document's case in the Legal Docket (3 Dec 2026): ERMS Legal and
// the Legal Docket share the docket number (one counter), so the document's
// page shows the case it was filed under — the firm, status, technical
// conference, PAB case, order and fine — and opens it in the Legal Docket for
// an account with Legal Docket access. The case window there lists this
// document back (its "ERMS documents" tab).
// ---------------------------------------------------------------------------

const PROVINCE = { aurora: "Aurora", bataan: "Bataan", bulacan: "Bulacan", nuevaEcija: "Nueva Ecija", pampanga: "Pampanga", tarlac: "Tarlac", zambales: "Zambales" };
// A date as the docket keeps it (YYYY-MM-DD), else the text as written.
const day = (v) => {
  if (!v) return null;
  const m = /^\d{4}-\d{2}-\d{2}/.exec(String(v));
  return m ? new Date(`${m[0]}T00:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : String(v);
};
const caseHref = (c) => `/e-universe/legal/${c.year}/cases/${c.province}?open=${c.id}`;

export default function LegalDocketCase({ docketNo }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ["erms", "legal-docket-case", docketNo],
    queryFn: () => fetchLegalDocketCase(docketNo),
    enabled: Boolean(docketNo),
    staleTime: 30 * 1000,
  });
  if (!docketNo) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This document has no docket number, so no Legal Docket case to show." />;
  if (isLoading) return <Skeleton active paragraph={{ rows: 5 }} />;
  if (error) return <Alert type="error" showIcon message="The Legal Docket could not be read." description={describeApiError(error)} />;
  if (!data.cases.length)
    return (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<>No case in the Legal Docket has docket <Text code>{docketNo}</Text> yet.</>}>
        {data.canOpen && (
          <Link to="/e-universe/legal">
            <Button icon={<AuditOutlined />}>Open the Legal Docket</Button>
          </Link>
        )}
      </Empty>
    );

  return (
    <Space direction="vertical" size={12} style={{ width: "100%" }}>
      {data.cases.map((c) => (
        <Card
          key={c.id}
          size="small"
          title={
            <Space wrap size={6}>
              <AuditOutlined />
              <Text strong>{c.docketNo}</Text>
              <Tag bordered={false}>{PROVINCE[c.province] || c.province}</Tag>
              <Tag bordered={false} color="blue">{c.year}</Tag>
              {c.status && <Tag color="purple">{c.status}</Tag>}
            </Space>
          }
          extra={
            data.canOpen ? (
              <Link to={caseHref(c)}>
                <Button type="primary" size="small" icon={<ExportOutlined />}>Open in Legal Docket</Button>
              </Link>
            ) : (
              <Text type="secondary" style={{ fontSize: 12 }}>No Legal Docket access</Text>
            )
          }
        >
          <Descriptions size="small" column={{ xs: 1, md: 2 }} colon={false}>
            <Descriptions.Item label="Company" span={2}>{c.company || "—"}</Descriptions.Item>
            <Descriptions.Item label="Address" span={2}>{[c.address, c.municipality].filter(Boolean).join(", ") || "—"}</Descriptions.Item>
            {c.natureOfBusiness && <Descriptions.Item label="Nature of business" span={2}>{c.natureOfBusiness}</Descriptions.Item>}
            <Descriptions.Item label="Docketed">{day(c.dateDocketed) || "—"}</Descriptions.Item>
            <Descriptions.Item label="PAB case no.">{c.pabCaseNo || "—"}</Descriptions.Item>
            <Descriptions.Item label="Technical conference">
              {c.tcScheduled ? `${day(c.tcScheduled)}${c.tcTime ? `, ${c.tcTime}` : ""}` : "—"}
              {c.tcActual && <Tag bordered={false} color="green" style={{ marginInlineStart: 6 }}>held {day(c.tcActual)}</Tag>}
            </Descriptions.Item>
            <Descriptions.Item label="Presiding">{c.tcPresiding || "—"}</Descriptions.Item>
            <Descriptions.Item label="Order issued">{day(c.orderIssued) || "—"}</Descriptions.Item>
            <Descriptions.Item label="Fine paid">{c.payAmount ? `${c.payAmount}${c.payDate ? ` (${day(c.payDate) || c.payDate})` : ""}` : "—"}</Descriptions.Item>
          </Descriptions>
        </Card>
      ))}
    </Space>
  );
}
