import { Upload } from "antd";
import { InboxOutlined } from "@ant-design/icons";
import { API_BASE_URL } from "../config/api";

// ---------------------------------------------------------------------------
// An Excel workbook sent to make or refill a Universe Central DB year table
// (server POST /api/ucds/datasets/upload, …/:key/upload): the drop zone, the
// request, and the event that tells the menu and open tables a table changed.
// Shared by the menu's "Add an item" (components/MenuItemModal.jsx) and the
// tables' own screens (modules/ucds/datasets).
// ---------------------------------------------------------------------------

/** Tell the menu and any open table that a table changed (added, renamed, re-shaped, removed). */
export const announceDatasetsChanged = () => window.dispatchEvent(new Event("ucds:datasets-changed"));

/** Send a workbook: a new table (label) or the rows of one replaced (key). */
export async function uploadWorkbook({ year, label, file, key }) {
  const form = new FormData();
  form.append("file", file);
  if (year) form.append("year", String(year));
  if (label) form.append("label", label);
  const path = key ? `/api/ucds/datasets/${encodeURIComponent(key)}/upload` : "/api/ucds/datasets/upload";
  const res = await fetch(`${API_BASE_URL}${path}`, { method: "POST", credentials: "include", body: form });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.message || "The workbook could not be imported.");
  return body;
}

const ACCEPT = ".xlsx,.xlsm,.xls";
export const nameOf = (file) => String(file?.name || "").replace(/\.(xlsx|xlsm|xls)$/i, "").replace(/[_-]+/g, " ").trim();

/** The drop zone, shared with the menu's "Add an item". */
export const WorkbookDrop = ({ file, onFile }) => (
  <Upload.Dragger
    accept={ACCEPT}
    maxCount={1}
    multiple={false}
    beforeUpload={(f) => {
      onFile(f);
      return false;
    }}
    onRemove={() => onFile(null)}
    fileList={file ? [{ uid: "wb", name: file.name, status: "done" }] : []}
  >
    <p className="ant-upload-drag-icon">
      <InboxOutlined />
    </p>
    <p className="ant-upload-text">Click or drop an Excel workbook here</p>
    <p className="ant-upload-hint">.xlsx or .xls, up to 40 MB. Every sheet the workbook shows becomes a tab.</p>
  </Upload.Dragger>
);
