import { useEffect, useMemo, useState } from "react";
import { Alert, AutoComplete, Checkbox, DatePicker, Input, Modal, Select, Space, Tag, Typography } from "antd";
import { CalendarOutlined, SearchOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { message } from "../../shared/feedback";
import { listCases, updateCase } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import { showDay, statusColor } from "./legalFormat";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Scheduling a technical conference (3 Dec 2026): the case, the day, the
// time and the presiding officer, written to the case (its Technical
// conference section) — so the calendar, the case window and the workbook
// export all read the same. A case already scheduled is rescheduled; its
// history keeps the old day. The day's other conferences are shown, and a
// slot already taken, or the officer already presiding then, is warned of.
// ---------------------------------------------------------------------------

const FOR_TC = "FOR TECHNICAL CONFERENCE";

export default function TcScheduleModal({ open, year, day, caseRow, conferences = [], onClose, onSaved }) {
  const { meta, choices } = useLegalMeta();
  const queryClient = useQueryClient();
  // The year's cases, to choose from (the table's own cache when it was opened).
  const { data: cases = [], isLoading } = useQuery({ queryKey: ["legal", "cases", year, "all"], queryFn: () => listCases(year, "all"), enabled: open && !caseRow });
  const [picked, setPicked] = useState(null);
  const [search, setSearch] = useState("");
  const [date, setDate] = useState(null);
  const [time, setTime] = useState("");
  const [presiding, setPresiding] = useState("");
  const [setStatus, setSetStatus] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setPicked(caseRow || null);
    setSearch("");
    setDate(day ? dayjs(day) : caseRow?.tcScheduled ? dayjs(caseRow.tcScheduled) : dayjs());
    setTime(caseRow?.tcTime || "");
    setPresiding(caseRow?.tcPresiding || "");
    setSetStatus(true);
  }, [open, day, caseRow]);

  // Cases found by docket number, company or address: the open ones first.
  const found = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    return cases.filter((c) => `${c.docketNo} ${c.company} ${c.address} ${c.pabCaseNo}`.toLowerCase().includes(q)).slice(0, 25);
  }, [cases, search]);

  if (!meta) return null;
  const times = choices("tcTime");
  const officers = choices("tcPresiding");
  const iso = date ? date.format("YYYY-MM-DD") : "";
  const sameDay = conferences.filter((c) => c.tcScheduled === iso && c.id !== picked?.id);
  const sameSlot = time ? sameDay.filter((c) => c.tcTime === time) : [];
  const officerBusy = presiding ? sameSlot.filter((c) => c.tcPresiding === presiding) : [];
  const status = String(picked?.status || "").toUpperCase();
  const canSetStatus = !status || status === FOR_TC;

  const save = async () => {
    if (!picked) return message.error("Choose the case.");
    if (!iso) return message.error("Choose the day.");
    setSaving(true);
    try {
      const values = { tcScheduled: iso, tcTime: time, tcPresiding: presiding };
      if (setStatus && canSetStatus) values.status = FOR_TC;
      const res = await updateCase(year, picked.id, values);
      queryClient.invalidateQueries({ queryKey: ["legal", "tc", year] });
      queryClient.invalidateQueries({ queryKey: ["legal", "cases", year] });
      queryClient.setQueryData(["legal", "case", year, picked.id], res.case);
      message.success(`${picked.docketNo}: conference ${picked.tcScheduled && picked.tcScheduled !== iso ? "moved to" : "set for"} ${date.format("ddd, MMM D, YYYY")}${time ? ` at ${time}` : ""}.`);
      onSaved?.(res.case);
    } catch (e) {
      message.error(e?.response?.data?.message || "The conference could not be scheduled.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      className="lg-modal"
      open={open}
      onCancel={onClose}
      onOk={save}
      okText={picked?.tcScheduled ? "Reschedule" : "Schedule"}
      okButtonProps={{ icon: <CalendarOutlined />, loading: saving, disabled: !picked || !iso }}
      width={640}
      destroyOnHidden
      title={
        <Space>
          <CalendarOutlined />
          {picked?.tcScheduled ? "Reschedule the technical conference" : "Schedule a technical conference"}
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <div>
          <div className="lg-field__label">Case</div>
          {picked ? (
            <div className="lg-tc-picked">
              <div>
                <span className="lg-docket is-strong">{picked.docketNo}</span> {picked.status && <Tag color={statusColor(picked.status)}>{picked.status}</Tag>}
              </div>
              <Text strong>{picked.company}</Text>
              <Text type="secondary" style={{ fontSize: 12 }}>{picked.address}</Text>
              {picked.tcScheduled && (
                <Text type="warning" style={{ fontSize: 12 }}>
                  Already scheduled for {showDay(picked.tcScheduled)}
                  {picked.tcTime ? ` at ${picked.tcTime}` : ""} — saving moves it; the history keeps the old day.
                </Text>
              )}
              {!caseRow && (
                <a onClick={() => setPicked(null)} style={{ fontSize: 12 }}>
                  Choose another case
                </a>
              )}
            </div>
          ) : (
            <AutoComplete
              autoFocus
              value={search}
              onSearch={setSearch}
              onChange={setSearch}
              onSelect={(id) => setPicked(cases.find((c) => c.id === id) || null)}
              notFoundContent={isLoading ? "Reading the docket…" : search.trim().length >= 2 ? "No case found" : null}
              options={found.map((c) => ({
                value: c.id,
                label: (
                  <div className="lg-suggest">
                    <span className="lg-docket">{c.docketNo}</span>
                    <span className="lg-suggest__value">{c.company}</span>
                    {c.tcScheduled && <Tag bordered={false}>TC {showDay(c.tcScheduled)}</Tag>}
                    <div className="lg-suggest__sub">{c.address}</div>
                  </div>
                ),
              }))}
              style={{ width: "100%" }}
              popupMatchSelectWidth={600}
            >
              <Input prefix={<SearchOutlined />} placeholder="Docket number, company or address" />
            </AutoComplete>
          )}
        </div>
        <Space wrap size={12} style={{ width: "100%" }}>
          <div>
            <div className="lg-field__label">Day</div>
            <DatePicker value={date} onChange={setDate} format="ddd, MM/DD/YYYY" allowClear={false} disabledDate={(d) => d.day() === 0 || d.day() === 6} style={{ width: 200 }} />
          </div>
          <div>
            <div className="lg-field__label">Time</div>
            <Select showSearch allowClear value={time || undefined} onChange={(v) => setTime(v || "")} placeholder="Time" options={times.map((t) => ({ value: t, label: t, disabled: false }))} style={{ width: 130 }} optionRender={(o) => <span>{o.label}{sameDay.some((c) => c.tcTime === o.value) && <Text type="secondary" style={{ fontSize: 11 }}> · {sameDay.filter((c) => c.tcTime === o.value).length} booked</Text>}</span>} />
          </div>
          <div style={{ flex: 1, minWidth: 200 }}>
            <div className="lg-field__label">Presiding officer</div>
            <AutoComplete allowClear value={presiding} onChange={(v) => setPresiding(v || "")} options={officers.map((o) => ({ value: o }))} filterOption={(input, o) => String(o.value).toLowerCase().includes(input.toLowerCase())} style={{ width: "100%" }}>
              <Input placeholder="Legal (TC)" />
            </AutoComplete>
          </div>
        </Space>
        {officerBusy.length > 0 && <Alert type="error" showIcon message={`${presiding} already presides at ${time} that day: ${officerBusy.map((c) => c.docketNo).join(", ")}.`} />}
        {!officerBusy.length && sameSlot.length > 0 && <Alert type="warning" showIcon message={`${sameSlot.length} other conference(s) at ${time} that day: ${sameSlot.map((c) => `${c.docketNo}${c.tcPresiding ? ` (${c.tcPresiding})` : ""}`).join(", ")}.`} />}
        {sameDay.length > 0 && (
          <div>
            <div className="lg-field__label">Also that day ({sameDay.length})</div>
            <div className="lg-tc-sameday">
              {sameDay.slice(0, 8).map((c) => (
                <div key={c.id}>
                  <b>{c.tcTime || "—"}</b> {c.docketNo} · {c.company} {c.tcPresiding && <Text type="secondary">({c.tcPresiding})</Text>}
                </div>
              ))}
              {sameDay.length > 8 && <Text type="secondary">and {sameDay.length - 8} more</Text>}
            </div>
          </div>
        )}
        {picked && canSetStatus && (
          <Checkbox checked={setStatus} onChange={(e) => setSetStatus(e.target.checked)}>
            Set the case&rsquo;s status to {FOR_TC}
          </Checkbox>
        )}
      </Space>
    </Modal>
  );
}
