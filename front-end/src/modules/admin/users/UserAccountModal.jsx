import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Empty, Form, Input, Skeleton, Tabs, Tag, Tooltip, Typography } from "antd";
import {
  AppstoreOutlined,
  ApartmentOutlined,
  BankOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  CloudServerOutlined,
  EditOutlined,
  EnvironmentOutlined,
  ExclamationCircleOutlined,
  FileTextOutlined,
  GlobalOutlined,
  HistoryOutlined,
  IdcardOutlined,
  KeyOutlined,
  LockOutlined,
  LoginOutlined,
  MailOutlined,
  MinusCircleOutlined,
  ReloadOutlined,
  SafetyCertificateOutlined,
  SaveOutlined,
  SolutionOutlined,
  ToolOutlined,
  UserOutlined,
} from "@ant-design/icons";
import axios from "axios";
import dayjs from "dayjs";
import { message } from "../../../shared/feedback";
import AvatarWithName from "../../../components/AvatarwithName";
import { accountType, holdsCapability } from "../../../shared/accountTypes";
import { API_BASE_URL } from "../../../config/api";
import "./useraccountmodal.css";

const { Text, Title, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Account Details: who this person is, and a plain summary of what their
// account can reach. Identity fields are edited here, on the Profile tab;
// everything under "Access" is set from the Manage access dialog, which
// carries the checks — this view only reports it, and links there.
//
// Three tabs (2 Dec 2026): Profile (the details as labelled fields, edited in
// place), Access (a card per kind of access, showing what is granted and what
// is not), and Activity (the account's recent actions, by day).
// ---------------------------------------------------------------------------

const PROVINCES = [
  ["aurora", "Aurora"],
  ["bataan", "Bataan"],
  ["bulacan", "Bulacan"],
  ["nuevaEcija", "Nueva Ecija"],
  ["pampanga", "Pampanga"],
  ["tarlac", "Tarlac"],
  ["zambales", "Zambales"],
];

const CAPABILITIES = [
  ["canManageData", "Add, edit and delete data"],
  ["canGenerateData", "Generate reports"],
  ["canViewDataHistory", "View data history"],
  ["canAccessRangePicker", "Date range picker"],
  ["canViewAdminPanel", "Admin panel"],
  ["canRemoveMenuItems", "Remove year menu tables"],
];

const CONTAINER_LABELS = { records: "Records", legal: "Legal", laboratory: "Laboratory", "clearance-permitting": "Clearance and Permitting" };

const DOMAIN_LABELS = { ucds: "UCDS", erms: "ERMS", admin: "Administration" };
const DEFAULT_DOMAINS = {
  developer: ["ucds", "erms", "admin"],
  admin: ["ucds", "erms", "admin"],
  records: ["erms"],
  planning: ["ucds"],
  viewer: ["ucds"],
};

// What an activity entry's HTTP method did, in words, with its colour.
const METHODS = {
  GET: { label: "View", tone: "blue" },
  POST: { label: "Add", tone: "green" },
  PUT: { label: "Edit", tone: "orange" },
  PATCH: { label: "Edit", tone: "orange" },
  DELETE: { label: "Delete", tone: "red" },
};

const shown = (v) => (v && v !== "n/a" ? v : null);

/**
 * An activity entry's action, readable: the request logger writes changes as
 * raw JSON ("Updated/Modify fields: {…}"), which becomes the field names
 * ("Updated permitNo, status"). The full text stays in the tooltip.
 */
const readableAction = (raw) => {
  const text = String(raw || "");
  const m = text.match(/^(Updated\/Modify fields|Added data):\s*(\{[\s\S]*\})\s*$/);
  if (!m) return text;
  try {
    const keys = Object.keys(JSON.parse(m[2]));
    const verb = m[1].startsWith("Added") ? "Added" : "Updated";
    if (!keys.length) return verb;
    return `${verb} ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? ` and ${keys.length - 4} more` : ""}`;
  } catch {
    return text;
  }
};

const dayHeading = (d) => {
  const day = dayjs(d).startOf("day");
  const today = dayjs().startOf("day");
  if (day.isSame(today)) return "Today";
  if (day.isSame(today.subtract(1, "day"))) return "Yesterday";
  return day.format("ddd, D MMM YYYY");
};

/** A labelled value on the Profile tab. */
function Field({ icon, label, children, wide = false }) {
  return (
    <div className={`account-field${wide ? " is-wide" : ""}`}>
      <span className="account-field-icon" aria-hidden="true">
        {icon}
      </span>
      <div className="account-field-body">
        <div className="account-field-label">{label}</div>
        <div className="account-field-value">{children ?? <span className="account-unset">Not set</span>}</div>
      </div>
    </div>
  );
}

/** One kind of access on the Access tab; `warning` marks a gap that stops the account working. */
function AccessCard({ icon, title, warning, wide = false, children }) {
  return (
    <section className={`access-card${wide ? " is-wide" : ""}${warning ? " is-warning" : ""}`}>
      <header className="access-card-head">
        <span className="access-card-icon" aria-hidden="true">
          {icon}
        </span>
        <span className="access-card-title">{title}</span>
      </header>
      <div className="access-card-body">{children}</div>
      {warning && (
        <div className="access-card-warning">
          <ExclamationCircleOutlined /> {warning}
        </div>
      )}
    </section>
  );
}

/** A granted / not granted line (modules, capabilities). */
function Granted({ on, children }) {
  return (
    <span className={`access-granted${on ? " is-on" : ""}`}>
      {on ? <CheckCircleFilled /> : <MinusCircleOutlined />}
      {children}
    </span>
  );
}

const UserAccountModal = ({ user, onSaved, onManageAccess }) => {
  const [form] = Form.useForm();
  const [current, setCurrent] = useState(user);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [tab, setTab] = useState("profile");
  const [logs, setLogs] = useState({ items: [], loading: true, forbidden: false, failed: false });

  useEffect(() => {
    setCurrent(user);
  }, [user]);

  // Recent activity for this person, from the application log. Developers
  // may read it; for anyone else the tab just says so.
  const loadLogs = useCallback(async () => {
    if (!user?.username) return;
    setLogs((l) => ({ ...l, loading: true }));
    try {
      const res = await axios.get(`${API_BASE_URL}/api/dev/activity-logs`, { params: { username: user.username, limit: 25 }, withCredentials: true });
      setLogs({ items: res.data?.items || [], loading: false, forbidden: false, failed: false });
    } catch (err) {
      const status = err?.response?.status;
      setLogs({ items: [], loading: false, forbidden: status === 403 || status === 401, failed: status !== 403 && status !== 401 });
    }
  }, [user?.username]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const permission = String(current?.permission || "").toLowerCase();
  const type = accountType(current?.permission);
  const developer = permission === "developer";
  const allProvinces = developer || permission === "admin";
  const domains = useMemo(() => {
    const explicit = Array.isArray(current?.domains) && current.domains.length ? current.domains : null;
    return explicit || DEFAULT_DOMAINS[String(current?.permission || "viewer").toLowerCase()] || ["ucds"];
  }, [current]);

  // Activity, newest first, under a heading per day.
  const days = useMemo(() => {
    const groups = [];
    for (const item of logs.items) {
      const when = item.timestamp || item.createdAt || item.date;
      const heading = dayHeading(when);
      const last = groups[groups.length - 1];
      if (last && last.heading === heading) last.items.push(item);
      else groups.push({ heading, items: [item] });
    }
    return groups;
  }, [logs.items]);

  const startEdit = () => {
    form.setFieldsValue({
      empid: current?.empid || "",
      name: current?.name || "",
      email: current?.email || "",
      division: current?.division || "",
      designation: shown(current?.designation) || "",
      office: shown(current?.office) || "",
      region: shown(current?.region) || "",
    });
    setTab("profile");
    setEditing(true);
  };

  const save = async (values) => {
    setSaving(true);
    try {
      const body = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, typeof v === "string" ? v.trim() : v]));
      await axios.put(`${API_BASE_URL}/api/users/${current._id}`, body, { withCredentials: true });
      const next = { ...current, ...body };
      setCurrent(next);
      setEditing(false);
      message.success("Account details saved.");
      onSaved?.(next);
    } catch (err) {
      message.error(err?.response?.data?.error || "Could not save the account details.");
    } finally {
      setSaving(false);
    }
  };

  if (!current) return null;

  const online = current.status === "online";

  // --- Profile ---------------------------------------------------------------
  const profileView = (
    <div className="account-fields">
      <Field icon={<UserOutlined />} label="Full name">
        {shown(current.name)}
      </Field>
      <Field icon={<IdcardOutlined />} label="Employee ID">
        {shown(current.empid)}
      </Field>
      <Field icon={<LoginOutlined />} label="Username">
        <Text code>{current.username}</Text>
      </Field>
      <Field icon={<MailOutlined />} label="Email">
        {current.email ? (
          <Text copyable={{ tooltips: ["Copy email", "Copied"] }} ellipsis={{ tooltip: current.email }}>
            {current.email}
          </Text>
        ) : null}
      </Field>
      <Field icon={<ApartmentOutlined />} label="Division / Section" wide>
        {shown(current.division)}
      </Field>
      <Field icon={<SolutionOutlined />} label="Designation">
        {shown(current.designation)}
      </Field>
      <Field icon={<BankOutlined />} label="Office">
        {shown(current.office)}
      </Field>
      <Field icon={<GlobalOutlined />} label="Region">
        {shown(current.region)}
      </Field>
    </div>
  );

  const profileEdit = (
    <Form form={form} layout="vertical" onFinish={save} className="account-edit-form">
      <div className="account-edit-grid">
        <Form.Item name="name" label="Full name" rules={[{ required: true, message: "Enter the person's name." }]}>
          <Input prefix={<UserOutlined />} placeholder="First name, middle initial, last name" maxLength={120} />
        </Form.Item>
        <Form.Item name="empid" label="Employee ID">
          <Input prefix={<IdcardOutlined />} placeholder="Employee number" maxLength={40} />
        </Form.Item>
        <Form.Item name="email" label="Email" rules={[{ required: true, type: "email", message: "Enter a valid email address." }]}>
          <Input prefix={<MailOutlined />} placeholder="name@example.com" maxLength={160} />
        </Form.Item>
        <Form.Item label="Username" tooltip="Usernames cannot be changed.">
          <Input prefix={<LoginOutlined />} value={current.username} disabled />
        </Form.Item>
        <Form.Item name="division" label="Division / Section" rules={[{ required: true, message: "Enter the division or section." }]} className="is-wide">
          <Input prefix={<ApartmentOutlined />} placeholder="e.g. Planning Section" maxLength={120} />
        </Form.Item>
        <Form.Item name="designation" label="Designation">
          <Input prefix={<SolutionOutlined />} placeholder="e.g. Engineer II" maxLength={120} />
        </Form.Item>
        <Form.Item name="office" label="Office">
          <Input prefix={<BankOutlined />} placeholder="e.g. EMB Regional Office III" maxLength={120} />
        </Form.Item>
        <Form.Item name="region" label="Region">
          <Input prefix={<GlobalOutlined />} placeholder="e.g. Region III" maxLength={40} />
        </Form.Item>
      </div>
    </Form>
  );

  const profile = (
    <div className="account-pane">
      <div className="account-pane-head">
        <div>
          <div className="account-pane-title">{editing ? "Edit details" : "Personal and work details"}</div>
          <div className="account-pane-sub">{editing ? "Fields marked * are required." : "Who this account belongs to and where they work."}</div>
        </div>
        {!editing && (
          <Button icon={<EditOutlined />} onClick={startEdit}>
            Edit details
          </Button>
        )}
      </div>
      {editing ? profileEdit : profileView}
      {editing && (
        <div className="account-pane-foot">
          <Button onClick={() => setEditing(false)} disabled={saving}>
            Cancel
          </Button>
          <Button type="primary" icon={<SaveOutlined />} loading={saving} onClick={() => form.submit()}>
            Save changes
          </Button>
        </div>
      )}
    </div>
  );

  // --- Access ----------------------------------------------------------------
  const years = Array.isArray(current.assignedYears) ? [...current.assignedYears].sort().reverse() : [];
  const storage = developer
    ? { all: "Every container" }
    : permission === "viewer"
      ? { none: "None — Encoders have no storage" }
      : Array.isArray(current.nasContainers) && current.nasContainers.length
        ? { list: current.nasContainers.map((k) => CONTAINER_LABELS[k] || k) }
        : permission === "records"
          ? { list: ["Records (default)"] }
          : { none: "None designated" };
  const provinceScope = PROVINCES.filter(([k]) => current[k] && current[k] !== "none");

  const access = (
    <div className="account-pane">
      <div className="access-type">
        <span className="access-type-icon" aria-hidden="true">
          <SafetyCertificateOutlined />
        </span>
        <div className="access-type-text">
          <div className="access-type-label">
            Account type <Tag color={type.color}>{type.label}</Tag>
          </div>
          <div className="access-type-desc">{type.description || "No description for this account type."}</div>
        </div>
        {onManageAccess && (
          <Button icon={<KeyOutlined />} onClick={onManageAccess}>
            Manage access
          </Button>
        )}
      </div>

      <div className="access-grid">
        <AccessCard icon={<AppstoreOutlined />} title="Modules">
          <div className="access-list">
            {Object.entries(DOMAIN_LABELS).map(([k, label]) => (
              <Granted key={k} on={domains.includes(k)}>
                {label}
              </Granted>
            ))}
          </div>
        </AccessCard>

        <AccessCard icon={<CalendarOutlined />} title="Year containers" warning={!developer && !years.length ? "None assigned — cannot enter UCDS." : null}>
          {developer ? (
            <span className="access-all">Every active year</span>
          ) : years.length ? (
            <div className="access-tags">
              {years.map((y) => (
                <Tag key={y} bordered={false} color="processing">
                  {y}
                </Tag>
              ))}
            </div>
          ) : (
            <span className="account-unset">None</span>
          )}
        </AccessCard>

        <AccessCard icon={<CloudServerOutlined />} title="Storage containers">
          {storage.all ? (
            <span className="access-all">{storage.all}</span>
          ) : storage.list ? (
            <div className="access-tags">
              {storage.list.map((label) => (
                <Tag key={label} bordered={false} color="geekblue">
                  {label}
                </Tag>
              ))}
            </div>
          ) : (
            <span className="account-unset">{storage.none}</span>
          )}
        </AccessCard>

        <AccessCard
          icon={<EnvironmentOutlined />}
          title="Province scope"
          wide
          warning={!allProvinces && !provinceScope.length ? "No province — sees no register rows." : null}
        >
          {allProvinces ? (
            <span className="access-all">All provinces · read / write</span>
          ) : (
            <div className="access-provinces">
              {PROVINCES.map(([k, label]) => {
                const level = current[k] === "readWrite" ? "rw" : current[k] && current[k] !== "none" ? "view" : "none";
                return (
                  <div key={k} className={`access-province is-${level}`}>
                    <span className="access-province-name">{label}</span>
                    <span className="access-province-level">{level === "rw" ? "Read / write" : level === "view" ? "View only" : "No access"}</span>
                  </div>
                );
              })}
            </div>
          )}
        </AccessCard>

        <AccessCard icon={<FileTextOutlined />} title="Document pages" wide>
          {developer || !["limited", "custom"].includes(current.documentPages?.mode) ? (
            <span className="access-all">Every page of a scanned document</span>
          ) : current.documentPages.mode === "custom" ? (
            <span className="access-all">
              The first {current.documentPages.count} page{current.documentPages.count === 1 ? "" : "s"} of each document
            </span>
          ) : (
            <span className="access-all">The limit of the unit the document belongs to (ERMS Settings › PDF viewing)</span>
          )}
        </AccessCard>

        <AccessCard icon={<ToolOutlined />} title="Capabilities" wide>
          <div className="access-list is-columns">
            {CAPABILITIES.map(([k, label]) => (
              <Granted key={k} on={developer || holdsCapability(current, k)}>
                {label}
              </Granted>
            ))}
          </div>
        </AccessCard>
      </div>

      <div className="access-note">
        <LockOutlined /> Shown as the server applies it. Change it from <strong>Manage access</strong>
        {onManageAccess ? "" : " on the User Accounts table"}.
      </div>
    </div>
  );

  // --- Activity --------------------------------------------------------------
  const activityBody = logs.loading ? (
    <Skeleton active paragraph={{ rows: 6 }} title={false} />
  ) : logs.forbidden ? (
    <Empty image={<LockOutlined className="activity-empty-icon" />} description="Only a Developer can read the activity log." />
  ) : logs.failed ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="The activity log could not be loaded.">
      <Button icon={<ReloadOutlined />} onClick={loadLogs}>
        Try again
      </Button>
    </Empty>
  ) : !logs.items.length ? (
    <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No activity recorded for this account yet." />
  ) : (
    <div className="activity-days">
      {days.map((day) => (
        <section key={day.heading} className="activity-day">
          <div className="activity-day-heading">{day.heading}</div>
          <ul className="activity-list">
            {day.items.map((r) => {
              const method = METHODS[String(r.method || "").toUpperCase()] || { label: r.actionType || "Log", tone: "default" };
              const raw = r.actionLabel || r.operation || r.message || "—";
              const where = r.domain === "nas" ? "Storage" : r.path || null;
              const when = r.timestamp || r.createdAt || r.date;
              return (
                <li key={r._id || `${when}-${raw}`} className="activity-item">
                  <span className={`activity-method is-${method.tone}`}>{method.label}</span>
                  <div className="activity-main">
                    <Tooltip title={raw !== readableAction(raw) || raw.length > 70 ? raw : null} placement="topLeft">
                      <div className="activity-action">{readableAction(raw)}</div>
                    </Tooltip>
                    {where && <div className="activity-where">{where}</div>}
                  </div>
                  <Tooltip title={dayjs(when).format("D MMM YYYY, h:mm:ss A")}>
                    <span className="activity-time">{dayjs(when).format("h:mm A")}</span>
                  </Tooltip>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );

  const activity = (
    <div className="account-pane">
      <div className="account-pane-head">
        <div>
          <div className="account-pane-title">Recent activity</div>
          <div className="account-pane-sub">The latest 25 actions this account took, newest first.</div>
        </div>
        {!logs.forbidden && (
          <Button icon={<ReloadOutlined />} onClick={loadLogs} loading={logs.loading && logs.items.length > 0}>
            Refresh
          </Button>
        )}
      </div>
      {activityBody}
    </div>
  );

  const count = (n) => (n > 0 ? <span className="account-tab-count">{n}</span> : null);

  return (
    <div className="account-modal">
      <div className="account-hero">
        <div className="account-hero-avatar">
          <AvatarWithName userHandle={current.username} size="64px" />
          <span className={`account-presence${online ? " is-online" : ""}`} title={online ? "Online" : "Offline"} />
        </div>
        <div className="account-hero-text">
          <Title level={4} className="account-hero-name">
            {current.name}
          </Title>
          <div className="account-hero-line">
            <Text type="secondary">@{current.username}</Text>
            <Tag color={type.color} bordered={false}>
              {type.label}
            </Tag>
            <span className={`account-status${online ? " is-online" : ""}`}>{online ? "Online" : "Offline"}</span>
          </div>
          {(shown(current.division) || shown(current.designation)) && (
            <Paragraph type="secondary" className="account-hero-meta" ellipsis={{ rows: 1, tooltip: true }}>
              {[shown(current.designation), shown(current.division)].filter(Boolean).join(" · ")}
            </Paragraph>
          )}
        </div>
      </div>

      <Tabs
        className="account-tabs"
        activeKey={tab}
        onChange={setTab}
        items={[
          { key: "profile", icon: <UserOutlined />, label: "Profile", children: profile },
          { key: "access", icon: <SafetyCertificateOutlined />, label: "Access", children: access },
          {
            key: "activity",
            icon: <HistoryOutlined />,
            label: (
              <span>
                Activity {!logs.loading && !logs.forbidden && count(logs.items.length)}
              </span>
            ),
            children: activity,
          },
        ]}
      />
    </div>
  );
};

export default UserAccountModal;
