import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Button, Input, Modal, Space, Spin, Tooltip, Typography } from "antd";
import { EnvironmentOutlined, SearchOutlined } from "@ant-design/icons";

const { Text } = Typography;
// Leaflet comes with the map, the first time one is opened.
const EstablishmentsMap = lazy(() => import("./EstablishmentsMap"));

// ---------------------------------------------------------------------------
// "See establishments on a map" (3 Dec 2026), for every Universe Central DB
// page whose rows have coordinates — the Monitoring Plan's provinces and
// Healthcare Industries, and each year table with a latitude and longitude
// (or coordinates) column. A page with no coordinates shows no button.
//
// points: the page's rows with a place ([{ key, lat, lng, title, ... }],
// shared/mapPoints). total: its rows in all, for "n of N". onOpen(key):
// opens the record from a dot's card, where the page can.
// ---------------------------------------------------------------------------

export default function EstablishmentsMapButton({ points, total, title = "Establishments on the map", onOpen, dark = false, loading = false }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // The map is drawn again for a search: after a pause in typing, not per key.
  const [find, setFind] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setFind(q), 300);
    return () => clearTimeout(t);
  }, [q]);
  const shown = useMemo(() => {
    const s = find.trim().toLowerCase();
    if (!s || !points) return points || [];
    return points.filter((p) => `${p.title} ${p.serial || ""} ${p.address || ""}`.toLowerCase().includes(s));
  }, [points, find]);

  if (!loading && !points?.length) return null;
  const n = points?.length || 0;
  const fmt = (x) => Number(x || 0).toLocaleString("en-US");

  return (
    <>
      <Tooltip title={loading ? "Reading the coordinates…" : `${fmt(n)}${total ? ` of ${fmt(total)}` : ""} establishments have coordinates`}>
        <Button icon={<EnvironmentOutlined />} onClick={() => setOpen(true)} loading={loading} disabled={loading}>
          See on map
        </Button>
      </Tooltip>
      <Modal
        open={open}
        onCancel={() => setOpen(false)}
        footer={null}
        width="min(1280px, 96vw)"
        style={{ top: 20 }}
        destroyOnHidden
        title={
          <Space size={10} wrap>
            <EnvironmentOutlined />
            <span>{title}</span>
            <Text type="secondary" style={{ fontSize: 12, fontWeight: 400 }}>
              {find ? `${fmt(shown.length)} found of ` : ""}
              {fmt(n)} with coordinates{total ? ` · ${fmt(total)} in all` : ""}
            </Text>
          </Space>
        }
      >
        <Space direction="vertical" size={8} style={{ width: "100%" }}>
          <Input allowClear prefix={<SearchOutlined />} placeholder="Find an establishment on the map (name, serial or address)" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 420 }} />
          <Suspense fallback={<div style={{ height: "68vh", display: "grid", placeItems: "center" }}><Spin /></div>}>
            <EstablishmentsMap
              points={shown}
              dark={dark}
              onOpen={
                onOpen
                  ? (key) => {
                      setOpen(false);
                      onOpen(key);
                    }
                  : undefined
              }
            />
          </Suspense>
        </Space>
      </Modal>
    </>
  );
}
