import { useState } from "react";
import { Button, Card, Input, Modal, Progress, Skeleton, Space, Table, Typography } from "antd";
import { ExpandOutlined, SearchOutlined } from "@ant-design/icons";
import { MonthStack } from "./charts";

const { Text } = Typography;
const fmt = (n) => new Intl.NumberFormat().format(n ?? 0);

// ---------------------------------------------------------------------------
// A dashboard chart in a card, with "See more": the same chart larger, with
// everything the card leaves out (the kinds folded into "Other", the years
// before the last twelve, the project types past the top ten), and a table
// of the figures underneath — sortable, with each row's share of the whole.
//
//   render(full)  draws the chart; `full` is true in the dialog
//   rows          [{ label, count }] for the table (or `columns` + `rows`
//                 for a table of another shape)
// ---------------------------------------------------------------------------

// The figures under the chart in "See more" (2 Dec 2026): ranked, the share
// drawn as a bar beside its percentage, searchable once there are more than
// ten, and paged ten at a time (more on request). The total row counts every
// row, not just the page on show.
const PAGE_SIZES = [10, 20, 50, 100];

function FiguresTable({ rows, columns, labelTitle, countTitle, whole }) {
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const textOf = (r) => Object.values(r).filter((v) => typeof v === "string" || typeof v === "number").join(" ").toLowerCase();
  const shown = q.trim() ? rows.filter((r) => textOf(r).includes(q.trim().toLowerCase())) : rows;
  // Ranks follow the count, whatever page or search is on show.
  const rankOf = new Map([...rows].sort((a, b) => (b.count || 0) - (a.count || 0)).map((r, i) => [r, i + 1]));
  const tableColumns = columns || [
    { title: "#", key: "rank", width: 56, align: "right", render: (_, r) => <Text type="secondary">{rankOf.get(r)}</Text> },
    { title: labelTitle, dataIndex: "label", key: "label", sorter: (a, b) => String(a.label || "").localeCompare(String(b.label || "")), render: (v) => (v ? <Text strong>{v}</Text> : <Text type="secondary">Unknown</Text>) },
    { title: countTitle, dataIndex: "count", key: "count", width: 140, align: "right", sorter: (a, b) => a.count - b.count, defaultSortOrder: "descend", render: (v) => <Text style={{ fontVariantNumeric: "tabular-nums" }}>{fmt(v)}</Text> },
    {
      title: "Share",
      key: "share",
      width: 220,
      sorter: (a, b) => a.count - b.count,
      render: (_, r) => {
        const pct = whole ? (r.count / whole) * 100 : 0;
        return (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <Progress percent={pct} showInfo={false} size="small" strokeColor="var(--ant-color-primary, #1677ff)" style={{ flex: 1, margin: 0 }} />
            <Text type="secondary" style={{ width: 48, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{whole ? `${pct.toFixed(1)}%` : "—"}</Text>
          </div>
        );
      },
    },
  ];
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 8, flexWrap: "wrap" }}>
        <Text type="secondary">
          {fmt(shown.length)} {shown.length === 1 ? "row" : "rows"}
          {q ? ` matching “${q}”` : ""}
        </Text>
        {rows.length > 10 && (
          <Input
            allowClear
            size="small"
            prefix={<SearchOutlined />}
            placeholder="Search"
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
            style={{ width: 220 }}
          />
        )}
      </div>
      <Table
        size="middle"
        rowKey={(r, i) => r.key ?? r.label ?? i}
        columns={tableColumns}
        dataSource={shown}
        pagination={{
          current: page,
          pageSize,
          total: shown.length,
          showSizeChanger: true,
          pageSizeOptions: PAGE_SIZES,
          showTotal: (t, range) => `${range[0]}–${range[1]} of ${fmt(t)}`,
          onChange: (p, s) => {
            setPage(s !== pageSize ? 1 : p);
            setPageSize(s);
          },
        }}
        scroll={{ x: "max-content" }}
        summary={
          columns
            ? undefined
            : () => (
                <Table.Summary fixed>
                  <Table.Summary.Row style={{ background: "var(--ant-color-fill-quaternary, rgba(0,0,0,0.02))" }}>
                    <Table.Summary.Cell index={0} />
                    <Table.Summary.Cell index={1}><Text strong>Total</Text></Table.Summary.Cell>
                    <Table.Summary.Cell index={2} align="right"><Text strong>{fmt(whole)}</Text></Table.Summary.Cell>
                    <Table.Summary.Cell index={3}><Text type="secondary">100%</Text></Table.Summary.Cell>
                  </Table.Summary.Row>
                </Table.Summary>
              )
        }
      />
    </div>
  );
}

const ChartCard = ({ title, extra, loading, render, rows = [], columns, labelTitle = "Label", countTitle = "Documents", total }) => {
  const [open, setOpen] = useState(false);
  const whole = total ?? rows.reduce((s, r) => s + (r.count || 0), 0);
  return (
    <>
      <Card
        title={title}
        size="small"
        style={{ height: "100%" }}
        extra={
          <Space size={8}>
            {extra}
            <Button type="link" size="small" icon={<ExpandOutlined />} onClick={() => setOpen(true)} disabled={loading} style={{ paddingInline: 0 }}>
              See more
            </Button>
          </Space>
        }
      >
        {loading ? <Skeleton active /> : render(false)}
      </Card>
      <Modal open={open} onCancel={() => setOpen(false)} footer={null} width="min(1100px, 96vw)" style={{ top: 24 }} title={title} destroyOnHidden>
        <Space direction="vertical" size={16} style={{ width: "100%" }}>
          {/* Drawn only when open and loaded: the children are built even
              while the dialog is shut, and the dashboard's data is not there
              yet while it loads ("cannot read byProjectType of undefined"). */}
          {open && !loading && render(true)}
          {open && <FiguresTable rows={rows} columns={columns} labelTitle={labelTitle} countTitle={countTitle} whole={whole} />}
        </Space>
      </Modal>
    </>
  );
};

/** Uploads per month, stacked by kind — its table a month per row and a column per kind. */
export const MonthStackCard = ({ title, extra, loading, months = [], kinds = [], dark, name }) => {
  const present = kinds.filter((k) => months.some((m) => (m.kinds?.[k.code] || 0) > 0));
  const listed = new Set(present.map((k) => k.code));
  const label = (m) => new Date(`${m}-01T00:00:00`).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const rows = months.map((m) => {
    const other = Object.entries(m.kinds || {}).filter(([c]) => !listed.has(c)).reduce((s, [, n]) => s + n, 0);
    return { key: m.month, month: label(m.month), total: m.total || 0, other, ...Object.fromEntries(present.map((k) => [k.code, m.kinds?.[k.code] || 0])) };
  });
  const hasOther = rows.some((r) => r.other);
  const columns = [
    { title: "Month", dataIndex: "month", key: "month", fixed: "left" },
    ...present.map((k) => ({ title: k.label, dataIndex: k.code, key: k.code, align: "right", render: fmt })),
    ...(hasOther ? [{ title: "Other", dataIndex: "other", key: "other", align: "right", render: fmt }] : []),
    { title: "Total", dataIndex: "total", key: "total", align: "right", render: (v) => <Text strong>{fmt(v)}</Text> },
  ];
  return (
    <ChartCard
      title={title}
      extra={extra}
      loading={loading}
      columns={columns}
      rows={rows}
      render={(full) => <MonthStack months={months} kinds={kinds} dark={dark} name={name} height={full ? 380 : undefined} />}
    />
  );
};

export default ChartCard;
