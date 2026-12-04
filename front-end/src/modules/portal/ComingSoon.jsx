/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { Button, Space, Typography, theme as antdTheme } from "antd";
import { ArrowLeftOutlined, ClockCircleOutlined, EyeOutlined, FileSearchOutlined, LoginOutlined, SendOutlined } from "@ant-design/icons";
import { Link } from "react-router-dom";
import { ROUTES } from "../../config/routes";
import { useNow } from "./time";

const { Title, Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// What a visitor sees at /e-universe/document-portal while the Developer holds
// the public link (Admin › System Settings › Maintenance › Document Portal
// launch; server/modules/portal/services/portalSettings launchState).
//
// Nothing of the portal itself is reached from here: the server refuses its
// search, requests and documents while the link is held. The page asks the
// server again every minute (DocumentPortal), so on the opening day it turns
// into the portal by itself.
// ---------------------------------------------------------------------------

/** "2027-01-01" → "January 2027" (Philippine time). */
const monthOf = (day) => new Date(`${day}T00:00:00+08:00`).toLocaleDateString("en-PH", { month: "long", year: "numeric", timeZone: "Asia/Manila" });
/** "2027-01-01" → "Friday, 1 January 2027". */
const dateOf = (day) =>
  new Date(`${day}T00:00:00+08:00`).toLocaleDateString("en-PH", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Manila" });

const FEATURES = [
  { icon: <FileSearchOutlined />, title: "Find a scanned document", body: "Search the permits and records kept by the Records Unit, Legal Services and the Laboratory." },
  { icon: <SendOutlined />, title: "Ask the unit that keeps it", body: "Say who you are and why you need it. No E-Universe account needed." },
  { icon: <EyeOutlined />, title: "Read it here once approved", body: "The approved pages open on this page, for the time the unit allows." },
];

export default function ComingSoon({ launch }) {
  const { token } = antdTheme.useToken();
  const now = useNow(60000);
  const opensAt = launch?.opensAt ? new Date(launch.opensAt) : null;
  const daysLeft = opensAt ? Math.max(0, Math.ceil((opensAt - now) / 86400000)) : null;

  return (
    <main className="portal-soon">
      <section className="portal-soon-card" style={{ background: token.colorBgContainer, border: `1px solid ${token.colorBorderSecondary}` }}>
        <span className="portal-soon-badge" style={{ background: token.colorPrimaryBg, color: token.colorPrimary }}>
          <ClockCircleOutlined /> Coming soon
        </span>
        <Title level={1} className="portal-soon-title">
          The Document Portal opens {launch?.opensOn ? <>in <span style={{ color: token.colorPrimary }}>{monthOf(launch.opensOn)}</span></> : "soon"}
        </Title>
        <Paragraph type="secondary" className="portal-soon-lead">
          A public page of the Environmental Management Bureau Region III for asking for a copy of a scanned document. It is being prepared and is not open yet.
        </Paragraph>

        {daysLeft != null && (
          <div className="portal-soon-count" style={{ background: token.colorFillQuaternary }}>
            <span className="portal-soon-days" style={{ color: token.colorPrimary }}>{daysLeft}</span>
            <span>
              <Text strong>{daysLeft === 1 ? "day to go" : "days to go"}</Text>
              <br />
              <Text type="secondary" style={{ fontSize: 13 }}>Opening {dateOf(launch.opensOn)}</Text>
            </span>
          </div>
        )}

        <ul className="portal-soon-features">
          {FEATURES.map((f) => (
            <li key={f.title} style={{ borderColor: token.colorBorderSecondary }}>
              <span className="portal-soon-icon" style={{ background: token.colorPrimaryBg, color: token.colorPrimary }}>{f.icon}</span>
              <span>
                <Text strong>{f.title}</Text>
                <br />
                <Text type="secondary" style={{ fontSize: 13 }}>{f.body}</Text>
              </span>
            </li>
          ))}
        </ul>

        <Space wrap size={10} className="portal-soon-actions">
          <Link to={ROUTES.landing}>
            <Button type="primary" size="large" icon={<ArrowLeftOutlined />}>Back to E-Universe</Button>
          </Link>
          <Link to={ROUTES.login}>
            <Button size="large" icon={<LoginOutlined />}>EMB Region III staff sign in</Button>
          </Link>
        </Space>
      </section>
      <Text type="secondary" className="portal-soon-foot">
        Environmental Management Bureau Region III · E-Universe Document Portal. This page opens by itself on the opening day.
      </Text>
    </main>
  );
}
