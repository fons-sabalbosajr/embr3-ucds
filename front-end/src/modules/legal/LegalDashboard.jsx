import { useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Button, Calendar, Card, Col, Empty, Pagination, Row, Space, Statistic, Tag, Tooltip, Typography } from "antd";
import { AlertOutlined, CalendarOutlined, DollarOutlined, FileAddOutlined, LinkOutlined, ReloadOutlined, WarningOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import dayjs from "dayjs";
import ContentLoading from "../../shared/components/ContentLoading";
import ErrorCard from "../../shared/components/ErrorCard";
import { useTheme } from "../../theme/ThemeProvider";
import { dashboard, tcSchedule } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import LegalCaseWindow from "./LegalCaseWindow";
import { DocketLink, peso } from "./legalFormat";
import { DonutChart, MagnitudeBars, MonthColumns } from "./legalCharts";
import { minutesOf, tcStateOf, useNow } from "./tcAlarm";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The Legal Docket's dashboard (3 Dec 2026): what the unit is carrying now.
//
// The figures (server reports.dashboard) are read again the moment anyone
// changes the docket — a case opened or changed, a conference scheduled, an
// import, VERA's fixes, a match approved (LegalLive, over the socket) — and
// every minute besides. The conference happening now shows as it does on the
// TC schedule. Every figure opens what it counts.
// ---------------------------------------------------------------------------

const fmt = (n) => Number(n || 0).toLocaleString("en-US");

/**
 * A list of conferences that keeps its place on the dashboard: a few at a
 * time (`pageSize`), in a box that scrolls by itself, with the pages under it
 * — so a busy day never pushes the rest of the dashboard down. Back to the
 * first page when `resetKey` changes (another day chosen).
 */
function PagedList({ items, render, pageSize = 5, resetKey, empty }) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey]);
  const pages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(page, pages);
  if (!items.length) return empty;
  return (
    <div className="lg-paged">
      <div className="lg-paged__box lg-agenda-list">{items.slice((current - 1) * pageSize, current * pageSize).map(render)}</div>
      {items.length > pageSize && (
        <Pagination
          size="small"
          simple
          current={current}
          pageSize={pageSize}
          total={items.length}
          onChange={setPage}
          showTotal={(t, [a, b]) => `${a}–${b} of ${t}`}
          className="lg-paged__pages"
        />
      )}
    </div>
  );
}

export default function LegalDashboard() {
  const { year: y } = useParams();
  const year = Number(y);
  const navigate = useNavigate();
  const { isDark } = useTheme();
  const { meta } = useLegalMeta();
  const [openId, setOpenId] = useState(null);
  const { data, isLoading, error, refetch, isFetching, dataUpdatedAt } = useQuery({ queryKey: ["legal", "dashboard", year], queryFn: () => dashboard(year), refetchInterval: 60 * 1000 });
  const now = useNow(20000);
  // Every conference of the year (the TC schedule's own query), for the calendar.
  const [calDay, setCalDay] = useState(() => dayjs());
  const { data: conferences = [] } = useQuery({ queryKey: ["legal", "tc", year], queryFn: () => tcSchedule(year, {}) });
  const tcByDay = useMemo(() => {
    const m = new Map();
    for (const r of conferences) {
      if (!m.has(r.tcScheduled)) m.set(r.tcScheduled, []);
      m.get(r.tcScheduled).push(r);
    }
    for (const list of m.values()) list.sort((a, b) => (minutesOf(a.tcTime) ?? 1440) - (minutesOf(b.tcTime) ?? 1440));
    return m;
  }, [conferences]);
  const dayList = tcByDay.get(calDay.format("YYYY-MM-DD")) || [];
  if (isLoading) return <ContentLoading />;
  if (error) return <ErrorCard title="The dashboard could not be read." description={error?.response?.data?.message} />;

  const t = data.totals;
  const base = `/e-universe/legal/${year}`;
  const provinceLabel = (k) => meta?.provinces.find((p) => p.key === k)?.label || k;
  const go = (to) => () => navigate(to);
  const tile = (title, value, icon, to, extra) => (
    <Col xs={12} md={8} xl={4}>
      <Card size="small" hoverable={Boolean(to)} onClick={to ? go(to) : undefined} className="lg-kpi">
        <Statistic title={<Space size={6}>{icon}{title}</Space>} value={value} />
        {extra && <div className="lg-kpi__extra">{extra}</div>}
      </Card>
    </Col>
  );
  const confRow = (r, withDay) => {
    const state = tcStateOf(r, now);
    return (
      <div key={r.id} className={`lg-agenda-item${state ? ` is-${state}` : ""}`} onDoubleClick={() => setOpenId(r.id)}>
        <div className="lg-agenda-time">
          {withDay && <div style={{ fontSize: 11, fontWeight: 400 }}>{dayjs(r.tcScheduled).format("ddd, MMM D")}</div>}
          {r.tcTime || "—"}
          {state === "now" && <span className="lg-live-pill">NOW</span>}
          {state === "soon" && <span className="lg-live-pill is-soon">SOON</span>}
        </div>
        <div className="lg-agenda-body">
          <div>
            <DocketLink row={r} /> <Tag bordered={false}>{provinceLabel(r.province)}</Tag>
          </div>
          <a onClick={() => setOpenId(r.id)} className="lg-agenda-company">{r.company}</a>
          {r.tcPresiding && <Text type="secondary" style={{ fontSize: 12 }}>Legal (TC): {r.tcPresiding}</Text>}
        </div>
      </div>
    );
  };

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`Dashboard — Legal Docket ${year}`}
        description="What the Legal Services Unit is carrying now, read again the moment anyone changes the docket."
        actions={
          <>
            <Tooltip title={`Updated ${dayjs(dataUpdatedAt).format("h:mm:ss A")}. It reads again as soon as anyone changes the docket.`}>
              <span className={`lg-live-dot${isFetching ? " is-busy" : ""}`}>Live</span>
            </Tooltip>
            <Tooltip title="Read again now">
              <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
            </Tooltip>
          </>
        }
      />

      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        {tile("Cases docketed", fmt(t.cases), <FileAddOutlined />, `${base}/cases/all`, `${fmt(t.open)} open`)}
        {tile("Docketed this week", fmt(t.thisWeek), <CalendarOutlined />, `${base}/cases/all`, `${fmt(t.thisMonth)} this month`)}
        {tile("Conferences today", fmt(t.tcToday), <AlertOutlined />, `${base}/tc`, `${fmt(t.tcWeek)} in the next 7 days`)}
        {tile("Fines collected", peso(t.fines), <DollarOutlined />, `${base}/status`, `${fmt(t.payments)} payments`)}
        {tile("Before the PAB", fmt(t.pabEndorsed), <WarningOutlined />, `${base}/pab`, `${fmt(t.withPab)} with a PAB case no.`)}
        {tile("Matches waiting", fmt(t.matchesWaiting), <LinkOutlined />, `${base}/matches`, `${fmt(t.linked)} cases linked; ${fmt(t.stale)} stale`)}
      </Row>

      <Row gutter={[12, 12]}>
        <Col xs={24} xl={8}>
          {/* The technical conferences as a calendar: a month, each day's count (red when one is now),
              and the chosen day's conferences under it — today's to begin with. */}
          <Card size="small" className="lg-card lg-dash-cal" title={<Space><CalendarOutlined />TC calendar</Space>} extra={<a onClick={go(`${base}/tc`)}>TC schedule</a>}>
            <Calendar
              fullscreen={false}
              value={calDay}
              onSelect={(d) => setCalDay(d)}
              onPanelChange={(d) => setCalDay(d)}
              cellRender={(d, info) => {
                if (info.type !== "date") return info.originNode;
                const list = tcByDay.get(d.format("YYYY-MM-DD")) || [];
                if (!list.length) return null;
                const live = list.some((r) => tcStateOf(r, now) === "now") ? "is-now" : list.some((r) => tcStateOf(r, now) === "soon") ? "is-soon" : "";
                return (
                  <Tooltip title={`${list.length} conference${list.length === 1 ? "" : "s"}: ${list.slice(0, 4).map((r) => `${r.tcTime || "—"} ${r.company}`).join("; ")}${list.length > 4 ? "…" : ""}`}>
                    <span className={`lg-dash-cal__count ${live}`}>{list.length}</span>
                  </Tooltip>
                );
              }}
            />
            <div className="lg-dash-cal__day">
              <Text strong>{calDay.isSame(now, "day") ? "Today" : calDay.format("dddd, MMM D")}</Text>
              <Text type="secondary" style={{ fontSize: 12 }}> · {dayList.length ? `${dayList.length} conference${dayList.length === 1 ? "" : "s"}` : "none"}</Text>
            </div>
            <PagedList items={dayList} resetKey={calDay.format("YYYY-MM-DD")} render={(r) => confRow(r, false)} empty={<Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={calDay.isSame(now, "day") ? "No conference today" : "No conference this day"} />} />
          </Card>
        </Col>
        <Col xs={24} xl={16}>
          <Row gutter={[12, 12]}>
            <Col xs={24}>
              <Card size="small" className="lg-card" title="Cases docketed per month">
                <MonthColumns months={data.monthly} dark={isDark} height={240} />
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card size="small" className="lg-card" title="Cases by province" extra={<Text type="secondary" style={{ fontSize: 12 }}>open in brackets</Text>}>
                <MagnitudeBars rows={data.perProvince.map((p) => ({ label: p.label, count: p.cases }))} colorBy="category" dark={isDark} height={250} name="Cases" />
                <div className="lg-province-open">{data.perProvince.map((p) => <a key={p.key} onClick={go(`${base}/cases/${p.key}`)}>{p.label} ({fmt(p.open)})</a>)}</div>
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card size="small" className="lg-card" title="Status" extra={<a onClick={go(`${base}/status`)}>Cases and status</a>}>
                <DonutChart rows={data.statuses.map((s) => ({ key: s.status, label: s.status, count: s.count }))} total={t.cases} dark={isDark} height={270} />
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card size="small" className="lg-card" title="Cases by law violated" extra={<a onClick={go(`${base}/violations`)}>Violations</a>}>
                <MagnitudeBars rows={data.laws.map((l) => ({ label: l.law, count: l.cases }))} colorBy="category" dark={isDark} height={230} name="Cases" />
              </Card>
            </Col>
            <Col xs={24} lg={12}>
              <Card size="small" className="lg-card" title="Fines collected by province">
                <MagnitudeBars rows={data.perProvince.filter((p) => p.fines).map((p) => ({ label: p.label, count: p.fines }))} colorBy="category" dark={isDark} height={230} name="Pesos" />
              </Card>
            </Col>
          </Row>
        </Col>
      </Row>
      <LegalCaseWindow year={year} caseId={openId} focus={{ section: "tc" }} onClose={() => setOpenId(null)} onDeleted={() => setOpenId(null)} />
    </div>
  );
}
