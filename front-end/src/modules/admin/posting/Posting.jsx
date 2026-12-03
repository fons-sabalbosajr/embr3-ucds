/* eslint-disable react/prop-types -- the application does not use PropTypes */
import { useMemo, useState } from "react";
import { Button, Card, Col, DatePicker, Drawer, Empty, Form, Input, Popconfirm, Row, Segmented, Select, Skeleton, Space, Switch, Tag, Tooltip, Typography } from "antd";
import {
  BellFilled,
  CalendarOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  ExclamationCircleFilled,
  EyeInvisibleOutlined,
  EyeOutlined,
  InfoCircleFilled,
  PlusOutlined,
  ReloadOutlined,
  SearchOutlined,
  SoundOutlined,
  UserOutlined,
  WarningFilled,
} from "@ant-design/icons";
import axios from "axios";
import dayjs from "dayjs";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { API_BASE_URL } from "../../../config/api";
import { message } from "../../../shared/feedback";
import "./posting.css";

const { Text, Title, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// Admin Settings › Post to Bulletin (redesigned 3 Dec 2026).
//
// The announcements on everyone's Bulletin (shared/components/bulletin), as
// cards: the kind, the subject and message, the date, who posted it, and a
// switch that takes it on or off the Bulletin. Written in a side panel with a
// live preview of the tile people will see. An announcement can be shown
// until a date, and can ask readers to acknowledge it.
//
// Replaces a table with two modals, one of which ("Edit") saved a new copy
// instead of changing the announcement; and a new announcement had no status,
// so the Bulletin (which shows only the live ones) never showed it.
// ---------------------------------------------------------------------------

const ax = axios.create({ baseURL: API_BASE_URL, withCredentials: true });
const KEY = ["admin", "postings"];

const KINDS = [
  { value: "announcement", label: "Announcement", icon: <BellFilled />, color: "#2f9e44", hint: "News for everyone" },
  { value: "information", label: "Information", icon: <InfoCircleFilled />, color: "#1c7ed6", hint: "Something to know" },
  { value: "warning", label: "Warning", icon: <WarningFilled />, color: "#f08c00", hint: "Take care" },
  { value: "alerts", label: "Alert", icon: <ExclamationCircleFilled />, color: "#e03131", hint: "Act now" },
];
const kindOf = (v) => KINDS.find((k) => k.value === v) || KINDS[0];

const expired = (p) => p.expiresAt && dayjs(p.expiresAt).isBefore(dayjs());
const scheduled = (p) => p.createdDate && dayjs(p.createdDate).isAfter(dayjs());
const live = (p) => (p.status || "active") === "active" && !expired(p);

function stateOf(p) {
  if ((p.status || "active") !== "active") return { key: "hidden", label: "Hidden", color: "default", icon: <EyeInvisibleOutlined /> };
  if (expired(p)) return { key: "expired", label: "Expired", color: "orange", icon: <ClockCircleOutlined /> };
  return { key: "live", label: "Live", color: "green", icon: <CheckCircleOutlined /> };
}

/** The tile as the Bulletin shows it, for the editor's preview and the cards. */
function Preview({ value }) {
  const kind = kindOf(value.iconType);
  return (
    <div className="pb-preview" style={{ "--pb-kind": kind.color }}>
      <span className="pb-preview__icon">{kind.icon}</span>
      <div className="pb-preview__body">
        <div className="pb-preview__title">{value.title?.trim() || "The subject of the announcement"}</div>
        <div className="pb-preview__text">{value.message?.trim() || "What people will read on the Bulletin."}</div>
        <div className="pb-preview__meta">
          <Tag color="gold" bordered={false}>Announcement</Tag>
          <span>{(value.date ? dayjs(value.date) : dayjs()).format("MMM D, YYYY")}</span>
          {value.acknowledgement && <Tag bordered={false} color="purple">Acknowledge</Tag>}
        </div>
      </div>
    </div>
  );
}

function Editor({ open, posting, onClose }) {
  const [form] = Form.useForm();
  const queryClient = useQueryClient();
  const values = Form.useWatch([], form) || {};
  const editing = Boolean(posting?._id);
  const save = useMutation({
    mutationFn: (body) => (editing ? ax.put(`/api/postings/${posting._id}`, body) : ax.post("/api/posting", body)).then((r) => r.data),
    onSuccess: (r) => {
      message.success(r?.message || "Saved.");
      queryClient.invalidateQueries({ queryKey: KEY });
      queryClient.invalidateQueries({ queryKey: ["bulletin"] });
      onClose();
    },
    onError: (e) => message.error(e?.response?.data?.message || e?.response?.data?.error || "The announcement could not be saved."),
  });
  const submit = (v) =>
    save.mutate({
      title: v.title,
      message: v.message,
      iconType: v.iconType,
      acknowledgement: Boolean(v.acknowledgement),
      status: v.live ? "active" : "inactive",
      date: v.date ? v.date.toISOString() : undefined,
      expiresAt: v.expiresAt ? v.expiresAt.endOf("day").toISOString() : null,
    });

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="min(980px, 100vw)"
      destroyOnHidden
      className="pb-drawer"
      title={
        <Space>
          <SoundOutlined />
          {editing ? "Edit announcement" : "New announcement"}
        </Space>
      }
      afterOpenChange={(o) => {
        if (!o) return;
        form.setFieldsValue({
          title: posting?.title || "",
          message: posting?.message || "",
          iconType: posting?.iconType || "announcement",
          acknowledgement: Boolean(posting?.acknowledgement),
          live: posting ? (posting.status || "active") === "active" : true,
          date: posting?.createdDate ? dayjs(posting.createdDate) : dayjs(),
          expiresAt: posting?.expiresAt ? dayjs(posting.expiresAt) : null,
        });
      }}
      extra={
        <Space>
          <Button onClick={onClose}>Cancel</Button>
          <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>
            {editing ? "Save changes" : values.live === false ? "Save hidden" : "Post to the Bulletin"}
          </Button>
        </Space>
      }
    >
      <Row gutter={[24, 16]}>
        <Col xs={24} lg={14}>
          <Form form={form} layout="vertical" onFinish={submit} requiredMark="optional">
            <Form.Item name="iconType" label="Kind">
              <KindPicker />
            </Form.Item>
            <Form.Item name="title" label="Subject" rules={[{ required: true, whitespace: true, message: "Give it a subject." }]}>
              <Input placeholder="e.g. System maintenance on Saturday" maxLength={200} showCount />
            </Form.Item>
            <Form.Item name="message" label="Message" rules={[{ required: true, whitespace: true, message: "Write the message." }]}>
              <Input.TextArea placeholder="What everyone should know. New lines are kept." autoSize={{ minRows: 6, maxRows: 14 }} maxLength={5000} showCount />
            </Form.Item>
            <Row gutter={12}>
              <Col xs={24} sm={12}>
                <Form.Item name="date" label="Date shown" rules={[{ required: true, message: "Choose a date." }]}>
                  <DatePicker style={{ width: "100%" }} format="MMM D, YYYY" allowClear={false} />
                </Form.Item>
              </Col>
              <Col xs={24} sm={12}>
                <Form.Item name="expiresAt" label="Show until" extra="Leave empty to keep it up until you hide it.">
                  <DatePicker style={{ width: "100%" }} format="MMM D, YYYY" disabledDate={(d) => d.isBefore(dayjs(), "day")} placeholder="No end date" />
                </Form.Item>
              </Col>
            </Row>
            <div className="pb-switches">
              <Form.Item name="live" valuePropName="checked" noStyle>
                <Switch />
              </Form.Item>
              <div>
                <Text strong>On the Bulletin</Text>
                <div><Text type="secondary" style={{ fontSize: 12 }}>Off keeps it here, hidden from everyone.</Text></div>
              </div>
            </div>
            <div className="pb-switches">
              <Form.Item name="acknowledgement" valuePropName="checked" noStyle>
                <Switch />
              </Form.Item>
              <div>
                <Text strong>Ask readers to acknowledge it</Text>
                <div><Text type="secondary" style={{ fontSize: 12 }}>For notices people must confirm they have read.</Text></div>
              </div>
            </div>
          </Form>
        </Col>
        <Col xs={24} lg={10}>
          <div className="pb-preview-wrap">
            <Text type="secondary" className="pb-label"><EyeOutlined /> Preview on the Bulletin</Text>
            <Preview value={values} />
            <Paragraph type="secondary" style={{ fontSize: 12, marginTop: 12, marginBottom: 0 }}>
              People open the tile to read the whole message. {values.live === false ? "Hidden: no one sees it until it is switched on." : values.expiresAt ? `It leaves the Bulletin after ${dayjs(values.expiresAt).format("MMM D, YYYY")}.` : "It stays until it is hidden or deleted."}
            </Paragraph>
          </div>
        </Col>
      </Row>
    </Drawer>
  );
}

function KindPicker({ value, onChange }) {
  return (
    <div className="pb-kinds" role="radiogroup">
      {KINDS.map((k) => (
        <button
          key={k.value}
          type="button"
          role="radio"
          aria-checked={value === k.value}
          className={`pb-kind${value === k.value ? " is-on" : ""}`}
          style={{ "--pb-kind": k.color }}
          onClick={() => onChange?.(k.value)}
        >
          <span className="pb-kind__icon">{k.icon}</span>
          <span className="pb-kind__label">{k.label}</span>
          <span className="pb-kind__hint">{k.hint}</span>
        </button>
      ))}
    </div>
  );
}

function PostingCard({ p, onEdit }) {
  const queryClient = useQueryClient();
  const kind = kindOf(p.iconType);
  const state = stateOf(p);
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: KEY });
    queryClient.invalidateQueries({ queryKey: ["bulletin"] });
  };
  const toggle = useMutation({
    mutationFn: (on) => ax.put(`/api/postings/${p._id}`, { status: on ? "active" : "inactive" }),
    onSuccess: (_, on) => {
      message.success(on ? "It is on the Bulletin." : "Hidden from the Bulletin.");
      refresh();
    },
    onError: (e) => message.error(e?.response?.data?.message || "It could not be switched."),
  });
  const remove = useMutation({
    mutationFn: () => ax.delete(`/api/postings/${p._id}`),
    onSuccess: () => {
      message.success("Announcement deleted.");
      refresh();
    },
    onError: (e) => message.error(e?.response?.data?.message || "It could not be deleted."),
  });
  return (
    <Card size="small" className={`pb-card is-${state.key}`} style={{ "--pb-kind": kind.color }} hoverable onDoubleClick={() => onEdit(p)}>
      <div className="pb-card__head">
        <span className="pb-card__icon">{kind.icon}</span>
        <div className="pb-card__titles">
          <Text strong className="pb-card__title" ellipsis={{ tooltip: p.title }}>{p.title || "(no subject)"}</Text>
          <Space size={4} wrap>
            <Tag bordered={false} style={{ color: kind.color, background: `color-mix(in srgb, ${kind.color} 12%, transparent)` }}>{kind.label}</Tag>
            <Tag bordered={false} color={state.color} icon={state.icon}>{state.label}</Tag>
            {scheduled(p) && <Tag bordered={false} color="blue">Dated ahead</Tag>}
            {p.acknowledgement && <Tag bordered={false} color="purple">Acknowledge</Tag>}
          </Space>
        </div>
        <Tooltip title={live(p) ? "On the Bulletin — switch off to hide it" : (p.status || "active") === "active" ? "Past its show-until date" : "Hidden — switch on to post it"}>
          <Switch size="small" checked={(p.status || "active") === "active"} loading={toggle.isPending} onChange={(on) => toggle.mutate(on)} />
        </Tooltip>
      </div>
      <Paragraph className="pb-card__message" ellipsis={{ rows: 4, expandable: "collapsible", symbol: (ex) => (ex ? "less" : "more") }}>
        {p.message}
      </Paragraph>
      <div className="pb-card__foot">
        <Space size={12} wrap className="pb-card__meta">
          <span><CalendarOutlined /> {p.createdDate ? dayjs(p.createdDate).format("MMM D, YYYY") : "—"}</span>
          {p.expiresAt && <span><ClockCircleOutlined /> until {dayjs(p.expiresAt).format("MMM D, YYYY")}</span>}
          {p.postedBy && <span><UserOutlined /> {p.postedBy}</span>}
        </Space>
        <Space size={2}>
          <Tooltip title="Edit">
            <Button type="text" size="small" icon={<EditOutlined />} onClick={() => onEdit(p)} aria-label="Edit" />
          </Tooltip>
          <Popconfirm title="Delete this announcement?" description="It leaves the Bulletin for good." okText="Delete" okButtonProps={{ danger: true }} onConfirm={() => remove.mutateAsync().catch(() => {})}>
            <Tooltip title="Delete">
              <Button type="text" size="small" danger icon={<DeleteOutlined />} loading={remove.isPending} aria-label="Delete" />
            </Tooltip>
          </Popconfirm>
        </Space>
      </div>
    </Card>
  );
}

export default function Posting() {
  const { data: postings = [], isLoading, isFetching, refetch } = useQuery({ queryKey: KEY, queryFn: () => ax.get("/api/postings").then((r) => (Array.isArray(r.data) ? r.data : [])) });
  const [filter, setFilter] = useState("all");
  const [kind, setKind] = useState(null);
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("newest");
  const [editing, setEditing] = useState(null); // null closed, {} new, posting to edit

  const counts = useMemo(() => {
    const c = { all: postings.length, live: 0, hidden: 0, expired: 0, ack: 0 };
    for (const p of postings) {
      c[stateOf(p).key] += 1;
      if (p.acknowledgement) c.ack += 1;
    }
    return c;
  }, [postings]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return postings
      .filter((p) => filter === "all" || stateOf(p).key === filter)
      .filter((p) => !kind || (p.iconType || "announcement") === kind)
      .filter((p) => !needle || `${p.title} ${p.message} ${p.postedBy || ""}`.toLowerCase().includes(needle))
      .sort((a, b) => {
        if (sort === "title") return String(a.title || "").localeCompare(String(b.title || ""));
        const d = new Date(b.createdDate || 0) - new Date(a.createdDate || 0);
        return sort === "oldest" ? -d : d;
      });
  }, [postings, filter, kind, q, sort]);

  const stat = (label, value, icon, tone) => (
    <div className={`pb-stat pb-stat--${tone}`}>
      <span className="pb-stat__icon">{icon}</span>
      <div>
        <div className="pb-stat__value">{value}</div>
        <div className="pb-stat__label">{label}</div>
      </div>
    </div>
  );

  return (
    <div className="pb-page">
      <div className="pb-header">
        <div>
          <Title level={3} style={{ margin: 0 }}>Post to Bulletin</Title>
          <Text type="secondary">Announcements on everyone&rsquo;s Bulletin. Switch one off to hide it; give it an end date to let it go by itself.</Text>
        </div>
        <Space>
          <Tooltip title="Read again">
            <Button icon={<ReloadOutlined />} loading={isFetching} onClick={() => refetch()} aria-label="Read again" />
          </Tooltip>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>
            New announcement
          </Button>
        </Space>
      </div>

      <div className="pb-stats">
        {stat("On the Bulletin", counts.live, <CheckCircleOutlined />, "live")}
        {stat("Hidden", counts.hidden, <EyeInvisibleOutlined />, "hidden")}
        {stat("Expired", counts.expired, <ClockCircleOutlined />, "expired")}
        {stat("Ask to acknowledge", counts.ack, <BellFilled />, "ack")}
      </div>

      <div className="pb-toolbar">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: "all", label: `All ${counts.all}` },
            { value: "live", label: `Live ${counts.live}` },
            { value: "hidden", label: `Hidden ${counts.hidden}` },
            { value: "expired", label: `Expired ${counts.expired}` },
          ]}
        />
        <Space wrap>
          <Select allowClear placeholder="Any kind" value={kind} onChange={setKind} style={{ width: 160 }} options={KINDS.map((k) => ({ value: k.value, label: <Space size={6}><span style={{ color: k.color }}>{k.icon}</span>{k.label}</Space> }))} />
          <Select value={sort} onChange={setSort} style={{ width: 140 }} options={[{ value: "newest", label: "Newest first" }, { value: "oldest", label: "Oldest first" }, { value: "title", label: "By subject" }]} />
          <Input allowClear prefix={<SearchOutlined />} placeholder="Search announcements" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
        </Space>
      </div>

      {isLoading ? (
        <Row gutter={[14, 14]}>
          {[0, 1, 2].map((i) => (
            <Col key={i} xs={24} md={12} xxl={8}>
              <Card size="small"><Skeleton active paragraph={{ rows: 3 }} /></Card>
            </Col>
          ))}
        </Row>
      ) : shown.length ? (
        <Row gutter={[14, 14]}>
          {shown.map((p) => (
            <Col key={p._id} xs={24} md={12} xxl={8}>
              <PostingCard p={p} onEdit={setEditing} />
            </Col>
          ))}
        </Row>
      ) : (
        <Card className="pb-empty">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={postings.length ? "No announcement matches." : "Nothing on the Bulletin yet."}
          >
            {!postings.length && (
              <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({})}>
                Write the first announcement
              </Button>
            )}
          </Empty>
        </Card>
      )}

      <Editor open={editing !== null} posting={editing?._id ? editing : null} onClose={() => setEditing(null)} />
    </div>
  );
}
