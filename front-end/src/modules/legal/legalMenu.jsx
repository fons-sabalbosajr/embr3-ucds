import { useState } from "react";
import { Badge, Input, Modal, Popconfirm, Tooltip } from "antd";
import {
  AuditOutlined,
  BarChartOutlined,
  CalendarOutlined,
  DashboardOutlined,
  DeleteOutlined,
  EditOutlined,
  FireOutlined,
  HistoryOutlined,
  LinkOutlined,
  PlusOutlined,
  ProfileOutlined,
  SettingOutlined,
  TableOutlined,
  ToolOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import { Link } from "react-router-dom";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { message } from "../../shared/feedback";
import { createTable, listTables, removeTable, renameTable } from "./legalService";
import { useLegalMetaCore } from "./legalMetaCore";
import { DriveGate } from "./driveAccess";
import { TcAlarm } from "./tcAlarm";
import LegalLive from "./LegalLive";

// ---------------------------------------------------------------------------
// The Legal Docket in the sidebar (3 Dec 2026), below the Universe Central
// DB: one branch per year container, each with the workbook's sheets as its
// pages —
//
//   Cases and status   TOTAL CASES AND STATUS, Summary
//   Consolidated       CONSOLIDATED (all provinces)
//   Aurora … Zambales  the province sheets
//   PAB cases          (the empty PAB Case sheet, filled from the docket)
//   Violations         VIOLATIONS
//   TC schedule        TC SCHED
//   Activity log       Script_Log
//   VERA check
//
// — then the tables the unit added to that year (+ beside the year adds one).
// Settings and Tools close the section.
// ---------------------------------------------------------------------------


const link = (to, text, icon) => ({
  key: to,
  icon,
  label: (
    <div className="menu-label-wrapper submenu-item-label">
      <Link to={to}>{text}</Link>
    </div>
  ),
});

// A hover action on a menu row, as the sidebar draws its own (components/SideMenu
// actionButton): the click is kept from the row, so it never toggles the branch.
const stop = (e) => {
  e.stopPropagation();
  e.preventDefault();
};
const actionButton = (label, onAct, content, extraClass = "") => (
  <Tooltip title={label}>
    <button type="button" className={`menu-item-action ${extraClass}`.trim()} aria-label={label} onMouseDown={(e) => e.stopPropagation()} onClick={(e) => { stop(e); onAct(); }}>
      {content}
    </button>
  </Tooltip>
);

/**
 * The Legal Docket's menu entry, and the dialog its + and rename use, for the
 * sidebar to draw (Universe passes both to it). `enabled`: the account holds
 * the Legal Docket.
 */
export function useLegalMenu({ enabled }) {
  const { meta, can } = useLegalMetaCore({ enabled });
  const queryClient = useQueryClient();
  const years = (meta?.years || []).map((y) => y.year).sort((a, b) => b - a);
  const tables = useQueries({ queries: years.map((y) => ({ queryKey: ["legal", "tables", y], queryFn: () => listTables(y), enabled: Boolean(enabled && meta), staleTime: 60 * 1000 })) });
  const [dialog, setDialog] = useState(null); // { year, item? }
  const [label, setLabel] = useState("");

  if (!enabled || !meta) return { item: null, element: null };
  const manage = can("manage");

  const saveDialog = async () => {
    const name = label.trim();
    if (!name) return;
    try {
      if (dialog.item) await renameTable(dialog.year, dialog.item.id, name);
      else await createTable(dialog.year, name);
      queryClient.invalidateQueries({ queryKey: ["legal", "tables", dialog.year] });
      message.success(dialog.item ? `Renamed to “${name}”.` : `Table “${name}” added to ${dialog.year}.`);
      setDialog(null);
    } catch (e) {
      message.error(e?.response?.data?.message || "The table could not be saved.");
    }
  };
  const remove = async (year, item) => {
    try {
      await removeTable(year, item.id);
      queryClient.invalidateQueries({ queryKey: ["legal", "tables", year] });
      message.success(`“${item.label}” removed.`);
    } catch (e) {
      message.error(e?.response?.data?.message || "The table could not be removed.");
    }
  };

  const yearBranch = (year, i) => {
    const own = (tables[i]?.data || []).filter((t) => t.kind === "table");
    const base = `/e-universe/legal/${year}`;
    return {
      key: `legal-year-${year}`,
      label: (
        <div className="menu-label-wrapper submenu-item-label year-label custom-item">
          <span className="custom-item-name">{year}</span>
          {manage && (
            <span className="menu-item-actions" onClick={(e) => e.stopPropagation()}>
              {actionButton(`Add a table to ${year}`, () => { setLabel(""); setDialog({ year }); }, <PlusOutlined />)}
            </span>
          )}
        </div>
      ),
      children: [
        // The dashboard first; the provinces' sheets above the counts (3 Dec 2026).
        link(`${base}/dashboard`, "Dashboard", <DashboardOutlined />),
        {
          key: `legal-year-${year}-provinces`,
          icon: <AuditOutlined />,
          label: <div className="menu-label-wrapper submenu-item-label">Provinces</div>,
          children: meta.provinces.map((p) => link(`${base}/cases/${p.key}`, p.label)),
        },
        link(`${base}/status`, "Cases and status", <BarChartOutlined />),
        link(`${base}/cases/all`, "Consolidated", <ProfileOutlined />),
        link(`${base}/pab`, "PAB cases", <WarningOutlined />),
        link(`${base}/violations`, "Violations", <BarChartOutlined />),
        link(`${base}/tc`, "TC schedule", <CalendarOutlined />),
        // The cases matched with the Universe Central DB, waiting for a legal user's approval.
        {
          key: `${base}/matches`,
          icon: <LinkOutlined />,
          label: (
            <div className="menu-label-wrapper submenu-item-label">
              <Link to={`${base}/matches`}>
                Register matches {meta.pendingMatches?.[year] > 0 && <Badge count={meta.pendingMatches[year]} size="small" overflowCount={999} style={{ marginInlineStart: 4 }} />}
              </Link>
            </div>
          ),
        },
        link(`${base}/activity`, "Activity log", <HistoryOutlined />),
        link(`${base}/vera-check`, "VERA check", <FireOutlined />),
        ...own.map((t) => ({
          key: `${base}/tables/${t.id}`,
          icon: <TableOutlined />,
          label: (
            <div className="menu-label-wrapper submenu-item-label custom-item">
              <Link to={`${base}/tables/${t.id}`} className="custom-item-name">{t.label}</Link>
              {manage && (
                <span className="menu-item-actions" onClick={(e) => e.stopPropagation()}>
                  {actionButton("Rename", () => { setLabel(t.label); setDialog({ year, item: t }); }, <EditOutlined />)}
                  <Popconfirm title={`Remove “${t.label}”?`} description="Its rows go with it." okText="Remove" okButtonProps={{ danger: true }} onConfirm={() => remove(year, t)}>
                    <Tooltip title="Remove">
                      <button type="button" className="menu-item-action is-danger" aria-label="Remove" onClick={(e) => e.stopPropagation()}>
                        <DeleteOutlined />
                      </button>
                    </Tooltip>
                  </Popconfirm>
                </span>
              )}
            </div>
          ),
        })),
      ],
    };
  };

  const item = {
    key: "legal-docket",
    icon: <AuditOutlined />,
    label: <div className="menu-label-wrapper main">Legal Docket</div>,
    children: [
      ...years.map(yearBranch),
      link("/e-universe/legal/settings", "Settings", <SettingOutlined />),
      link("/e-universe/legal/tools", "Tools", <ToolOutlined />),
    ],
  };

  const element = (
    <>
      {/* The Google account behind every case folder link (driveAccess.jsx). */}
      <DriveGate />
      {/* The alarm as a technical conference is about to start, and starts (tcAlarm.jsx). */}
      <TcAlarm />
      {/* The docket in real time: every change by anyone, read again at once (LegalLive.jsx). */}
      <LegalLive />
      <Modal className="lg-modal" open={Boolean(dialog)} title={dialog?.item ? "Rename the table" : `Add a table to the ${dialog?.year} Legal Docket`} okText={dialog?.item ? "Rename" : "Add table"} okButtonProps={{ disabled: !label.trim() }} onOk={saveDialog} onCancel={() => setDialog(null)} destroyOnHidden>
        <Input autoFocus maxLength={80} placeholder="e.g. Notices of violation sent by courier" value={label} onChange={(e) => setLabel(e.target.value)} onPressEnter={saveDialog} />
      </Modal>
    </>
  );
  return { item, element };
}
