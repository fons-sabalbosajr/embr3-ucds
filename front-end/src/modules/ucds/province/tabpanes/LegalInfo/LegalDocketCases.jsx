import { Card, Empty, Space, Spin, Tag, Tooltip, Typography } from "antd";
import { AuditOutlined, FolderOpenOutlined } from "@ant-design/icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import dayjs from "dayjs";
import { API_BASE } from "../../../../../config/api";
import { NOV_BRIEF_NOTE } from "./LegalNovTag";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The Legal Docket's cases on this establishment (3 Dec 2026): the cases a
// legal user linked to it by approving the match (server
// modules/legal/services/matchService.js). Read with the register's own
// access; a case opens in the Legal Docket for an account that holds it. Any
// other account is sent only the docket number and the NOV's date.
// ---------------------------------------------------------------------------

const fetchCases = async (serial) => (await axios.get(`${API_BASE}/ucds/legal-cases`, { params: { serial }, withCredentials: true })).data;
const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? dayjs(v).format("MMM D, YYYY") : v || "");
const lawsOf = (c) => ["vPd1586", "vRa9275", "vRa8749", "vHazwaste", "vToxicChem", "vRa9003"].flatMap((k) => String(c[k] || "").split(/\s*,\s*/)).filter(Boolean);

export default function LegalDocketCases({ serial }) {
  const navigate = useNavigate();
  const { data, isLoading } = useQuery({ queryKey: ["ucds", "legal-cases", serial], queryFn: () => fetchCases(serial), enabled: Boolean(serial), staleTime: 60 * 1000 });
  if (!serial) return null;
  const cases = data?.cases || [];
  return (
    <Card size="small" className="ls-docket-cases" title={<Space><AuditOutlined />Legal Docket cases</Space>} extra={<Text type="secondary" style={{ fontSize: 12 }}>{data && !data.canOpen ? NOV_BRIEF_NOTE : "Linked by the Legal Services Unit, or detected for its approval"}</Text>}>
      {isLoading ? (
        <Spin size="small" />
      ) : !cases.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No case of the Legal Docket is linked to this establishment." />
      ) : (
        <Space direction="vertical" size={6} style={{ width: "100%" }}>
          {cases.map((c) => {
            const open = data.canOpen ? () => navigate(`/e-universe/legal/${c.year}/cases/${c.province}?open=${c.id}`) : null;
            return (
              <div key={c.id || c.docketNo} className="ls-docket-case">
                <div>
                  <Tooltip title={open ? "Open the case in the Legal Docket" : "Your account does not hold the Legal Docket"}>
                    {open ? <a onClick={open} style={{ fontFamily: "ui-monospace, Consolas, monospace", fontWeight: 600 }}>{c.docketNo}</a> : <Text code>{c.docketNo}</Text>}
                  </Tooltip>{" "}
                  {c.status && <Tag color="purple">{c.status}</Tag>}
                  {c.pabCaseNo && <Tag bordered={false}>PAB {c.pabCaseNo}</Tag>}
                  {c.linked === false && <Tooltip title={c.basisLabel}><Tag color="gold">detected</Tag></Tooltip>}
                  {c.driveUrl && data.canOpen && (
                    <Tooltip title="The case folder on Google Drive (opened from the Legal Docket)">
                      <FolderOpenOutlined style={{ opacity: 0.6 }} />
                    </Tooltip>
                  )}
                </div>
                <Text type="secondary" style={{ fontSize: 12 }}>
                  {[c.novIssued && `NOV ${day(c.novIssued)}`, c.dateDocketed && `Docketed ${day(c.dateDocketed)}`, c.tcScheduled && `TC ${day(c.tcScheduled)}`, c.orderIssued && `Order ${day(c.orderIssued)}`, lawsOf(c).length && lawsOf(c).join(", ")].filter(Boolean).join(" · ")}
                </Text>
              </div>
            );
          })}
        </Space>
      )}
    </Card>
  );
}
