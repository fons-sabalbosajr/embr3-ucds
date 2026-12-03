import { useCallback, useEffect, useState } from "react";
import { Button, Select, Space, Tooltip } from "antd";
import { MinusOutlined, PlusOutlined } from "@ant-design/icons";
import { getItem, setItem } from "../../../../shared/secureStorage";

// ---------------------------------------------------------------------------
// The spreadsheet views' zoom (3 Dec 2026), shared by the Monitoring Plan's
// (SpreadsheetView) and the year tables' (DatasetSpreadsheet).
//
// It used to scale only the text, from 80 to 125%: the columns kept their
// width, so a larger text was mostly cut off with "…". Now the whole grid
// scales — text, column widths, headings, row numbers, cell padding — from 50
// to 200%, as Excel's zoom does. − and +, the list, Ctrl + mouse wheel over
// the grid, and Ctrl + / Ctrl − / Ctrl 0. The level is kept for next time.
// ---------------------------------------------------------------------------

export const ZOOM_STEPS = [50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200];
const KEY = "ss-zoom";
const clamp = (z) => Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], Math.max(ZOOM_STEPS[0], Math.round(z)));

export function useSheetZoom(gridRef) {
  const [zoom, setZoomState] = useState(() => {
    const kept = Number(getItem(KEY, 100));
    return Number.isFinite(kept) ? clamp(kept) : 100;
  });
  const setZoom = useCallback((z) => setZoomState(clamp(z)), []);
  useEffect(() => {
    setItem(KEY, zoom);
  }, [zoom]);

  const zoomIn = useCallback(() => setZoomState((z) => ZOOM_STEPS.find((s) => s > z) ?? z), []);
  const zoomOut = useCallback(() => setZoomState((z) => [...ZOOM_STEPS].reverse().find((s) => s < z) ?? z), []);
  const reset = useCallback(() => setZoomState(100), []);

  // Ctrl + wheel over the grid zooms the grid, not the page. A listener of
  // our own: React's wheel handler is passive and cannot stop the browser's zoom.
  useEffect(() => {
    const el = gridRef?.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (e.deltaY < 0) zoomIn();
      else if (e.deltaY > 0) zoomOut();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  });

  /** Ctrl + / Ctrl − / Ctrl 0 in the sheet; true when it was one of them. */
  const onZoomKey = useCallback(
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return false;
      if (e.key === "+" || e.key === "=") zoomIn();
      else if (e.key === "-" || e.key === "_") zoomOut();
      else if (e.key === "0") reset();
      else return false;
      e.preventDefault();
      return true;
    },
    [zoomIn, zoomOut, reset]
  );

  // A width in the grid at this zoom.
  const scale = useCallback((w) => Math.round((w || 120) * (zoom / 100)), [zoom]);

  return { zoom, setZoom, zoomIn, zoomOut, reset, onZoomKey, scale, style: { "--ss-zoom": zoom / 100 } };
}

/** − [100%] + in the ribbon. */
export function ZoomControl({ zoom, setZoom, zoomIn, zoomOut }) {
  return (
    <Space.Compact className="ss-zoom">
      <Tooltip title="Zoom out (Ctrl −, or Ctrl + wheel down)">
        <Button icon={<MinusOutlined />} onClick={zoomOut} disabled={zoom <= ZOOM_STEPS[0]} aria-label="Zoom out" />
      </Tooltip>
      <Tooltip title="Zoom — Ctrl 0 for 100%">
        <Select
          value={zoom}
          onChange={setZoom}
          style={{ width: 82 }}
          popupMatchSelectWidth={false}
          options={[...new Set([...ZOOM_STEPS, zoom])].sort((a, b) => a - b).map((z) => ({ value: z, label: `${z}%` }))}
        />
      </Tooltip>
      <Tooltip title="Zoom in (Ctrl +, or Ctrl + wheel up)">
        <Button icon={<PlusOutlined />} onClick={zoomIn} disabled={zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1]} aria-label="Zoom in" />
      </Tooltip>
    </Space.Compact>
  );
}
