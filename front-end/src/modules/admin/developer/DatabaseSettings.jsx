/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Alert, Avatar, Button, Card, Col, DatePicker, Descriptions, Popconfirm, Progress, Row, Skeleton, Space, Statistic, Switch, Tag, Tooltip, Typography } from "antd";
import {
  ApiOutlined,
  ClearOutlined,
  CloudServerOutlined,
  CodeOutlined,
  DatabaseOutlined,
  ExportOutlined,
  FileSearchOutlined,
  FolderOpenOutlined,
  HddOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  TeamOutlined,
  ToolOutlined,
} from "@ant-design/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import embLogo from "../../../assets/emblogo.svg";
import { API_BASE_URL } from "../../../config/api";
import { APP_VERSION, RELEASE } from "../../../shared/appVersion";
import { fetchCurrentUser } from "../../../api/universeService";
import { clearServerCaches, getDevOverview, getPortalLaunch, savePortalLaunch } from "../../../api/developerService";
import { ROUTES } from "../../../config/routes";
import { message } from "../../../shared/feedback";
import usePurgeNonHuman from "../audit/usePurgeNonHuman";
import ErmsUnitsCard from "./ErmsUnitsCard";
import ProgressTrackerCard from "./ProgressTrackerCard";
import "./systemoverview.css";

const { Text, Title, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Admin Settings › System › Overview & maintenance (3 Dec 2026).
//
// Was "Developer • Database Settings", a placeholder. Now, in one place:
//
//   Overview      the application, its version and its developer; the server
//                 and database at a glance (GET /api/dev/overview, Developer)
//   Maintenance   every maintenance switch the system has: the ERMS units'
//                 availability, the records share, the audit trail's
//                 clean-up, the server's caches, this browser's copy of the
//                 app, the Document Portal's public link (held as "coming
//                 soon" until it opens), and the Progress Tracker's way in
//
// An administrator who is not the Developer sees the application, its version
// and the records share; the rest (and the API behind it) is the Developer's.
// The share's own details stay on Storage Configuration, behind its emailed code.
// ---------------------------------------------------------------------------

const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString("en-US"));
const mb = (n) => (n == null ? "—" : n >= 1024 ? `${(n / 1024).toFixed(2)} GB` : `${n} MB`);
const ROLE_LABEL = { developer: "Developer", admin: "Admin", planning: "Planning", records: "Records", viewer: "Viewer", guest: "Guest" };

function uptimeOf(seconds) {
  if (seconds == null) return "—";
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
}

const initials = (name) =>
  String(name || "?")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");

/** The records share: configured and on, or what is wrong (details behind Storage Configuration's code). */
function useNasStatus() {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    // Absolute URL: the SPA and the API are separate services when deployed.
    fetch(`${API_BASE_URL}/api/nas/status`, { credentials: "include" })
      .then(async (res) => setState({ loading: false, ok: res.ok, ...(await res.json().catch(() => ({}))) }))
      .catch((err) => setState({ loading: false, ok: false, message: err.message }));
  }, []);
  return state;
}

function MaintenanceCard({ icon, title, tone = "default", children, actions }) {
  return (
    <Card size="small" className={`so-maint so-maint--${tone}`}>
      <div className="so-maint__head">
        <span className="so-maint__icon">{icon}</span>
        <Text strong className="so-maint__title">{title}</Text>
      </div>
      <div className="so-maint__body">{children}</div>
      {actions && <div className="so-maint__actions">{actions}</div>}
    </Card>
  );
}

/**
 * The Document Portal's public link: held — visitors see "coming soon" and the
 * public routes refuse — until the opening day, when it lifts by itself; or
 * open. The Developer still sees the real portal while it is held.
 */
function PortalLaunchCard() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["dev", "portal-launch"], queryFn: getPortalLaunch });
  const save = useMutation({
    mutationFn: savePortalLaunch,
    onSuccess: (saved) => {
      queryClient.setQueryData(["dev", "portal-launch"], saved);
      queryClient.invalidateQueries({ queryKey: ["portal"] });
      message.success(saved.held ? "The public link is held: visitors see Coming soon." : "The Document Portal is open to the public.");
    },
    onError: (e) => message.error(e?.response?.data?.message || "The launch setting could not be saved."),
  });
  const held = data?.held === true;
  const opens = data?.launchDate ? dayjs(data.launchDate) : null;
  return (
    <MaintenanceCard
      icon={<FileSearchOutlined />}
      title="Document Portal launch"
      tone={isLoading || error ? "default" : held ? "warn" : "ok"}
      actions={
        <a href={ROUTES.documentPortal} target="_blank" rel="noopener noreferrer">
          <Button size="small" icon={<ExportOutlined />}>Open the portal</Button>
        </a>
      }
    >
      {isLoading ? (
        <Skeleton active paragraph={{ rows: 2 }} title={false} />
      ) : error ? (
        <Text type="danger">{error?.response?.data?.message || "The launch setting could not be read."}</Text>
      ) : (
        <Space direction="vertical" size={10} style={{ width: "100%" }}>
          <div>
            {held ? <Tag color="warning">Held: Coming soon</Tag> : <Tag color="success">Open to the public</Tag>}
            <Text type="secondary" style={{ fontSize: 12 }}>
              {held
                ? opens
                  ? `Visitors see a Coming soon page until ${opens.format("D MMMM YYYY")}, then it opens by itself.`
                  : "Visitors see a Coming soon page until the hold is turned off."
                : data.launchHeld && opens
                  ? `The opening day (${opens.format("D MMMM YYYY")}) has come.`
                  : "Anyone with the link can ask for documents."}
            </Text>
          </div>
          <Space align="center" size={8}>
            <Switch
              checked={data.launchHeld === true}
              loading={save.isPending && "launchHeld" in (save.variables || {})}
              onChange={(on) => save.mutate({ launchHeld: on })}
              aria-label="Hold the public link"
            />
            <Text>Hold the public link</Text>
          </Space>
          <Space align="center" size={8} wrap>
            <Text>Opens on</Text>
            <DatePicker
              size="small"
              value={opens}
              format="D MMM YYYY"
              placeholder="No date: held until turned off"
              style={{ minWidth: 200 }}
              disabled={!data.launchHeld || save.isPending}
              onChange={(d) => save.mutate({ launchDate: d ? d.format("YYYY-MM-DD") : null })}
            />
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }}>
            Philippine time, from midnight. While held, the Records Unit and the Developer, signed in, still see the real portal to try it.
            {data.updatedAt ? ` Last changed ${dayjs(data.updatedAt).format("D MMM YYYY, h:mm A")}${data.updatedBy ? ` by ${data.updatedBy}` : ""}.` : ""}
          </Text>
        </Space>
      )}
    </MaintenanceCard>
  );
}

export default function DatabaseSettings() {
  const [isDeveloper, setIsDeveloper] = useState(false);
  useEffect(() => {
    fetchCurrentUser().then((me) => setIsDeveloper(me?.role === "developer")).catch(() => {});
  }, []);
  const { data, isLoading, error, refetch, isFetching } = useQuery({ queryKey: ["dev", "overview"], queryFn: getDevOverview, enabled: isDeveloper, refetchInterval: 60 * 1000 });
  const nas = useNasStatus();
  const { purge, purging } = usePurgeNonHuman();
  const caches = useMutation({
    mutationFn: clearServerCaches,
    onSuccess: () => {
      message.success("The server's caches were cleared; each is read again on demand.");
      refetch();
    },
    onError: (e) => message.error(e?.response?.data?.message || "The caches could not be cleared."),
  });
  const refreshBrowser = async () => {
    try {
      if (window.caches) for (const key of await window.caches.keys()) await window.caches.delete(key);
    } catch {
      /* nothing cached, or not allowed: reloading is enough */
    }
    window.location.reload();
  };

  const app = data?.app;
  const developers = app?.developers || [];
  const db = data?.database;
  const server = data?.server;
  const heapPct = server ? Math.round((server.memoryMb.heapUsed / Math.max(1, server.memoryMb.heapTotal)) * 100) : 0;
  const nasOk = nas.configured && nas.enabled;

  return (
    <div className="so-page">
      {/* The application: its name, version and developer. */}
      <Card className="so-hero" bordered={false}>
        <div className="so-hero__main">
          <img src={embLogo} alt="" className="so-hero__logo" />
          <div className="so-hero__text">
            <Space size={8} wrap align="center">
              <Title level={3} style={{ margin: 0 }}>E-Universe</Title>
              <Tooltip title={APP_VERSION !== RELEASE ? `Build ${APP_VERSION}` : "The release this build was made from"}>
                <Tag color="blue" className="so-hero__version">{RELEASE}</Tag>
              </Tooltip>
              {server && <Tag bordered={false} color={server.env === "production" ? "green" : "gold"}>{server.env}</Tag>}
            </Space>
            <Text className="so-hero__sub">{app?.fullName || "Unified Information and Records Management System"}</Text>
            <Text type="secondary" style={{ fontSize: 12 }}>{app?.office || "Environmental Management Bureau Region III"}</Text>
          </div>
          {isDeveloper && (
            <Tooltip title="Read again">
              <Button className="so-hero__reload" icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()} aria-label="Read again" />
            </Tooltip>
          )}
        </div>
        <div className="so-hero__meta">
          <div className="so-hero__devs">
            <Text type="secondary" className="so-label"><CodeOutlined /> Developed by</Text>
            {isDeveloper ? (
              isLoading ? (
                <Skeleton.Input active size="small" />
              ) : developers.length ? (
                <Space size={10} wrap>
                  {developers.map((d) => (
                    <Space key={d.username || d.name} size={6}>
                      <Avatar size="small" className="so-avatar">{initials(d.name)}</Avatar>
                      <Text strong>{d.name}</Text>
                    </Space>
                  ))}
                </Space>
              ) : (
                <Text type="secondary">No Developer account</Text>
              )
            ) : (
              <Text strong>The E-Universe Developer</Text>
            )}
          </div>
          <div className="so-hero__facts">
            <span><Text type="secondary" className="so-label">App</Text><Text code>{APP_VERSION}</Text></span>
            {app && <span><Text type="secondary" className="so-label">Server</Text><Text code>{app.serverVersion}</Text></span>}
            {server && <span><Text type="secondary" className="so-label">Node.js</Text><Text code>{server.node}</Text></span>}
          </div>
        </div>
      </Card>

      {error && <Alert type="error" showIcon message="The overview could not be read." description={error?.response?.data?.message || error.message} />}

      {/* At a glance (the Developer's). */}
      {isDeveloper && (
        <Row gutter={[12, 12]}>
          {[
            { title: "Server up", value: uptimeOf(server?.uptimeSeconds), icon: <CloudServerOutlined />, hint: server && `Since ${dayjs(server.startedAt).format("MMM D, h:mm A")}` },
            { title: "Database", value: db ? (db.reachable ? `${db.pingMs} ms` : "Unreachable") : "—", icon: <DatabaseOutlined />, hint: db?.name, tone: db && !db.reachable ? "bad" : "" },
            { title: "Accounts", value: fmt(data?.accounts?.total), icon: <TeamOutlined />, hint: data?.accounts?.online != null && `${fmt(data.accounts.online)} signed in now` },
            { title: "Year containers", value: fmt(data?.years?.length), icon: <FolderOpenOutlined />, hint: data?.years?.length ? `${data.years[data.years.length - 1].year}–${data.years[0].year}` : null },
            { title: "Stored", value: mb(db?.storageMb), icon: <HddOutlined />, hint: db && `${fmt(db.objects)} records in ${fmt(db.collections)} collections` },
            { title: "Records share", value: nas.loading ? "…" : nasOk ? "Connected" : nas.configured ? "Off" : "Not set", icon: <ApiOutlined />, hint: "NAS", tone: !nas.loading && !nasOk ? "warn" : "" },
          ].map((k) => (
            <Col key={k.title} xs={12} md={8} xl={4}>
              <Card size="small" className={`so-kpi${k.tone ? ` is-${k.tone}` : ""}`} loading={isLoading}>
                <Statistic title={<Space size={6}>{k.icon}{k.title}</Space>} value={k.value} />
                {k.hint && <Text type="secondary" className="so-kpi__hint">{k.hint}</Text>}
              </Card>
            </Col>
          ))}
        </Row>
      )}

      {isDeveloper && data && (
        <Row gutter={[12, 12]}>
          <Col xs={24} lg={12}>
            <Card size="small" className="so-card" title={<Space><CloudServerOutlined />Server</Space>}>
              <Descriptions size="small" column={1} colon={false} labelStyle={{ width: 140 }}>
                <Descriptions.Item label="Environment">{server.env}</Descriptions.Item>
                <Descriptions.Item label="Platform">{server.platform}</Descriptions.Item>
                <Descriptions.Item label="Started">{dayjs(server.startedAt).format("ddd, MMM D YYYY, h:mm A")}</Descriptions.Item>
                <Descriptions.Item label="Memory">
                  <Space direction="vertical" size={0} style={{ width: "100%" }}>
                    <Progress percent={heapPct} size="small" status={heapPct > 85 ? "exception" : "normal"} showInfo={false} />
                    <Text type="secondary" style={{ fontSize: 12 }}>
                      Heap {server.memoryMb.heapUsed} of {server.memoryMb.heapTotal} MB · process {server.memoryMb.rss} MB
                    </Text>
                  </Space>
                </Descriptions.Item>
              </Descriptions>
            </Card>
          </Col>
          <Col xs={24} lg={12}>
            <Card size="small" className="so-card" title={<Space><DatabaseOutlined />Database</Space>} extra={db.reachable ? <Tag color="success">reachable</Tag> : <Tag color="error">unreachable</Tag>}>
              <Descriptions size="small" column={2} colon={false}>
                <Descriptions.Item label="Name" span={2}><Text code>{db.name}</Text></Descriptions.Item>
                <Descriptions.Item label="Collections">{fmt(db.collections)}</Descriptions.Item>
                <Descriptions.Item label="Records">{fmt(db.objects)}</Descriptions.Item>
                <Descriptions.Item label="Data">{mb(db.dataMb)}</Descriptions.Item>
                <Descriptions.Item label="Indexes">{mb(db.indexMb)}</Descriptions.Item>
              </Descriptions>
              <div className="so-roles">
                {data.accounts.byRole.map((r) => (
                  <Tag key={r.role} bordered={false}>{ROLE_LABEL[r.role] || r.role}: {fmt(r.count)}</Tag>
                ))}
              </div>
              <div className="so-years">
                {data.years.map((y) => (
                  <Tag key={y.year} color={y.archived ? "default" : y.hidden ? "orange" : "blue"} bordered={false}>
                    {y.year}{y.archived ? " · archived" : y.hidden ? " · hidden" : ""}
                  </Tag>
                ))}
              </div>
            </Card>
          </Col>
        </Row>
      )}

      {/* Maintenance: every switch the system has, in one place. */}
      <div className="so-section">
        <Space size={8}>
          <ToolOutlined />
          <Title level={5} style={{ margin: 0 }}>Maintenance</Title>
        </Space>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {isDeveloper ? "Everything here is the Developer's; each action is recorded in the audit trail." : "The rest of the maintenance settings are the Developer's."}
        </Text>
      </div>

      <Row gutter={[12, 12]}>
        <Col xs={24} md={12} xl={8}>
          <MaintenanceCard
            icon={<ApiOutlined />}
            title="Records share (NAS)"
            tone={nas.loading ? "default" : nasOk ? "ok" : "warn"}
            actions={
              <Link to="/e-universe/admin/developer/storage-config">
                <Button size="small" icon={<SafetyCertificateOutlined />}>Storage configuration</Button>
              </Link>
            }
          >
            {nas.loading ? (
              <Text type="secondary">Checking the records share…</Text>
            ) : nasOk ? (
              <Text>A records share is configured and on. Its host, share and service account are on Storage configuration, behind an emailed code.</Text>
            ) : (
              <Text>{nas.configured ? "The records share is configured but turned off." : "No records share is configured."} Documents cannot be opened until it is resolved.</Text>
            )}
          </MaintenanceCard>
        </Col>
        {isDeveloper && (
          <>
            <Col xs={24} md={12} xl={8}>
              <MaintenanceCard
                icon={<ClearOutlined />}
                title="Audit trail clean-up"
                actions={
                  <Button size="small" icon={<ClearOutlined />} loading={purging} onClick={purge}>
                    Count and remove…
                  </Button>
                }
              >
                <Text>Entries made by no current account — test runs, probes, scripts and system processes. They are counted first; nothing goes until you confirm.</Text>
              </MaintenanceCard>
            </Col>
            <Col xs={24} md={12} xl={8}>
              <PortalLaunchCard />
            </Col>
            <Col xs={24} md={12} xl={8}>
              <MaintenanceCard
                icon={<CloudServerOutlined />}
                title="Server caches"
                actions={
                  <Popconfirm title="Clear the server's caches?" description="Harmless: each is read again on demand." okText="Clear them" onConfirm={() => caches.mutateAsync().catch(() => {})}>
                    <Button size="small" icon={<ReloadOutlined />} loading={caches.isPending}>Clear the caches</Button>
                  </Popconfirm>
                }
              >
                <Text>The short-lived answers the server keeps — who is online, staff lists, VERA&rsquo;s models. Clear them when a change made outside the app should show at once.</Text>
              </MaintenanceCard>
            </Col>
          </>
        )}
        <Col xs={24} md={12} xl={8}>
          <MaintenanceCard
            icon={<ReloadOutlined />}
            title="This browser's copy"
            actions={
              <Button size="small" icon={<ReloadOutlined />} onClick={refreshBrowser}>
                Refresh the app
              </Button>
            }
          >
            <Text>Forget the files this browser keeps of E-Universe and load the latest build — for when a screen looks out of date after an update.</Text>
          </MaintenanceCard>
        </Col>
      </Row>

      {isDeveloper && (
        <Row gutter={[12, 12]}>
          <Col xs={24} xl={14}>
            <ErmsUnitsCard />
          </Col>
          <Col xs={24} xl={10}>
            <ProgressTrackerCard />
          </Col>
        </Row>
      )}

      <Paragraph type="secondary" className="so-foot">
        E-Universe {APP_VERSION} · {app?.office || "Environmental Management Bureau Region III"}
        {developers.length ? ` · Developed by ${developers.map((d) => d.name).join(", ")}` : ""}
      </Paragraph>
    </div>
  );
}
