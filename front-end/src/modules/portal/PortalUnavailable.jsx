/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { Button, Space, Typography, theme as antdTheme } from "antd";
import { ArrowLeftOutlined, CloudServerOutlined, ReloadOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { ROUTES } from "../../config/routes";
import { useServerStatus } from "../../shared/serverStatus";

const { Title, Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// What a visitor sees at /e-universe/document-portal when the portal's
// server cannot be reached (shared/serverStatus): the office server is off
// or offline, so nothing on the portal could be searched, asked or opened.
//
// Before this page, the portal was shown anyway (it could not ask whether
// its public link was held), spun for about 25 seconds, and then said only
// that it "could not be loaded". Now the visitor is told in a few seconds,
// in plain words, and the page checks again by itself every 20 seconds:
// when the server answers, the real portal (or Coming soon) appears.
// ---------------------------------------------------------------------------

const timeOf = (d) => (d ? new Date(d).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Manila" }) : null);

export default function PortalUnavailable({ onRetry, retrying }) {
  const { token } = antdTheme.useToken();
  const { checkedAt } = useServerStatus();

  return (
    <main className="portal-soon">
      <section className="portal-soon-card" style={{ background: token.colorBgContainer, border: `1px solid ${token.colorBorderSecondary}` }}>
        <span className="portal-soon-badge" style={{ background: token.colorErrorBg, color: token.colorError }}>
          <CloudServerOutlined /> Temporarily unavailable
        </span>
        <Title level={1} className="portal-soon-title">
          The Document Portal cannot be reached right now
        </Title>
        <Paragraph type="secondary" className="portal-soon-lead">
          The office server that runs it is not answering, usually because of a power or internet interruption at the office. Please try again in
          a few minutes.
        </Paragraph>
        <Paragraph type="secondary" style={{ fontSize: 13 }}>
          This page checks again by itself and opens the portal as soon as it is back.
          {checkedAt ? <> Last checked at {timeOf(checkedAt)}.</> : null}
        </Paragraph>
        <Space wrap size={10} className="portal-soon-actions">
          <Button type="primary" size="large" icon={<ReloadOutlined />} loading={retrying} onClick={onRetry}>
            Try again
          </Button>
          <Link to={ROUTES.landing}>
            <Button size="large" icon={<ArrowLeftOutlined />}>Back to E-Universe</Button>
          </Link>
        </Space>
      </section>
      <Text type="secondary" className="portal-soon-foot">
        Environmental Management Bureau Region III · E-Universe Document Portal.
      </Text>
    </main>
  );
}
