/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { Alert, Button, Empty, Space, Spin, Table, Tag, Typography } from "antd";
import { CloudUploadOutlined, FileSearchOutlined, PaperClipOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import dayjs from "dayjs";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A docket case's documents in ERMS Legal (3 Dec 2026): the Notice of
// Violation, orders, letters and attachments the Legal Services Unit filed
// under the case's docket number — the same number, from the same counter.
// Each opens on its ERMS page (which shows this case back); "File in ERMS"
// opens the unit's document library on the docket. Listed only to an account
// that may see ERMS Legal; anyone else is told how many there are.
// ---------------------------------------------------------------------------

const docHref = (serial) => `/e-universe/erms/legal/documents/${encodeURIComponent(serial)}`;
const libraryHref = (docketNo) => `/e-universe/erms/legal/documents?docketNo=${encodeURIComponent(docketNo)}`;

export default function LegalErmsDocuments({ query }) {
  const { data, isLoading, error } = query;
  if (isLoading) return <Spin />;
  if (error) return <Alert type="error" showIcon message="ERMS Legal could not be read." description={error?.response?.data?.message} />;
  if (!data?.docketNo) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="The case has no docket number yet, so nothing in ERMS is filed under it." />;
  if (!data.allowed)
    return (
      <Alert
        type="info"
        showIcon
        message={`${data.count} document${data.count === 1 ? "" : "s"} in ERMS Legal under ${data.docketNo}`}
        description="Only an account with ERMS Legal access sees them."
      />
    );
  return (
    <Space direction="vertical" size={10} style={{ width: "100%" }}>
      {data.down && <Alert type="warning" showIcon message="ERMS Legal is down for maintenance; its documents may not open until it is back." />}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <Text type="secondary">
          Filed in ERMS Legal under <Text code>{data.docketNo}</Text>: {data.count} document{data.count === 1 ? "" : "s"}
        </Text>
        <Space>
          <Link to={libraryHref(data.docketNo)}>
            <Button size="small" icon={<FileSearchOutlined />}>See in ERMS</Button>
          </Link>
          <Link to="/e-universe/erms/legal/documents?upload=1">
            <Button size="small" icon={<CloudUploadOutlined />}>File in ERMS</Button>
          </Link>
        </Space>
      </div>
      {data.documents.length ? (
        <Table
          size="small"
          rowKey="id"
          pagination={data.documents.length > 10 ? { pageSize: 10, size: "small" } : false}
          dataSource={data.documents}
          columns={[
            { title: "Serial", dataIndex: "serialNo", width: 170, render: (s, r) => <Space size={4}>{r.parentSerialNo && <PaperClipOutlined title="An attachment" />}<Link to={docHref(s)}>{s}</Link></Space> },
            { title: "Document", dataIndex: "type", render: (t, r) => <Space direction="vertical" size={0}><Tag bordered={false} color="purple">{t}</Tag>{r.title && r.title !== r.serialNo && <Text type="secondary" style={{ fontSize: 12 }}>{r.title}</Text>}</Space> },
            { title: "Filed", dataIndex: "createdAt", width: 130, render: (v, r) => <Space direction="vertical" size={0}><span>{v ? dayjs(v).format("MMM D, YYYY") : "—"}</span>{r.createdBy && <Text type="secondary" style={{ fontSize: 12 }}>{r.createdBy}</Text>}</Space> },
            { title: "Scan", dataIndex: "fileName", width: 90, render: (f) => (f ? <Tag color="green" bordered={false}>filed</Tag> : <Tag bordered={false}>none</Tag>) },
          ]}
        />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing filed in ERMS under this docket yet." />
      )}
    </Space>
  );
}
