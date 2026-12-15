import { useEffect, useState } from "react";
import { Popover, Space, Tag, Typography } from "antd";
import { AuditOutlined } from "@ant-design/icons";
import { useNavigate } from "react-router-dom";
import axios from "axios";
import dayjs from "dayjs";
import { API_BASE } from "../../../../../config/api";
import "./legalservices.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// The Monitoring Plan's firms with a notice of violation in the Legal Docket
// (3 Dec 2026; server modules/legal/services/legalNov.js): a case linked to
// the firm by the Legal Services Unit, or detected — the same docket or
// DENR-PAB number, the firm's monitoring IIS as the case's report, or the
// same firm in the same town — waiting for the unit's approval.
//
// An account without the Legal Docket is sent only each case's docket number
// and NOV date (the server decides: legalNov.js BRIEF_FIELDS), and the card
// says where the rest is.
//
//   useLegalNov(province)   { establishments: { serial: cases }, canOpen } for a province page
//   <LegalNovTag cases />   the NOV tag on a firm's row, its cases on hover
// ---------------------------------------------------------------------------

const day = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || "")) ? dayjs(v).format("MMM D, YYYY") : v || "");

/** What an account without the Legal Docket reads under a firm's NOV. */
export const NOV_BRIEF_NOTE = "Case details are kept by the Legal Services Unit.";

/** A province's firms with a case in the Legal Docket (the page's province, or "all"). */
export function useLegalNov(province) {
  const [state, setState] = useState({ establishments: {}, canOpen: false, loaded: false });
  useEffect(() => {
    if (!province) return undefined;
    let live = true;
    axios
      .get(`${API_BASE}/ucds/legal-nov`, { params: { province }, withCredentials: true })
      .then((r) => live && setState({ ...r.data, loaded: true }))
      .catch(() => live && setState({ establishments: {}, canOpen: false, loaded: true }));
    return () => {
      live = false;
    };
  }, [province]);
  return state;
}

/** The firm's cases in the Legal Docket, as a tag on its row; each case opens in the docket for an account that holds it. */
export function LegalNovTag({ cases, canOpen }) {
  const navigate = useNavigate();
  if (!cases?.length) return null;
  const linked = cases.filter((c) => c.linked).length;
  const content = (
    <Space direction="vertical" size={8} style={{ maxWidth: 380 }}>
      {cases.map((c) => (
        <div key={c.id || c.docketNo} className="ls-nov-case">
          <div>
            {canOpen ? (
              <a
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/e-universe/legal/${c.year}/cases/${c.province}?open=${c.id}`);
                }}
                style={{ fontFamily: "ui-monospace, Consolas, monospace", fontWeight: 600 }}
              >
                {c.docketNo}
              </a>
            ) : (
              <Text code>{c.docketNo}</Text>
            )}{" "}
            {c.status && <Tag color="purple">{c.status}</Tag>}
            {!c.linked && <Tag color="gold">detected</Tag>}
          </div>
          <Text style={{ fontSize: 12 }}>
            {[c.novIssued && `NOV ${day(c.novIssued)}`, c.pabCaseNo && `PAB ${c.pabCaseNo}`, c.tcScheduled && `TC ${day(c.tcScheduled)}`, c.orderIssued && `Order ${day(c.orderIssued)}`].filter(Boolean).join(" · ") || `Docketed ${day(c.dateDocketed)}`}
          </Text>
          {c.violations?.length > 0 && <Text type="secondary" style={{ fontSize: 12 }}>{c.violations.join(", ")}</Text>}
          {c.basisLabel && <Text type="secondary" style={{ fontSize: 11 }}>{c.basisLabel}</Text>}
        </div>
      ))}
      {!canOpen && <Text type="secondary" style={{ fontSize: 11 }}>{NOV_BRIEF_NOTE}</Text>}
    </Space>
  );
  return (
    <Popover title={<Space><AuditOutlined />{canOpen ? "In the Legal Docket" : "Notice of Violation"}</Space>} content={content} trigger="hover" placement="bottomLeft">
      <Tag color={linked ? "red" : "volcano"} icon={<AuditOutlined />} className="ls-nov-tag" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        NOV{cases.length > 1 ? ` · ${cases.length}` : ""}
        {!linked ? " (detected)" : ""}
      </Tag>
    </Popover>
  );
}
