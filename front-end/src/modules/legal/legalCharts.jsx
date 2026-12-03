import { Empty } from "antd";
import { Bar, Column } from "@ant-design/plots";
import { EXTENDED, provinceSlot } from "../../shared/components/dashboard/palette";
import { LEGAL_ACCENT } from "./legalFormat";

export { DonutChart, MagnitudeBars } from "../../shared/components/dashboard/charts";

// ---------------------------------------------------------------------------
// The Legal Docket's charts (3 Dec 2026), on the dashboards' own library and
// palette (shared/components/dashboard): the provinces keep their colour on
// every chart; one hue — the Legal Docket's — for a single measure. Every
// chart has an axis or labels and a tooltip; colour never stands alone.
// ---------------------------------------------------------------------------

const fmt = (n) => new Intl.NumberFormat().format(n ?? 0);
const monthName = (m) => new Date(`${m}-01T00:00:00`).toLocaleString("en-US", { month: "short", year: "2-digit" });

/** Cases docketed per month: [{ month: "2026-03", count }]. */
export function MonthColumns({ months, dark, height = 260, name = "Cases docketed" }) {
  const data = (months || []).filter((m) => m.month).map((m) => ({ month: monthName(m.month), count: m.count }));
  if (!data.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No case docketed yet" />;
  return (
    <Column
      data={data}
      xField="month"
      yField="count"
      height={height}
      theme={dark ? "classicDark" : "classic"}
      style={{ fill: LEGAL_ACCENT, radiusTopLeft: 4, radiusTopRight: 4, maxWidth: 30 }}
      label={{ text: (d) => (d.count ? fmt(d.count) : ""), position: "top", fontSize: 10 }}
      axis={{ x: { title: false, labelFontSize: 11 }, y: { title: false, grid: true, labelFormatter: (v) => fmt(v), labelFontSize: 11 } }}
      tooltip={{ title: (d) => d.month, items: [{ field: "count", name, valueFormatter: (v) => fmt(v) }] }}
      animate={false}
    />
  );
}

/**
 * A measure per category, stacked by province: `rows` [{ label, <province key>: n }],
 * `provinces` [{ key, label }]. Horizontal when the labels are long (violations).
 */
export function ProvinceStack({ rows, provinces, dark, height = 320, name = "Cases", horizontal = false }) {
  const data = [];
  for (const r of rows || []) for (const p of provinces) if (r[p.key]) data.push({ label: r.label, province: p.label, count: r[p.key] });
  if (!data.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="None in the docket" />;
  const palette = EXTENDED[dark ? "dark" : "light"];
  const Chart = horizontal ? Bar : Column;
  return (
    <Chart
      data={data}
      xField="label"
      yField="count"
      colorField="province"
      stack
      height={height}
      theme={dark ? "classicDark" : "classic"}
      scale={{ color: { domain: provinces.map((p) => p.label), range: provinces.map((p) => palette[provinceSlot(p.label) ?? 0]) } }}
      legend={{ color: { position: "bottom", itemLabelFontSize: 11 } }}
      axis={{ x: { title: false, labelFontSize: 11, labelAutoWrap: { wordWrapWidth: 120, maxLines: 2 }, labelAutoEllipsis: true }, y: { title: false, grid: true, labelFormatter: (v) => fmt(v), labelFontSize: 11 } }}
      tooltip={{ title: (d) => d.label, items: [{ field: "count", name: (d) => d.province, valueFormatter: (v) => fmt(v) }] }}
      style={{ maxWidth: 34 }}
      animate={false}
    />
  );
}
