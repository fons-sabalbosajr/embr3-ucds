import { useEffect, useRef, useState } from "react";
import { Button, Modal, Tooltip } from "antd";
import { BorderOutlined, CloseOutlined, MinusOutlined } from "@ant-design/icons";
import "./floatingmodal.css";

// ---------------------------------------------------------------------------
// A dialog that behaves like a window: moved by its title bar, shrunk to a
// small bar in the corner (minimise) and back, and resized from its lower
// right corner. The record's details and its scan open in these, so the two
// can sit side by side — the scan read against the details typed from it.
//
// `floating`: no dark mask behind it, and the page (or another window)
// stays usable while it is open. `extra` sits at the right of the title bar,
// after the minimise button and just before the close X.
//
// Several windows open at once (a record's details and its scan) take turns
// in front, like a desktop's: a click anywhere in one brings it over the
// others (1 Dec 2026). Each window opens on top.
// ---------------------------------------------------------------------------

// The stacking of the open windows, last in front: layers from Ant Design's
// modal layer (1000) up, two apart — a handful of windows stays well under
// the confirmation dialogs (1060) and messages, which must stay on top.
const stack = [];
const listeners = new Set();
const notify = () => listeners.forEach((l) => l());
const raise = (id) => {
  const i = stack.indexOf(id);
  if (i === stack.length - 1 && i >= 0) return;
  if (i >= 0) stack.splice(i, 1);
  stack.push(id);
  notify();
};
const drop = (id) => {
  const i = stack.indexOf(id);
  if (i >= 0) {
    stack.splice(i, 1);
    notify();
  }
};
const layerOf = (id) => 1000 + Math.max(0, stack.indexOf(id)) * 2;
// A window's dark mask stays under every window, whichever is in front (3 Dec
// 2026). It used to rise with its window: the record's details, clicked to the
// front, laid their mask — and their full-screen wrapper — over the scan
// window beside them, which then took no clicks at all.
const MASK_LAYER = 999;
let lastId = 0;

const FloatingModal = ({
  open,
  onCancel,
  title,
  extra,
  children,
  footer = null,
  width = 900,
  height,
  // Without a height the window fits its content, up to this.
  maxHeight = "96vh",
  floating = false,
  resizable = true,
  minWidth = 360,
  minHeight = 220,
  bodyStyle,
  destroyOnHidden = true,
  top = 24,
  className,
}) => {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [minimized, setMinimized] = useState(false);
  const drag = useRef(null);
  const id = useRef(0);
  if (!id.current) id.current = ++lastId;
  const [, restack] = useState(0);

  // Re-render when the stacking changes, so the layer follows.
  useEffect(() => {
    const onChange = () => restack((n) => n + 1);
    listeners.add(onChange);
    return () => {
      listeners.delete(onChange);
      drop(id.current);
    };
  }, []);

  // Each opening starts where a dialog starts, full size, in front.
  useEffect(() => {
    if (open) {
      setPos({ x: 0, y: 0 });
      setMinimized(false);
      raise(id.current);
    } else {
      drop(id.current);
    }
  }, [open]);

  // A click in the window brings it over the other open ones.
  const toFront = () => raise(id.current);
  const layer = layerOf(id.current);

  const onPointerDown = (e) => {
    if (e.button !== 0 || minimized || e.target.closest("button, a, input, .ant-tag-close-icon")) return;
    drag.current = { sx: e.clientX, sy: e.clientY, ox: pos.x, oy: pos.y };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e) => {
    const d = drag.current;
    if (!d) return;
    // The title bar never leaves the screen: there must be something to grab.
    const x = d.ox + e.clientX - d.sx;
    const y = Math.max(-top, Math.min(window.innerHeight - top - 48, d.oy + e.clientY - d.sy));
    setPos({ x, y });
  };
  const endDrag = () => {
    drag.current = null;
  };

  const toggleMinimized = () => {
    setPos({ x: 0, y: 0 });
    setMinimized((m) => !m);
  };

  const header = (
    <div
      className={`eu-float-title${minimized ? "" : " eu-float-title--movable"}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={(e) => !e.target.closest("button, a") && toggleMinimized()}
    >
      <div className="eu-float-title__main">{title}</div>
      {/* What the caller puts at the right (the ECC Ref No), then the window's
          own buttons — minimise or restore, and close — one row, one size,
          centred on the bar, as on a desktop window. */}
      {extra && !minimized && <div className="eu-float-title__extra">{extra}</div>}
      <div className="eu-float-title__buttons">
        <Tooltip title={minimized ? "Restore" : "Minimise"}>
          <Button
            type="text"
            size="small"
            icon={minimized ? <BorderOutlined /> : <MinusOutlined />}
            onClick={toggleMinimized}
            aria-label={minimized ? "Restore" : "Minimise"}
          />
        </Tooltip>
        <Tooltip title="Close">
          <Button type="text" size="small" className="eu-float-title__close" icon={<CloseOutlined />} onClick={onCancel} aria-label="Close" />
        </Tooltip>
      </div>
    </div>
  );

  return (
    <Modal
      open={open}
      onCancel={onCancel}
      className={className}
      // The close button is the title bar's own, beside minimise.
      closable={false}
      title={header}
      footer={minimized ? null : footer}
      // Minimised: a bar in the lower right corner, out of the way.
      width={minimized ? 340 : resizable ? "fit-content" : typeof width === "number" ? `min(${width}px, 96vw)` : width}
      style={minimized ? { position: "fixed", top: "auto", bottom: 12, right: 12, margin: 0, paddingBottom: 0 } : { top }}
      mask={!floating && !minimized}
      zIndex={layer}
      maskClosable={false}
      // Every window lets clicks through its full-screen wrapper to what is
      // under it; outside the windows, a masked one's mask (below them all)
      // still keeps the page from being clicked.
      wrapClassName="eu-float-wrap"
      destroyOnHidden={destroyOnHidden}
      modalRender={(node) => (
        <div style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }} onPointerDownCapture={toFront}>
          {node}
        </div>
      )}
      styles={{
        mask: { zIndex: MASK_LAYER },
        content: minimized
          ? { padding: "8px 12px" }
          : resizable
            ? {
                width: typeof width === "number" ? `min(${width}px, 96vw)` : width,
                height,
                minWidth,
                minHeight,
                maxWidth: "98vw",
                maxHeight,
                resize: "both",
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
              }
            : height
              ? // A fixed size: the window does not resize, its body scrolls inside it.
                { height, maxHeight, overflow: "hidden", display: "flex", flexDirection: "column" }
              : undefined,
        header: minimized ? { marginBottom: 0 } : undefined,
        body: minimized ? { display: "none" } : { ...(resizable || height ? { flex: 1, minHeight: 0, overflow: "auto" } : {}), ...bodyStyle },
      }}
    >
      {children}
    </Modal>
  );
};

export default FloatingModal;
