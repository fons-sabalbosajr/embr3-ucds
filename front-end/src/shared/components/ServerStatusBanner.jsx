import { Alert, Button, Typography } from "antd";
import { CloudServerOutlined, ReloadOutlined } from "@ant-design/icons";
import { checkServer, useServerStatus } from "../serverStatus";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// "E-Universe cannot reach its server", on every screen while it is so
// (shared/serverStatus). Pinned to the bottom of the window, so it covers
// neither the header nor what the person was reading, and it goes by itself
// when the server answers again.
//
// The Document Portal says it in its own page (modules/portal/
// PortalUnavailable), so the strip is not shown there.
// ---------------------------------------------------------------------------

const PORTAL_PATH = /\/document-portal(\/|$)/;

export default function ServerStatusBanner() {
  const { down, checking } = useServerStatus();
  if (!down || (typeof window !== "undefined" && PORTAL_PATH.test(window.location.pathname))) return null;
  return (
    <div className="server-status-banner" role="status" aria-live="polite">
      <Alert
        type="error"
        showIcon
        icon={<CloudServerOutlined />}
        message={<Text strong>E-Universe cannot reach its server right now.</Text>}
        description={
          <span>
            This is usually a power or internet interruption at the office. Anything you save now will not go through, so please wait before
            sending a form. This page checks again by itself and carries on as soon as the server is back.
          </span>
        }
        action={
          <Button size="small" icon={<ReloadOutlined />} loading={checking} onClick={() => checkServer()}>
            Try again
          </Button>
        }
      />
    </div>
  );
}
