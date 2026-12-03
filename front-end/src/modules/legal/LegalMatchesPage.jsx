import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { Alert, Button, Card, Checkbox, Col, Input, Popconfirm, Row, Segmented, Space, Statistic, Table, Tag, Tooltip, Typography } from "antd";
import { CheckOutlined, CloseOutlined, LinkOutlined, ReloadOutlined, SearchOutlined } from "@ant-design/icons";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { message } from "../../shared/feedback";
import { decideMatch, listMatches, scanMatches } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import LegalCaseWindow from "./LegalCaseWindow";
import { BASIS, FirmLine } from "./RegisterLink";
import "./legal.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Register matches (3 Dec 2026): the Legal Docket's cases matched with the
// Universe Central DB's establishments, each a request for a legal user's
// approval (server matchService.js). Run the matching, then approve the right
// establishment for each case — singly, or the certain ones together — or
// reject it. Approved, the case is linked (its empty details filled from the
// register) and the establishment's record in the Universe Central DB shows
// the case. A row opens the case.
// ---------------------------------------------------------------------------

const STATUS = {
  pending: { label: "Waiting for approval", color: "orange" },
  approved: { label: "Approved", color: "green" },
  rejected: { label: "Rejected", color: "default" },
  superseded: { label: "Another was approved", color: "default" },
};

export default function LegalMatchesPage() {
  const { year: y } = useParams();
  const year = Number(y);
  const { meta, can } = useLegalMeta();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("pending");
  const [basis, setBasis] = useState("all");
  const [q, setQ] = useState("");
  const [fill, setFill] = useState(true);
  const [selected, setSelected] = useState([]);
  const [openId, setOpenId] = useState(null);
  const key = ["legal", "matches", year, status];
  const { data, isLoading, refetch, isFetching } = useQuery({ queryKey: key, queryFn: () => listMatches(year, { status }) });
  const items = data?.items || [];
  const counts = data?.counts || {};
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["legal", "matches", year] });
    queryClient.invalidateQueries({ queryKey: ["legal", "meta"] });
    queryClient.invalidateQueries({ queryKey: ["legal", "cases", year] });
  };

  const scan = useMutation({
    mutationFn: () => scanMatches(year),
    onSuccess: (r) => {
      refresh();
      message.success(`Matched ${r.cases.toLocaleString("en-US")} unlinked cases with the register: ${r.created.toLocaleString("en-US")} new request(s); ${r.pending.toLocaleString("en-US")} waiting for approval.`);
    },
    onError: (e) => message.error(e?.response?.data?.message || "The matching could not be run."),
  });
  const decide = useMutation({
    mutationFn: async ({ ids, decision }) => {
      let done = 0;
      for (const id of ids) {
        await decideMatch(year, id, decision, fill);
        done += 1;
      }
      return { done, decision };
    },
    onSuccess: ({ done, decision }) => {
      setSelected([]);
      refresh();
      message.success(decision === "approved" ? `${done} case(s) linked to their establishment.` : `${done} request(s) rejected; they will not be proposed again.`);
    },
    onError: (e) => {
      refresh();
      message.error(e?.response?.data?.message || "Some decisions could not be saved.");
    },
  });

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items.filter((m) => (basis === "all" || m.basis === basis) && (!s || `${m.case?.docketNo} ${m.case?.company} ${m.firm?.serial} ${m.firm?.title} ${m.firm?.name}`.toLowerCase().includes(s)));
  }, [items, basis, q]);
  // One request per case may be approved: the certain ones (score 90 and up) with no rival for their case.
  const certain = shown.filter((m) => m.status === "pending" && m.score >= 90 && shown.filter((x) => x.caseId === m.caseId && x.status === "pending").length === 1);
  const editable = can?.("edit");

  const columns = [
    {
      key: "case",
      title: "Case (Legal Docket)",
      width: 320,
      render: (_, m) => (
        <div className="lg-firm-line">
          <div>
            <span className="lg-docket is-strong">{m.case?.docketNo}</span> <Tag bordered={false}>{meta?.provinces.find((p) => p.key === m.case?.province)?.label}</Tag>
          </div>
          <Text strong>{m.case?.company}</Text>
          <div className="lg-firm-sub">{[m.case?.address || m.case?.municipality, m.case?.iisNo && `IIS ${m.case.iisNo}`].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    { key: "firm", title: "Establishment (Universe Central DB)", width: 340, render: (_, m) => <FirmLine firm={m.firm} /> },
    {
      key: "why",
      title: "Why",
      width: 260,
      sorter: (a, b) => a.score - b.score,
      render: (_, m) => (
        <Space direction="vertical" size={2}>
          <Space size={4}>
            <Tag color={BASIS[m.basis]?.color}>{BASIS[m.basis]?.label || m.basis}</Tag>
            <Tooltip title="How sure the matching is: 100 certain, 55 possible">
              <Text type="secondary" style={{ fontSize: 12 }}>{m.score}</Text>
            </Tooltip>
          </Space>
          <Text type="secondary" style={{ fontSize: 12 }}>{m.reason}</Text>
        </Space>
      ),
    },
    {
      key: "state",
      title: "",
      width: 190,
      render: (_, m) =>
        m.status === "pending" ? (
          editable ? (
            <Space>
              <Button size="small" type="primary" icon={<CheckOutlined />} loading={decide.isPending && decide.variables?.ids?.includes(m.id)} onClick={() => decide.mutate({ ids: [m.id], decision: "approved" })}>
                Approve
              </Button>
              <Tooltip title="Not this establishment">
                <Button size="small" icon={<CloseOutlined />} onClick={() => decide.mutate({ ids: [m.id], decision: "rejected" })} />
              </Tooltip>
            </Space>
          ) : (
            <Tag color="orange">Waiting</Tag>
          )
        ) : (
          <Space direction="vertical" size={0}>
            <Tag color={STATUS[m.status]?.color}>{STATUS[m.status]?.label}</Tag>
            {m.decidedBy && <Text type="secondary" style={{ fontSize: 11 }}>{m.decidedBy} · {dayjs(m.decidedAt).format("MMM D, h:mm A")}</Text>}
          </Space>
        ),
    },
  ];

  return (
    <div className="province-container-card lg-page">
      <LegalHeader
        title={`Register matches — ${year}`}
        description="The docket's cases matched with the Universe Central DB's establishments, each waiting for a legal user's approval."
        actions={
          <>
            <Tooltip title="Read again">
              <Button icon={<ReloadOutlined />} onClick={() => refetch()} loading={isFetching} aria-label="Reload" />
            </Tooltip>
            {editable && (
              <Tooltip title="Match the cases not yet linked with the register; each new pair waits for approval">
                <Button type="primary" icon={<LinkOutlined />} loading={scan.isPending} onClick={() => scan.mutate()}>
                  Run the matching
                </Button>
              </Tooltip>
            )}
          </>
        }
      />
      <Row gutter={[12, 12]} style={{ marginBottom: 12 }}>
        {["pending", "approved", "rejected", "superseded"].map((k) => (
          <Col key={k} xs={12} md={6}>
            <Card size="small" hoverable onClick={() => setStatus(k)} className={status === k ? "lg-stat-on" : undefined}>
              <Statistic title={STATUS[k].label} value={counts[k] || 0} />
            </Card>
          </Col>
        ))}
      </Row>
      {!counts.pending && !counts.approved && !counts.rejected && (
        <Alert type="info" showIcon style={{ marginBottom: 8 }} message="No matching has been run for this year yet." description="Run the matching: each case not yet linked is compared with the register by its docket number, DENR-PAB case number, IIS report, and name and town." />
      )}
      <Card size="small" className="ucds-toolbar lg-toolbar">
        <Space wrap>
          <Segmented value={status} onChange={(v) => { setStatus(v); setSelected([]); }} options={[{ value: "pending", label: "Waiting" }, { value: "approved", label: "Approved" }, { value: "rejected", label: "Rejected" }, { value: "all", label: "All" }]} />
          <Segmented value={basis} onChange={setBasis} options={[{ value: "all", label: "Any reason" }, ...Object.entries(BASIS).map(([value, b]) => ({ value, label: b.label }))]} />
          <Input allowClear prefix={<SearchOutlined />} placeholder="Docket, company, serial" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 240 }} />
          {editable && status === "pending" && (
            <>
              <Checkbox checked={fill} onChange={(e) => setFill(e.target.checked)}>
                Fill the case&rsquo;s empty details from the register
              </Checkbox>
              <Popconfirm title={`Approve ${selected.length} request(s)?`} description="Each case is linked to the establishment chosen; its other requests are set aside." okText="Approve" disabled={!selected.length} onConfirm={() => decide.mutate({ ids: selected, decision: "approved" })}>
                <Button disabled={!selected.length} icon={<CheckOutlined />}>
                  Approve selected ({selected.length})
                </Button>
              </Popconfirm>
              <Tooltip title="Same docket, PAB case or IIS report, and the only proposal for its case">
                <Button disabled={!certain.length} onClick={() => setSelected(certain.map((m) => m.id))}>
                  Select the certain ones ({certain.length})
                </Button>
              </Tooltip>
            </>
          )}
          <Text type="secondary">{shown.length.toLocaleString("en-US")} request(s)</Text>
        </Space>
      </Card>
      <Table
        size="small"
        bordered
        rowKey="id"
        loading={isLoading}
        className="custom-table ucds-table lg-table"
        columns={columns}
        dataSource={shown}
        rowSelection={editable && status === "pending" ? { selectedRowKeys: selected, onChange: setSelected } : undefined}
        pagination={{ pageSize: 50, size: "small", showSizeChanger: false, showTotal: (t) => `${t.toLocaleString("en-US")} requests` }}
        scroll={{ x: 1110, y: "calc(100vh - 400px)" }}
        onRow={(m) => ({ onDoubleClick: () => setOpenId(m.caseId) })}
      />
      <LegalCaseWindow year={year} caseId={openId} onClose={() => setOpenId(null)} onSaved={refresh} onDeleted={() => setOpenId(null)} />
    </div>
  );
}
