import { useEffect, useMemo, useRef } from "react";
import { Empty, Space, Tag, Typography } from "antd";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { BUILD_MAP_KEY, REGION_III, basemapFor } from "../mapBasemap";
import "./establishmentsmap.css";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Many establishments on one map (3 Dec 2026): a page's rows with coordinates,
// a dot each, coloured by province, on the application's basemap.
//
// Built for thousands of dots (a whole province, a 15,000-row sheet): drawn
// on one canvas, not an element per dot. Hover a dot for its name; click it
// for its card — serial, name, address, a link to Google Maps and, where the
// page can, "Open record". The map fits the dots shown.
//
// Loaded on first use (EstablishmentsMapButton lazy-loads it), so no page
// carries Leaflet until its map is opened.
// ---------------------------------------------------------------------------

// The provinces' colours; anything else takes the next of the spare ones.
const PROVINCE_COLOUR = {
  aurora: "#1677ff",
  bataan: "#13a8a8",
  bulacan: "#d4380d",
  "nueva ecija": "#7cb305",
  pampanga: "#722ed1",
  tarlac: "#d48806",
  zambales: "#c41d7f",
};
const SPARE = ["#2f54eb", "#08979c", "#fa541c", "#389e0d", "#531dab", "#ad8b00", "#eb2f96", "#595959"];
const OUTSIDE = "#8c8c8c";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * points: [{ key, lat, lng, title, serial?, address?, group?, outside? }].
 * onOpen(key): "Open record" on a dot's card (left out where there is no record to open).
 */
export default function EstablishmentsMap({ points, dark = false, onOpen, height = "68vh" }) {
  const box = useRef(null);
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  // The colour of each province (group) present, for the dots and the legend.
  const colours = useMemo(() => {
    const out = new Map();
    let spare = 0;
    for (const p of points) {
      const g = p.group || "";
      if (out.has(g)) continue;
      out.set(g, PROVINCE_COLOUR[g.toLowerCase()] || SPARE[spare++ % SPARE.length]);
    }
    return out;
  }, [points]);
  const legend = useMemo(() => {
    const counts = new Map();
    for (const p of points) counts.set(p.group || "", (counts.get(p.group || "") || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [points]);
  const outside = points.filter((p) => p.outside).length;

  useEffect(() => {
    if (!box.current || !points.length) return undefined;
    const base = basemapFor(BUILD_MAP_KEY);
    const map = L.map(box.current, { center: REGION_III, zoom: 8, preferCanvas: true, zoomControl: true });
    L.tileLayer(dark ? base.dark : base.light, { attribution: base.attribution, subdomains: base.subdomains, maxZoom: 19, detectRetina: base.retina }).addTo(map);
    const renderer = L.canvas({ padding: 0.5, tolerance: 4 });
    const many = points.length > 2000;
    const layer = L.featureGroup().addTo(map);

    for (const p of points) {
      const colour = p.outside ? OUTSIDE : colours.get(p.group || "");
      const dot = L.circleMarker([p.lat, p.lng], { renderer, radius: many ? 4 : 6, weight: many ? 1 : 1.5, color: "#ffffff", fillColor: colour, fillOpacity: 0.9 });
      dot.bindTooltip(esc(p.title), { direction: "top", offset: [0, -6] });
      dot.on("click", () => {
        // The card, built as elements: the names and addresses are data, never markup.
        const card = document.createElement("div");
        card.className = "esm-card";
        if (p.serial) {
          const s = document.createElement("div");
          s.className = "esm-card__serial";
          s.textContent = p.serial;
          card.appendChild(s);
        }
        const t = document.createElement("div");
        t.className = "esm-card__title";
        t.textContent = p.title || "—";
        card.appendChild(t);
        if (p.address) {
          const a = document.createElement("div");
          a.className = "esm-card__line";
          a.textContent = p.address;
          card.appendChild(a);
        }
        const c = document.createElement("div");
        c.className = "esm-card__coords";
        c.textContent = `${p.lat.toFixed(6)}, ${p.lng.toFixed(6)}${p.outside ? " · outside Region III — check against the address" : ""}`;
        card.appendChild(c);
        const actions = document.createElement("div");
        actions.className = "esm-card__actions";
        const g = document.createElement("a");
        g.href = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
        g.target = "_blank";
        g.rel = "noopener noreferrer";
        g.textContent = "Google Maps";
        actions.appendChild(g);
        if (openRef.current) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "esm-card__open";
          b.textContent = "Open record";
          b.addEventListener("click", () => openRef.current?.(p.key));
          actions.appendChild(b);
        }
        card.appendChild(actions);
        L.popup({ offset: [0, -4], maxWidth: 300 }).setLatLng([p.lat, p.lng]).setContent(card).openOn(map);
      });
      dot.addTo(layer);
    }

    // Fit the dots — those in Region III, so one far-off typo does not zoom out to the world.
    const inRegion = points.filter((p) => !p.outside);
    const bounds = L.latLngBounds((inRegion.length ? inRegion : points).map((p) => [p.lat, p.lng]));
    const fit = () => {
      map.invalidateSize();
      if (bounds.isValid()) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 16 });
    };
    // The window was still opening when the map was made: size it once shown.
    const t = setTimeout(fit, 220);
    fit();
    return () => {
      clearTimeout(t);
      map.remove();
    };
  }, [points, dark, colours]);

  if (!points.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="None of these rows has coordinates." />;

  return (
    <div className="esm">
      <div ref={box} className="esm-map" style={{ height }} />
      <Space size={[6, 6]} wrap className="esm-legend">
        {legend.map(([g, n]) => (
          <Tag key={g || "none"} bordered={false}>
            <i className="esm-dot" style={{ background: colours.get(g) }} />
            {g || "No province"} · {n.toLocaleString("en-US")}
          </Tag>
        ))}
        {outside > 0 && (
          <Tag bordered={false}>
            <i className="esm-dot" style={{ background: OUTSIDE }} />
            Outside Region III · {outside.toLocaleString("en-US")}
          </Tag>
        )}
        <Text type="secondary" style={{ fontSize: 12 }}>
          Hover a dot for its name; click it for its details.
        </Text>
      </Space>
    </div>
  );
}
