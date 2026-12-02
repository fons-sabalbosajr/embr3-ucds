/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useCallback, useEffect, useMemo, useState } from "react";
import { Button, Card, Empty, Input, Skeleton, Space, Tag, Tooltip, Typography } from "antd";
import { ReloadOutlined, SearchOutlined, TeamOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import { getOnlineUsers } from "../../api/userService";
import { getSocket, initializeSocket } from "../../api/socketService";
import visibleInterval from "../visibleInterval";
import UserAvatar from "./UserAvatar";
import "./onlineUsersCard.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Online users — on the main dashboard beside the charts, two rows of cards
// tall (2 Dec 2026), in the manner of Facebook's contacts list:
//
//   Active now        an E-Universe tab of theirs is open: green dot,
//                     "Active now", newest first;
//   Everyone else     gray dot, and when they were last there — "Active
//                     12 min ago" (signed in, no tab open) or "Signed out
//                     2 hr ago".
//
// Real time: the server announces each sign-in, sign-out, first tab opened
// and last tab closed (presence:changed). The dot changes at once from the
// notice itself, then the list is read again to confirm; a two-minute poll,
// paused while the tab is hidden, covers a missed notice, and the "x min
// ago" labels move on every minute. No photo, or one that will not load:
// the person's initials (shared/components/UserAvatar).
// ---------------------------------------------------------------------------

const ROLE_COLOR = { developer: "geekblue", admin: "blue", planning: "cyan", records: "volcano", viewer: "default" };
const UNIT_LABEL = { records: "Records", legal: "Legal", laboratory: "Laboratory" };

const ago = (time) => {
  if (!time) return "";
  const minutes = Math.max(0, dayjs().diff(dayjs(time), "minute"));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} day${days === 1 ? "" : "s"} ago`;
  return `on ${dayjs(time).format("D MMM")}`;
};

/** What the line under the name says, and when they were last there (for sorting). */
function statusOf(u) {
  if (u.active) return { active: true, text: "Active now", at: Date.now() };
  if (u.isLoggedIn) {
    const at = u.lastSeen || u.loginTime;
    return { active: false, text: at ? `Active ${ago(at)}` : "Signed in, not active", at: at ? new Date(at).getTime() : 0 };
  }
  return { active: false, text: u.logoutTime ? `Signed out ${ago(u.logoutTime)}` : "Signed out", at: u.logoutTime ? new Date(u.logoutTime).getTime() : 0 };
}

function Person({ user }) {
  const label = user.name || user.userName;
  const status = statusOf(user);
  const unit = user.role === "records" && user.unit ? UNIT_LABEL[user.unit] : null;
  return (
    <div className={`online-person${status.active ? "" : " is-away"}`}>
      <UserAvatar name={label} src={user.avatar} size={36} status={status.active ? "active" : "away"} />
      <div className="online-person-text">
        <Tooltip title={user.name && user.userName ? `${user.name} (@${user.userName})` : label} placement="topLeft">
          <Text strong ellipsis className="online-person-name">
            {label}
          </Text>
        </Tooltip>
        <Space size={4} wrap={false} className="online-person-tags">
          {user.roleLabel && (
            <Tag color={ROLE_COLOR[user.role] || "default"} bordered={false}>
              {unit ? `${user.roleLabel} · ${unit}` : user.roleLabel}
            </Tag>
          )}
          {user.division && (
            <Text type="secondary" ellipsis className="online-person-division">
              {user.division}
            </Text>
          )}
        </Space>
        <Text className={`online-person-when${status.active ? " is-active" : ""}`} type={status.active ? undefined : "secondary"}>
          {status.text}
        </Text>
      </div>
    </div>
  );
}

export default function OnlineUsersCard({ className = "" }) {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [q, setQ] = useState("");
  // The "x min ago" labels move on by themselves.
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    try {
      const data = await getOnlineUsers();
      setUsers(Array.isArray(data?.onlineUsers) ? data.onlineUsers : []);
      setError(null);
    } catch (e) {
      setError(e.message || "Could not load who is online.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const socket = getSocket() || initializeSocket();
    let confirm = null;
    // The notice says who changed: their dot turns at once, then the list is read again.
    const onPresence = (payload) => {
      const changes = Array.isArray(payload?.changes) ? payload.changes : [];
      if (changes.length) {
        const now = new Date().toISOString();
        setUsers((list) =>
          list.map((u) => {
            const c = [...changes].reverse().find((x) => x.username === u.userName);
            if (!c) return u;
            return c.online ? { ...u, active: true, isLoggedIn: true } : { ...u, active: false, lastSeen: now };
          })
        );
      }
      clearTimeout(confirm);
      confirm = setTimeout(load, 400);
    };
    socket?.on("presence:changed", onPresence);
    socket?.on("connect", load);
    const stopPolling = visibleInterval(load, 2 * 60 * 1000);
    const clock = setInterval(() => tick((n) => n + 1), 60 * 1000);
    return () => {
      socket?.off("presence:changed", onPresence);
      socket?.off("connect", load);
      clearTimeout(confirm);
      stopPolling();
      clearInterval(clock);
    };
  }, [load]);

  const { active, others } = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const match = (u) => !needle || [u.name, u.userName, u.roleLabel, u.division, UNIT_LABEL[u.unit]].filter(Boolean).some((v) => String(v).toLowerCase().includes(needle));
    const list = users.filter(match).map((u) => ({ u, s: statusOf(u) }));
    const byRecent = (a, b) => b.s.at - a.s.at || String(a.u.name || "").localeCompare(String(b.u.name || ""));
    return {
      active: list.filter((x) => x.s.active).sort((a, b) => new Date(b.u.loginTime || 0) - new Date(a.u.loginTime || 0)).map((x) => x.u),
      others: list.filter((x) => !x.s.active).sort(byRecent).map((x) => x.u),
    };
  }, [users, q]);
  const activeCount = users.filter((u) => u.active).length;

  return (
    <Card
      size="small"
      className={`online-users-card ${className}`}
      title={
        <Space size={8}>
          <span className={`online-pulse${activeCount ? "" : " is-idle"}`} aria-hidden />
          <span>Online users</span>
          <Tooltip title={`${activeCount} active now`}>
            <Tag color={activeCount ? "green" : "default"} style={{ marginInlineEnd: 0 }}>
              {activeCount}
            </Tag>
          </Tooltip>
        </Space>
      }
      extra={<Button type="text" size="small" icon={<ReloadOutlined spin={loading && users.length > 0} />} onClick={load} aria-label="Refresh" />}
    >
      {users.length > 6 && <Input size="small" allowClear prefix={<SearchOutlined />} placeholder="Name, type or unit" value={q} onChange={(e) => setQ(e.target.value)} />}
      {error && <Text type="danger" style={{ display: "block", marginTop: 8, fontSize: 12 }}>{error}</Text>}
      <div className="online-users-list">
        {loading && !users.length ? (
          <Skeleton avatar active paragraph={{ rows: 1 }} />
        ) : active.length || others.length ? (
          <>
            {active.length > 0 && <div className="online-users-heading">Active now · {active.length}</div>}
            {active.map((u) => <Person key={u.userId || u.userName} user={u} />)}
            {others.length > 0 && <div className="online-users-heading">Not active · {others.length}</div>}
            {others.map((u) => <Person key={u.userId || u.userName} user={u} />)}
          </>
        ) : (
          <Empty image={<TeamOutlined style={{ fontSize: 32, opacity: 0.35 }} />} imageStyle={{ height: 36 }} description={q ? "Nobody matches" : "Nobody has signed in yet"} />
        )}
      </div>
    </Card>
  );
}
