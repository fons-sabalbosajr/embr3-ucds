import { Button, Card, Checkbox, Empty, Popconfirm, Space, Spin, Tag, Tooltip, Typography } from "antd";
import { CheckOutlined, CloseOutlined, DatabaseOutlined, DisconnectOutlined } from "@ant-design/icons";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { message } from "../../shared/feedback";
import { decideMatch, listMatches, unlinkCase } from "./legalService";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The case's establishment in the Universe Central DB (3 Dec 2026): linked,
// or the register's establishments proposed for it, each waiting for a legal
// user's approval (server matchService.js). Approving links the case — its
// empty address, municipality, coordinates and business taken from the
// register — and the establishment's record then shows the case.
// ---------------------------------------------------------------------------

export const BASIS = {
  docket: { label: "Same docket no.", color: "green" },
  pab: { label: "Same PAB case no.", color: "green" },
  iis: { label: "Same IIS report", color: "cyan" },
  name: { label: "Same name", color: "gold" },
};

/** A register establishment as a request shows it. */
export function FirmLine({ firm }) {
  return (
    <div className="lg-firm-line">
      <div>
        <Tag icon={<DatabaseOutlined />} color="green" bordered={false}>{firm.serial}</Tag>
        <Text strong>{firm.title || firm.name}</Text>
      </div>
      {firm.title && firm.name && firm.name !== firm.title && <div className="lg-firm-sub">{firm.name}</div>}
      <div className="lg-firm-sub">{[firm.address, firm.ecc && `ECC/CNC ${firm.ecc}`].filter(Boolean).join(" · ")}</div>
    </div>
  );
}

export default function RegisterLink({ year, row, canEdit, onChanged }) {
  const queryClient = useQueryClient();
  const key = ["legal", "matches", year, "case", row.id];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => listMatches(year, { caseId: row.id, status: "all" }) });
  const [fill, setFill] = useState(true);
  const [busy, setBusy] = useState(null);
  const items = data?.items || [];
  const linked = row.ucdsSerial ? items.find((m) => m.serial === row.ucdsSerial && m.status === "approved") : null;
  const pending = items.filter((m) => m.status === "pending");
  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ["legal", "matches", year] });
    queryClient.invalidateQueries({ queryKey: ["legal", "meta"] });
  };

  const decide = async (m, decision) => {
    setBusy(m.id);
    try {
      const res = await decideMatch(year, m.id, decision, fill);
      message.success(decision === "approved" ? `Linked to ${m.serial}${res.filled?.length ? `; filled ${res.filled.length} empty detail(s) from the register` : ""}.` : "Not this establishment: it will not be proposed again.");
      refresh();
      if (res.case) onChanged?.(res.case);
    } catch (e) {
      message.error(e?.response?.data?.message || "The decision could not be saved.");
    } finally {
      setBusy(null);
    }
  };
  const unlink = async () => {
    setBusy("unlink");
    try {
      const res = await unlinkCase(year, row.id);
      message.success("The case no longer points to the establishment.");
      refresh();
      onChanged?.(res.case);
    } catch (e) {
      message.error(e?.response?.data?.message || "The link could not be removed.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card size="small" className="lg-register-card" title={<Space><DatabaseOutlined />Universe Central DB</Space>} extra={pending.length > 0 && <Tag color="orange">{pending.length} waiting for approval</Tag>}>
      {isLoading ? (
        <Spin size="small" />
      ) : row.ucdsSerial ? (
        <Space direction="vertical" size={4} style={{ width: "100%" }}>
          {linked ? <FirmLine firm={linked.firm} /> : <Tag icon={<DatabaseOutlined />} color="green">{row.ucdsSerial}</Tag>}
          <Text type="secondary" style={{ fontSize: 12 }}>
            Linked{linked?.decidedBy ? ` by ${linked.decidedBy}` : ""}. The establishment&rsquo;s record in the Universe Central DB shows this case.
          </Text>
          {canEdit && (
            <Popconfirm title="Unlink the case from this establishment?" description="It will not be proposed again." okText="Unlink" onConfirm={unlink}>
              <Button size="small" icon={<DisconnectOutlined />} loading={busy === "unlink"}>
                Unlink
              </Button>
            </Popconfirm>
          )}
        </Space>
      ) : pending.length ? (
        <Space direction="vertical" size={8} style={{ width: "100%" }}>
          <Text type="secondary" style={{ fontSize: 12 }}>The register&rsquo;s establishments this case may be about. Approve the right one.</Text>
          {pending.map((m) => (
            <div key={m.id} className="lg-match-row">
              <FirmLine firm={m.firm} />
              <div className="lg-match-why">
                <Tag color={BASIS[m.basis]?.color}>{BASIS[m.basis]?.label || m.basis}</Tag>
                <Text type="secondary" style={{ fontSize: 12 }}>{m.reason}</Text>
              </div>
              {canEdit && (
                <Space>
                  <Button size="small" type="primary" icon={<CheckOutlined />} loading={busy === m.id} onClick={() => decide(m, "approved")}>
                    Approve
                  </Button>
                  <Tooltip title="Not this establishment">
                    <Button size="small" icon={<CloseOutlined />} disabled={busy === m.id} onClick={() => decide(m, "rejected")} />
                  </Tooltip>
                </Space>
              )}
            </div>
          ))}
          {canEdit && (
            <Checkbox checked={fill} onChange={(e) => setFill(e.target.checked)}>
              <Text style={{ fontSize: 12 }}>On approval, fill the case&rsquo;s empty address, municipality, coordinates and business from the register</Text>
            </Checkbox>
          )}
        </Space>
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span>Not linked. <Text type="secondary">Run the matching in Register matches to find its establishment.</Text></span>} />
      )}
    </Card>
  );
}
