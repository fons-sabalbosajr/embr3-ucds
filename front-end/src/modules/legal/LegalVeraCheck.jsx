import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Alert, Button, Card, Col, Collapse, Empty, Popconfirm, Row, Segmented, Space, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { CheckOutlined, EditOutlined, ReloadOutlined, ToolOutlined, UndoOutlined } from "@ant-design/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { message } from "../../shared/feedback";
import { VeraFlame } from "../vera/VeraMark";
import { applyFixes, getCheck, runCheck, undoFixes } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import LegalCaseWindow from "./LegalCaseWindow";
import "./legal.css";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// VERA's check of a year's Legal Docket (3 Dec 2026; server
// modules/legal/services/check.js). Her fixes — coordinates with their N/E or
// the wrong way round, values spelled otherwise than the lists — applied by a
// person, all or some, each undoable. Below, what needs a person, by kind;
// Fix opens the case on the section she flagged, the fields marked, editing.
// ---------------------------------------------------------------------------

const SEVERITY = { high: { label: "Serious", color: "red" }, medium: { label: "To watch", color: "gold" }, low: { label: "Entry", color: "default" } };
const RULES = { "coord-suffix": "Coordinates with N/E", "coord-swap": "Coordinates swapped", spelling: "Spelling of the lists" };

export default function LegalVeraCheck() {
  const { year: y } = useParams();
  const year = Number(y);
  const { meta, field, can } = useLegalMeta();
  const queryClient = useQueryClient();
  const key = ["legal", "check", year];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => getCheck(year) });
  const report = data?.report || null;
  const [rule, setRule] = useState("all");
  const [selected, setSelected] = useState([]);
  const [fixing, setFixing] = useState(null);
  const [edited, setEdited] = useState(() => new Set());
  const setReport = (r) => queryClient.setQueryData(key, (old) => ({ ...old, report: r }));
  const refreshCases = () => queryClient.invalidateQueries({ queryKey: ["legal", "cases", year] });

  const run = useMutation({
    mutationFn: () => runCheck(year),
    onSuccess: (r) => {
      setReport(r);
      setSelected([]);
      setEdited(new Set());
      message.success(`VERA checked ${r.totals.cases.toLocaleString("en-US")} cases: ${r.totals.proposals} fix(es) proposed, ${r.totals.review} item(s) to review.`);
    },
    onError: (e) => message.error(e?.response?.data?.message || "The check could not be run."),
  });
  const apply = useMutation({
    mutationFn: (body) => applyFixes(year, body),
    onSuccess: (res) => {
      setReport(res.report);
      setSelected([]);
      refreshCases();
      message.success(`Applied ${res.applied} fix(es)${res.skipped ? `; ${res.skipped} left alone (the case changed since the check)` : ""}.`);
    },
    onError: (e) => message.error(e?.response?.data?.message || "The fixes could not be applied."),
  });
  const undo = useMutation({
    mutationFn: (ids) => undoFixes(year, ids),
    onSuccess: (res) => {
      setReport(res.report);
      refreshCases();
      message.success(`Undone: ${res.restored} value(s) put back.`);
    },
  });

  const proposals = useMemo(() => report?.proposals || [], [report]);
  const rows = proposals.filter((p) => rule === "all" || p.rule === rule);
  const pending = proposals.filter((p) => !p.applied);
  const busy = run.isPending || apply.isPending;

  const provinceLabel = (k) => meta?.provinces.find((p) => p.key === k)?.label || k;
  const fixColumns = [
    { key: "docketNo", dataIndex: "docketNo", title: "Docket", width: 170, render: (v) => <span className="lg-docket">{v}</span> },
    { key: "field", dataIndex: "field", title: "Field", width: 160, render: (v) => field?.[v]?.label || v },
    { key: "from", dataIndex: "from", title: "Now", render: (v, p) => <Text delete={p.applied} type={p.applied ? "secondary" : "danger"}>{v || "empty"}</Text> },
    { key: "to", dataIndex: "to", title: "Becomes", render: (v) => <Text style={{ color: "#389e0d", fontWeight: 500 }}>{v}</Text> },
    { key: "reason", dataIndex: "reason", title: "Why", width: 260, render: (v) => <Tag color="green">{v}</Tag> },
    {
      key: "state",
      title: "",
      width: 190,
      render: (_, p) =>
        p.applied ? (
          <Space direction="vertical" size={2}>
            <Text type="success" style={{ fontSize: 12 }}>
              <CheckOutlined /> {p.appliedBy} · {dayjs(p.appliedAt).format("MMM D, h:mm A")}
            </Text>
            {can("manage") && (
              <Button size="small" icon={<UndoOutlined />} loading={undo.isPending && undo.variables?.includes(p.id)} onClick={() => undo.mutate([p.id])}>
                Undo
              </Button>
            )}
          </Space>
        ) : (
          <Text type="secondary" style={{ fontSize: 12 }}>Waiting for you</Text>
        ),
    },
  ];
  const reviewColumns = [
    { key: "docketNo", dataIndex: "docketNo", title: "Docket", width: 170, render: (v) => <span className="lg-docket">{v || "—"}</span> },
    { key: "company", dataIndex: "company", title: "Company", width: "24%", ellipsis: true },
    { key: "province", dataIndex: "province", title: "Province", width: 110, render: provinceLabel },
    { key: "detail", dataIndex: "detail", title: "What VERA saw", render: (v, x) => <Space size={4} wrap><Tag color={SEVERITY[x.severity]?.color}>{SEVERITY[x.severity]?.label}</Tag><span>{v}</span></Space> },
    {
      key: "fix",
      title: "",
      width: 96,
      align: "center",
      render: (_, x) =>
        edited.has(`${x.id}|${x.detail}`) ? (
          <Tooltip title="Saved. Run the check again to confirm it is settled.">
            <Tag color="green" icon={<CheckOutlined />} style={{ marginInlineEnd: 0 }}>Edited</Tag>
          </Tooltip>
        ) : (
          <Tooltip title="Open the case on the section VERA flagged">
            <Button size="small" type="primary" ghost icon={<EditOutlined />} onClick={() => setFixing(x)}>
              Fix
            </Button>
          </Tooltip>
        ),
    },
  ];

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`VERA check — Legal Docket ${year}`}
        description="VERA reads every case: what she can put right herself, and what needs a person."
        actions={<VeraFlame size={28} label="VERA" />}
      />
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <Card
          size="small"
          loading={isLoading}
          title={
            <Space>
              <VeraFlame size={20} label="VERA" />
              <span>VERA&rsquo;s check of the docket</span>
              {report && <Text type="secondary" style={{ fontSize: 12 }}>checked {dayjs(report.at).format("MMM D, YYYY h:mm A")} by {report.by}</Text>}
            </Space>
          }
          extra={
            <Space wrap>
              {can("edit") && (
                <Button icon={<ReloadOutlined />} loading={run.isPending} disabled={busy && !run.isPending} onClick={() => run.mutate()}>
                  {report ? "Check again" : "Check the docket"}
                </Button>
              )}
              {can("manage") && (
                <Popconfirm title={`Apply all ${pending.length} fixes?`} description="Each changes one case, is written to its history, and can be undone here." okText="Apply all" disabled={!pending.length} onConfirm={() => apply.mutate({ all: true })}>
                  <Button type="primary" icon={<ToolOutlined />} disabled={!pending.length} loading={apply.isPending && apply.variables?.all}>
                    Let VERA fix them ({pending.length})
                  </Button>
                </Popconfirm>
              )}
            </Space>
          }
        >
          {!report ? (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="The docket has not been checked yet. VERA reads every case of the year in a few seconds." />
          ) : (
            <Space direction="vertical" size="middle" style={{ width: "100%" }}>
              <Row gutter={[16, 12]}>
                <Col xs={12} md={6}><Statistic title="Cases checked" value={report.totals.cases} /></Col>
                <Col xs={12} md={6}><Statistic title="Fixes waiting" value={pending.length} /></Col>
                <Col xs={12} md={6}><Statistic title="Fixes applied" value={proposals.length - pending.length} /></Col>
                <Col xs={12} md={6}><Statistic title="To review" value={report.totals.review} /></Col>
              </Row>
              {proposals.length > 0 && (
                <>
                  <Space wrap style={{ width: "100%", justifyContent: "space-between" }}>
                    <Segmented size="small" value={rule} onChange={setRule} options={[{ value: "all", label: "All" }, ...Object.entries(RULES).filter(([k]) => proposals.some((p) => p.rule === k)).map(([value, label]) => ({ value, label }))]} />
                    {can("manage") && (
                      <Popconfirm title={`Apply ${selected.length} fix(es)?`} okText="Apply" disabled={!selected.length} onConfirm={() => apply.mutate({ ids: selected })}>
                        <Button disabled={!selected.length} loading={apply.isPending && !apply.variables?.all}>
                          Apply selected ({selected.length})
                        </Button>
                      </Popconfirm>
                    )}
                  </Space>
                  <Table
                    size="small"
                    rowKey="id"
                    columns={fixColumns}
                    dataSource={rows}
                    rowSelection={can("manage") ? { selectedRowKeys: selected, onChange: setSelected, getCheckboxProps: (p) => ({ disabled: p.applied }) } : undefined}
                    pagination={{ defaultPageSize: 20, showSizeChanger: true, showTotal: (t) => `${t} fix(es)` }}
                    scroll={{ x: 1000 }}
                  />
                </>
              )}
            </Space>
          )}
        </Card>

        {report?.review?.some((g) => g.count) && (
          <Card size="small" title="For you to review" extra={<Text type="secondary" style={{ fontSize: 12 }}>VERA does not change these — press Fix to open the case where she saw it.</Text>}>
            <Collapse
              items={report.review
                .filter((g) => g.count)
                .map((g) => ({
                  key: g.key,
                  label: (
                    <Space>
                      <Text strong>{g.label}</Text>
                      <Tag color="orange">{g.count.toLocaleString("en-US")}</Tag>
                    </Space>
                  ),
                  children: (
                    <Space direction="vertical" style={{ width: "100%" }}>
                      <Paragraph type="secondary" style={{ margin: 0 }}>
                        {g.hint}
                        {g.count > g.samples.length ? ` The ${g.samples.length} most serious of ${g.count.toLocaleString("en-US")} are listed.` : ""}
                      </Paragraph>
                      <Table size="small" rowKey={(x, i) => `${x.id}-${i}`} columns={reviewColumns} dataSource={g.samples} pagination={{ pageSize: 10 }} tableLayout="fixed" />
                    </Space>
                  ),
                }))}
            />
          </Card>
        )}
        {report && !report.review?.some((g) => g.count) && !proposals.length && <Alert type="success" showIcon message="VERA found nothing to fix or review in this docket." />}
      </Space>

      <LegalCaseWindow
        year={year}
        caseId={fixing?.id || null}
        focus={fixing ? { section: fixing.section, fields: fixing.fields, detail: fixing.detail } : null}
        startEditing
        onClose={() => setFixing(null)}
        onSaved={() => {
          setEdited((s) => new Set(s).add(`${fixing.id}|${fixing.detail}`));
          refreshCases();
        }}
        onDeleted={() => setFixing(null)}
      />
    </div>
  );
}
