import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Badge, Button, Calendar, Card, Col, DatePicker, Empty, Row, Segmented, Select, Space, Table, Tag, Tooltip, Typography } from "antd";
import { BellFilled, BellOutlined, CalendarOutlined, LeftOutlined, PlusOutlined, PrinterOutlined, ReloadOutlined, RightOutlined, UnorderedListOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { tcSchedule } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import LegalCaseWindow from "./LegalCaseWindow";
import TcScheduleModal from "./TcScheduleModal";
import { OfficerChip, SOON_MINUTES, TC_MINUTES, chime, minutesOf, setSound, soundOn, tcStateOf, useNow } from "./tcAlarm";
import { DocketLink, showDay, statusColor } from "./legalFormat";
import "./legal.css";

const { Text } = Typography;
const { RangePicker } = DatePicker;

// ---------------------------------------------------------------------------
// The technical conference schedule (3 Dec 2026), as a calendar: the
// workbook's TC SCHED and its date-range sheet, laid out by day.
//
//   Month   each day its conferences by time (the company, the officer); a day
//           chosen lists them all beside the calendar
//   Year    each month's count
//   List    the conferences between two days, as a table, to print
//
// A legal user who encodes schedules a conference — on a day clicked, or from
// the button — for a case, at a time, with the presiding officer
// (TcScheduleModal); a case's own conference is rescheduled from its row.
// One past with no actual date shows in orange.
// ---------------------------------------------------------------------------

const minutes = (t) => {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(t || ""));
  if (!m) return 24 * 60;
  let h = Number(m[1]) % 12;
  if ((m[3] || "").toUpperCase() === "PM") h += 12;
  return h * 60 + Number(m[2]);
};
const byTime = (a, b) => minutes(a.tcTime) - minutes(b.tcTime) || String(a.docketNo).localeCompare(String(b.docketNo));
const MAX_IN_CELL = 3;

export default function LegalTcSchedule() {
  const { year: y } = useParams();
  const year = Number(y);
  const { meta, can, choices: choicesOf } = useLegalMeta();
  const queryClient = useQueryClient();
  const [view, setView] = useState("month");
  const [month, setMonth] = useState(() => (dayjs().year() === year ? dayjs() : dayjs(`${year}-01-01`)));
  const [selected, setSelected] = useState(() => dayjs());
  const [province, setProvince] = useState(null);
  const [presiding, setPresiding] = useState(null);
  const [range, setRange] = useState(() => [dayjs(), dayjs().add(14, "day")]);
  const [openId, setOpenId] = useState(null);
  const [scheduling, setScheduling] = useState(null); // { day?, caseRow? }

  // Every conference of the year's cases, read once and laid out here.
  const key = ["legal", "tc", year];
  const { data = [], isLoading, refetch, isFetching } = useQuery({ queryKey: key, queryFn: () => tcSchedule(year, {}) });
  const all = useMemo(() => data.filter((r) => (!province || r.province === province) && (!presiding || r.tcPresiding === presiding)), [data, province, presiding]);
  const byDay = useMemo(() => {
    const m = new Map();
    for (const r of all) {
      if (!m.has(r.tcScheduled)) m.set(r.tcScheduled, []);
      m.get(r.tcScheduled).push(r);
    }
    for (const list of m.values()) list.sort(byTime);
    return m;
  }, [all]);
  const today = dayjs().format("YYYY-MM-DD");
  const provinceLabel = (k) => meta?.provinces.find((p) => p.key === k)?.label || k;
  const editable = can?.("edit");
  const isPastOpen = (r) => r.tcScheduled < today && !r.tcActual;

  // The conference that is now (or about to be), re-read every 20 seconds (tcAlarm.jsx).
  const now = useNow(20000);
  const stateOf = (r) => tcStateOf(r, now);
  const live = all.filter((r) => stateOf(r)).sort(byTime);
  const liveClass = (r) => ({ now: " is-now", soon: " is-soon" })[stateOf(r)] || "";
  const [sound, setSoundState] = useState(soundOn);
  const toggleSound = () => {
    setSound(!sound);
    setSoundState(!sound);
    if (!sound) chime(2);
  };

  const openCase = (e, r) => {
    e?.stopPropagation?.();
    setOpenId(r.id);
  };

  // A day of the month: its conferences by time, the rest counted.
  const dateCell = (d) => {
    const list = byDay.get(d.format("YYYY-MM-DD")) || [];
    if (!list.length) return null;
    return (
      <div className="lg-cal-cell">
        {list.slice(0, MAX_IN_CELL).map((r) => (
          <Tooltip key={r.id} title={`${r.tcTime || "No time"} · ${r.docketNo} · ${r.company}${r.tcPresiding ? ` · ${r.tcPresiding}` : ""}`}>
            <div className={`lg-cal-item${isPastOpen(r) && !stateOf(r) ? " is-past" : ""}${r.tcActual ? " is-held" : ""}${liveClass(r)}`} onClick={(e) => openCase(e, r)}>
              <b>{r.tcTime ? r.tcTime.replace(/:00 /, " ") : "—"}</b> {r.company || r.docketNo}
            </div>
          </Tooltip>
        ))}
        {list.length > MAX_IN_CELL && <div className="lg-cal-more">+{list.length - MAX_IN_CELL} more</div>}
      </div>
    );
  };
  // A month of the year: its count.
  const monthCell = (d) => {
    const n = all.filter((r) => r.tcScheduled.startsWith(d.format("YYYY-MM"))).length;
    return n ? <div className="lg-cal-month"><Badge count={n} overflowCount={9999} color="#9254de" /> conference{n === 1 ? "" : "s"}</div> : null;
  };

  const dayList = byDay.get(selected.format("YYYY-MM-DD")) || [];
  const agenda = (
    <Card
      size="small"
      className="lg-card lg-agenda"
      title={
        <Space direction="vertical" size={0}>
          <span>{selected.format("dddd, MMMM D, YYYY")}</span>
          <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>{dayList.length ? `${dayList.length} conference${dayList.length === 1 ? "" : "s"}` : "No conference"}</Text>
        </Space>
      }
      extra={
        editable && (
          <Tooltip title="Schedule a conference on this day">
            <Button size="small" type="primary" icon={<PlusOutlined />} onClick={() => setScheduling({ day: selected.format("YYYY-MM-DD") })} disabled={selected.day() === 0 || selected.day() === 6} />
          </Tooltip>
        )
      }
    >
      {dayList.length ? (
        <div className="lg-agenda-list">
          {dayList.map((r) => (
            <div key={r.id} className={`lg-agenda-item${isPastOpen(r) && !stateOf(r) ? " is-past" : ""}${liveClass(r)}`} onDoubleClick={() => setOpenId(r.id)}>
              <div className="lg-agenda-time">
                {r.tcTime || "—"}
                {stateOf(r) === "now" && <span className="lg-live-pill">NOW</span>}
                {stateOf(r) === "soon" && <span className="lg-live-pill is-soon">SOON</span>}
              </div>
              <div className="lg-agenda-body">
                <div>
                  <DocketLink row={r} /> <Tag bordered={false}>{provinceLabel(r.province)}</Tag>
                </div>
                <a onClick={() => setOpenId(r.id)} className="lg-agenda-company">{r.company}</a>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {[r.tcPresiding && `Legal (TC): ${r.tcPresiding}`, r.tcActual ? `held ${showDay(r.tcActual)}` : isPastOpen(r) ? "not recorded as held" : null].filter(Boolean).join(" · ")}
                </Text>
                {editable && (
                  <a style={{ fontSize: 12 }} onClick={() => setScheduling({ caseRow: r })}>
                    Reschedule
                  </a>
                )}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={selected.day() === 0 || selected.day() === 6 ? "A weekend day" : editable ? "Free — schedule one with +" : "Nothing scheduled"} />
      )}
    </Card>
  );

  // The calendar's own header: the month, back and forth, Today, Month or Year.
  // The calendar shows the selected day's month: moving moves the selection.
  const go = (v) => {
    setSelected(v);
    setMonth(v);
  };
  const header = ({ value, type, onTypeChange }) => (
    <div className="lg-cal-head">
      <Space>
        <Button icon={<LeftOutlined />} aria-label="Before" onClick={() => go(value.subtract(1, type === "year" ? "year" : "month"))} />
        <Button onClick={() => go(dayjs())}>Today</Button>
        <Button icon={<RightOutlined />} aria-label="After" onClick={() => go(value.add(1, type === "year" ? "year" : "month"))} />
        <span className="lg-cal-title">{type === "year" ? value.format("YYYY") : value.format("MMMM YYYY")}</span>
      </Space>
      <Segmented size="small" value={type} onChange={onTypeChange} options={[{ value: "month", label: "Month" }, { value: "year", label: "Year" }]} />
    </div>
  );

  // The list: the conferences between two days.
  const from = range?.[0]?.format("YYYY-MM-DD");
  const to = range?.[1]?.format("YYYY-MM-DD");
  const listed = all.filter((r) => r.tcScheduled >= from && r.tcScheduled <= to).sort((a, b) => a.tcScheduled.localeCompare(b.tcScheduled) || byTime(a, b));
  const columns = [
    { key: "tcScheduled", dataIndex: "tcScheduled", title: "Date", width: 120, render: (v, r) => <span className={isPastOpen(r) ? "lg-tc-past" : undefined}>{dayjs(v).format("ddd, MMM D")}</span>, onCell: (r, i) => ({ rowSpan: i > 0 && listed[i - 1]?.tcScheduled === r.tcScheduled ? 0 : listed.filter((x) => x.tcScheduled === r.tcScheduled).length }) },
    { key: "tcTime", dataIndex: "tcTime", title: "Time", width: 90 },
    { key: "docketNo", dataIndex: "docketNo", title: "Docket number", width: 170, render: (_, r) => <DocketLink row={r} /> },
    { key: "pabCaseNo", dataIndex: "pabCaseNo", title: "DENR-PAB case no.", width: 150, render: (v) => <span className="lg-mono">{v}</span> },
    { key: "company", dataIndex: "company", title: "Company", width: 260, ellipsis: true },
    { key: "address", dataIndex: "address", title: "Address", width: 240, ellipsis: true },
    { key: "province", dataIndex: "province", title: "Province", width: 110, render: provinceLabel },
    { key: "tcPresiding", dataIndex: "tcPresiding", title: "Legal (TC)", width: 150 },
    { key: "tcActual", dataIndex: "tcActual", title: "Held", width: 110, render: (v, r) => (v ? showDay(v) : isPastOpen(r) ? <Tag color="orange">not recorded</Tag> : <Text type="secondary">—</Text>) },
    { key: "status", dataIndex: "status", title: "Remarks / status", width: 200, render: (v) => (v ? <Tag color={statusColor(v)}>{v}</Tag> : null) },
  ];

  const monthCount = all.filter((r) => r.tcScheduled.startsWith(month.format("YYYY-MM"))).length;
  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`TC schedule — ${year}`}
        description="The technical conferences by day — the workbook's TC SCHED, as a calendar."
        actions={
          <>
            <Tooltip title="Read again">
              <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
            </Tooltip>
            <Tooltip title={sound ? "The alarm chimes as a conference is about to start and starts. Click to mute." : "The alarm is muted: it shows a notice only. Click to hear it."}>
              <Button icon={sound ? <BellOutlined /> : <BellFilled style={{ opacity: 0.4 }} />} onClick={toggleSound}>
                {sound ? "Chime on" : "Chime off"}
              </Button>
            </Tooltip>
            <Button icon={<PrinterOutlined />} onClick={() => window.print()}>
              Print
            </Button>
            {editable && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setScheduling({ day: selected.format("YYYY-MM-DD") })}>
                Schedule a conference
              </Button>
            )}
          </>
        }
      />
      {/* The conference happening now, or about to: a banner that cannot be missed. */}
      {live.length > 0 && (
        <div className={`lg-live-banner${live.some((r) => stateOf(r) === "now") ? " is-now" : " is-soon"}`} role="status" aria-live="polite">
          <div className="lg-live-banner__head">
            <BellFilled className="lg-live-bell" />
            {live.some((r) => stateOf(r) === "now") ? "Technical conference now" : `Technical conference in ${SOON_MINUTES} minutes or less`}
          </div>
          <div className="lg-live-banner__list">
            {live.map((r) => {
              const start = minutesOf(r.tcTime);
              const at = now.hour() * 60 + now.minute();
              return (
                <div key={r.id} className="lg-live-banner__item">
                  <b>{r.tcTime}</b>
                  <span>
                    {r.company} · {r.docketNo}
                    {r.tcPresiding ? ` · Legal (TC): ${r.tcPresiding}` : ""}
                  </span>
                  <span className="lg-live-banner__when">{stateOf(r) === "now" ? `started ${at - start} min ago · until ${dayjs().startOf("day").add(start + TC_MINUTES, "minute").format("h:mm A")}` : `starts in ${start - at} min`}</span>
                  <Button size="small" onClick={() => setOpenId(r.id)}>
                    Open the case
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
      <Card size="small" className="ucds-toolbar lg-toolbar">
        <Space wrap>
          <Segmented value={view} onChange={setView} options={[{ value: "month", label: <span><CalendarOutlined /> Calendar</span> }, { value: "list", label: <span><UnorderedListOutlined /> List</span> }]} />
          {view === "list" && <RangePicker value={range} onChange={setRange} format="MM/DD/YYYY" allowClear={false} />}
          <Select allowClear placeholder="Province" value={province} onChange={setProvince} options={meta?.provinces.map((p) => ({ value: p.key, label: p.label }))} style={{ width: 150 }} />
          <Select allowClear showSearch placeholder="Legal (TC)" value={presiding} onChange={setPresiding} options={[...new Set(data.map((r) => r.tcPresiding).filter(Boolean))].sort().map((v) => ({ value: v, label: v }))} style={{ width: 200 }} />
          <Text type="secondary">
            {view === "list" ? `${listed.length} conference(s) between the two days` : `${monthCount} conference(s) in ${month.format("MMMM")}`}
          </Text>
          <span className="lg-cal-legend">
            <i className="is-open" /> scheduled <i className="is-past" /> past, not recorded as held <i className="is-held" /> held
          </span>
          <OfficerChip officers={[...data.map((r) => r.tcPresiding).filter(Boolean), ...(meta ? choicesOf("tcPresiding") : [])]} />
        </Space>
      </Card>

      {view === "month" ? (
        <Row gutter={[12, 12]}>
          <Col xs={24} xl={17}>
            <Card size="small" className="lg-card lg-calendar" loading={isLoading}>
              <Calendar
                value={selected}
                headerRender={header}
                cellRender={(d, info) => (info.type === "date" ? dateCell(d) : info.type === "month" ? monthCell(d) : info.originNode)}
                onSelect={(d, info) => {
                  setSelected(d);
                  if (info?.source === "date" && editable && !(byDay.get(d.format("YYYY-MM-DD")) || []).length && d.day() !== 0 && d.day() !== 6 && d.isSame(selected, "day")) setScheduling({ day: d.format("YYYY-MM-DD") });
                }}
                onPanelChange={(d) => setMonth(d)}
              />
            </Card>
          </Col>
          <Col xs={24} xl={7}>{agenda}</Col>
        </Row>
      ) : (
        <Table
          size="small"
          bordered
          rowKey="id"
          loading={isLoading}
          className="custom-table ucds-table lg-table"
          columns={columns}
          dataSource={listed}
          pagination={false}
          scroll={{ x: columns.reduce((a, c) => a + c.width, 0), y: "calc(100vh - 330px)" }}
          onRow={(r) => ({ onDoubleClick: () => setOpenId(r.id) })}
          rowClassName={(r) => ({ now: "lg-row-now", soon: "lg-row-soon" })[stateOf(r)] || ""}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No conference scheduled in these days." /> }}
        />
      )}

      <LegalCaseWindow year={year} caseId={openId} focus={{ section: "tc" }} onClose={() => setOpenId(null)} onSaved={() => queryClient.invalidateQueries({ queryKey: key })} onDeleted={() => setOpenId(null)} />
      <TcScheduleModal
        open={Boolean(scheduling)}
        year={year}
        day={scheduling?.day}
        caseRow={scheduling?.caseRow}
        conferences={data}
        onClose={() => setScheduling(null)}
        onSaved={(c) => {
          setScheduling(null);
          if (c?.tcScheduled) setSelected(dayjs(c.tcScheduled));
        }}
      />
    </div>
  );
}
