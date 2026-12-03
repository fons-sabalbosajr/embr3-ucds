import { useEffect, useRef, useState } from "react";
import { AutoComplete, Button, Input, Modal, Space, Tag, Tooltip, Typography } from "antd";
import { BellOutlined } from "@ant-design/icons";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import dayjs from "dayjs";
import { message, notification } from "../../shared/feedback";
import { setOfficerName, tcSchedule } from "./legalService";
import { LEGAL_META_KEY, useLegalMetaCore } from "./legalMetaCore";

// ---------------------------------------------------------------------------
// The technical conference that is now (3 Dec 2026).
//
// A conference is "now" from its time until an hour after (TC_MINUTES), and
// "soon" in the ten minutes before (SOON_MINUTES). The TC schedule shows a
// conference now with a moving gradient and a banner; wherever a legal user
// is in the app, the alarm (<TcAlarm />, mounted with the Legal Docket's
// menu) tells them as a conference is about to start and as it starts —
// a notice that stays until closed, and a chime unless they muted it —
// for the conferences they preside over only (presides(): the name they set
// as their officer name, else their account name). Each conference alarms
// once per stage per browser session.
// ---------------------------------------------------------------------------

export const TC_MINUTES = 60;
export const SOON_MINUTES = 10;
const SOUND_KEY = "legal-tc-sound";
const FIRED_KEY = "legal-tc-fired";

/** "9:30 AM" as minutes after midnight; null when there is no time. */
export function minutesOf(t) {
  const m = /^(\d{1,2}):(\d{2})\s*(AM|PM)?/i.exec(String(t || "").trim());
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if ((m[3] || "").toUpperCase() === "PM") h += 12;
  if (!m[3] && Number(m[1]) >= 13) h = Number(m[1]);
  return h * 60 + Number(m[2]);
}

/** "now", "soon" or null for a conference, at `now` (a dayjs). Not yet held: an actual date ends it. */
export function tcStateOf(row, now = dayjs()) {
  if (!row?.tcScheduled || row.tcScheduled !== now.format("YYYY-MM-DD")) return null;
  if (row.tcActual && row.tcActual !== row.tcScheduled) return null;
  const start = minutesOf(row.tcTime);
  if (start == null) return null;
  const at = now.hour() * 60 + now.minute();
  if (at >= start && at < start + TC_MINUTES) return "now";
  if (at >= start - SOON_MINUTES && at < start) return "soon";
  return null;
}

// ── Whose conference it is ────────────────────────────────────────────────────

const TITLES = /\b(ms|mr|mrs|miss|atty|attorney|engr|dr|chief|hon|director|rd)\b\.?/g;
/** A name as compared: no accents, titles or punctuation; its words of two letters or more. */
export const nameWords = (s) =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(TITLES, " ")
    .replace(/[^a-z ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 1);

/**
 * Whether the conference's presiding officer is the legal user: every word of
 * the officer's name is in one of the user's names ("Janice Guillermo" for the
 * account "Janice M. Guillermo"; "Chief, Mary Grace Agravante" for "Mary Grace
 * Agravante"). `mine`: the names the user goes by.
 */
export function presides(officer, mine = []) {
  const words = nameWords(officer);
  if (words.length < 2) return false;
  return mine.some((n) => {
    const own = new Set(nameWords(n));
    return own.size >= 2 && words.every((w) => own.has(w));
  });
}

/** The names the legal user presides under: the one they set, then their account's. */
export const myOfficerNames = (meta) => [meta?.me?.officerName, meta?.me?.name].filter(Boolean);

/** The time, ticking every `ms` (so a conference turns "now" without a reload). */
export function useNow(ms = 20000) {
  const [now, setNow] = useState(() => dayjs());
  useEffect(() => {
    const t = setInterval(() => setNow(dayjs()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

export const soundOn = () => localStorage.getItem(SOUND_KEY) !== "off";
export const setSound = (on) => localStorage.setItem(SOUND_KEY, on ? "on" : "off");

/** A short chime: two rising tones (three for a conference starting). */
export function chime(times = 2) {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    [660, 880, 1046].slice(0, times).forEach((freq, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      const at = ctx.currentTime + i * 0.28;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.25, at + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.25);
      o.connect(g).connect(ctx.destination);
      o.start(at);
      o.stop(at + 0.27);
    });
    setTimeout(() => ctx.close(), 1500);
  } catch {
    // No sound where the browser refuses it; the notice still shows.
  }
}

const firedSet = () => {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(FIRED_KEY) || "[]"));
  } catch {
    return new Set();
  }
};

/**
 * The alarm, wherever a legal user is: today's conferences of every year
 * container, checked every 20 seconds, a notice as each is about to start
 * and as it starts.
 */
export function TcAlarm({ enabled = true }) {
  const { meta } = useLegalMetaCore({ enabled });
  const today = dayjs().format("YYYY-MM-DD");
  const years = (meta?.years || []).map((y) => y.year);
  const lists = useQueries({
    queries: years.map((y) => ({ queryKey: ["legal", "tc-today", y, today], queryFn: () => tcSchedule(y, { from: today, to: today }), enabled: Boolean(enabled && meta), refetchInterval: 5 * 60 * 1000, staleTime: 60 * 1000 })),
  });
  const now = useNow(20000);
  const navigate = useNavigate();
  const fired = useRef(firedSet());
  // Each conference with the year container it belongs to, for its schedule's address.
  // Only the conferences this user presides over.
  const mine = myOfficerNames(meta);
  const rows = lists.flatMap((q, i) => (q.data || []).map((r) => ({ ...r, year: years[i] }))).filter((r) => presides(r.tcPresiding, mine));

  useEffect(() => {
    if (!enabled) return;
    for (const r of rows) {
      const state = tcStateOf(r, now);
      if (!state) continue;
      const id = `${today}|${r.id}|${state}`;
      if (fired.current.has(id)) continue;
      fired.current.add(id);
      sessionStorage.setItem(FIRED_KEY, JSON.stringify([...fired.current].filter((x) => x.startsWith(today))));
      const where = `/e-universe/legal/${r.year}/tc`;
      notification[state === "now" ? "warning" : "info"]({
        key: id,
        duration: state === "now" ? 0 : 20,
        className: state === "now" ? "lg-tc-alarm is-now" : "lg-tc-alarm",
        message: state === "now" ? `Technical conference now — ${r.tcTime}` : `Technical conference at ${r.tcTime}, in ${minutesOf(r.tcTime) - (now.hour() * 60 + now.minute())} min`,
        description: (
          <Space direction="vertical" size={4}>
            <span>
              <b>{r.company}</b> · {r.docketNo}
            </span>
            {r.tcPresiding && <span>Legal (TC): {r.tcPresiding}</span>}
            <Button size="small" type="primary" onClick={() => { navigate(where); notification.destroy(id); }}>
              Open the TC schedule
            </Button>
          </Space>
        ),
      });
      if (soundOn()) chime(state === "now" ? 3 : 2);
    }
  }, [now, rows, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}

/**
 * Whose conferences ring: the legal user's officer name (or their account's),
 * changed here — chosen from the officers who preside, or "my account name".
 */
export function OfficerChip({ officers = [] }) {
  const { meta } = useLegalMetaCore();
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const set = meta?.me?.officerName || "";
  const shown = set || meta?.me?.name || "your account name";
  const save = async (name) => {
    try {
      const saved = await setOfficerName(name);
      queryClient.setQueryData(LEGAL_META_KEY, (old) => (old ? { ...old, me: { ...old.me, officerName: saved } } : old));
      message.success(saved ? `The alarm rings for conferences presided by ${saved}.` : "The alarm rings for conferences under your account name.");
      setOpen(false);
    } catch (e) {
      message.error(e?.response?.data?.message || "The name could not be saved.");
    }
  };
  return (
    <>
      <Tooltip title="The alarm rings only for the conferences you preside over. Click to say which presiding officer you are.">
        <Tag icon={<BellOutlined />} color="purple" style={{ cursor: "pointer", marginInlineEnd: 0 }} onClick={() => { setValue(set); setOpen(true); }}>
          Alarms for: {shown}
        </Tag>
      </Tooltip>
      <Modal className="lg-modal" open={open} title="Which presiding officer are you?" okText="Save" onOk={() => save(value)} onCancel={() => setOpen(false)} destroyOnHidden>
        <Space direction="vertical" style={{ width: "100%" }}>
          <Typography.Text type="secondary">The TC alarm rings for the conferences whose presiding officer is you. Leave it empty to match your account name ({meta?.me?.name || "not set"}).</Typography.Text>
          <AutoComplete allowClear value={value} onChange={(v) => setValue(v || "")} options={[...new Set(officers)].sort().map((o) => ({ value: o }))} filterOption={(input, o) => String(o.value).toLowerCase().includes(input.toLowerCase())} style={{ width: "100%" }}>
            <Input placeholder="As the schedule writes your name, e.g. Janice Guillermo" />
          </AutoComplete>
        </Space>
      </Modal>
    </>
  );
}
