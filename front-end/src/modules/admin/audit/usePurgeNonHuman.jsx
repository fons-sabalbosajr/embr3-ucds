import { useState } from "react";
import { Space, Typography } from "antd";
import { useQueryClient } from "@tanstack/react-query";
import { purgeNonHumanLogs } from "../../../api/developerService";
import { message, modal } from "../../../shared/feedback";

const { Text } = Typography;

/**
 * Removing the audit entries made by no current account (test runs, probes,
 * scripts, "system"): counted first, removed only once the Developer
 * confirms. Shared by Audit Logs and System Settings › Overview & maintenance.
 * Returns { purge, purging }.
 */
export default function usePurgeNonHuman() {
  const queryClient = useQueryClient();
  const [purging, setPurging] = useState(false);
  const purge = async () => {
    setPurging(true);
    try {
      const plan = await purgeNonHumanLogs({ dryRun: true });
      const total = (plan.mongo?.total || 0) + (plan.sql?.total || 0);
      if (!total) {
        message.info("Every entry in the audit trail was made by a current account.");
        return;
      }
      const actorsOut = new Map();
      for (const a of [...(plan.mongo?.byActor || []), ...(plan.sql?.byActor || [])]) actorsOut.set(a.username ?? "(no one)", (actorsOut.get(a.username ?? "(no one)") || 0) + a.entries);
      modal.confirm({
        width: 560,
        title: `Remove ${total.toLocaleString()} entries made by no current account?`,
        content: (
          <Space direction="vertical" size={6} style={{ width: "100%" }}>
            <Text type="secondary">
              Kept: everything by {plan.keep.join(", ")}. Removed for good, from MongoDB and SQL Server:
            </Text>
            <div style={{ maxHeight: 220, overflow: "auto", border: "1px solid var(--ant-color-border-secondary, #eee)", borderRadius: 6, padding: "4px 8px" }}>
              {[...actorsOut].sort((a, b) => b[1] - a[1]).map(([who, n]) => (
                <div key={who} style={{ display: "flex", justifyContent: "space-between", fontSize: 12 }}>
                  <Text code>{who}</Text>
                  <Text>{n.toLocaleString()}</Text>
                </div>
              ))}
            </div>
            {plan.sql?.error && <Text type="warning">SQL Server could not be read: {plan.sql.error}. Only MongoDB entries will be removed.</Text>}
            <Text type="danger">This cannot be undone.</Text>
          </Space>
        ),
        okText: "Remove them",
        okButtonProps: { danger: true },
        onOk: async () => {
          try {
            const done = await purgeNonHumanLogs({ dryRun: false });
            message.success(`Removed ${((done.mongo?.removed || 0) + (done.sql?.removed || 0)).toLocaleString()} entries.`);
            queryClient.invalidateQueries({ queryKey: ["audit"] });
            queryClient.invalidateQueries({ queryKey: ["dev", "overview"] });
          } catch (e) {
            message.error(e?.response?.data?.message || "Could not remove them.");
          }
        },
      });
    } catch (e) {
      message.error(e?.response?.data?.message || "Could not count them.");
    } finally {
      setPurging(false);
    }
  };
  return { purge, purging };
}
