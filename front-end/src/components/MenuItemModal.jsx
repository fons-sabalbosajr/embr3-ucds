import { useEffect, useState } from "react";
import { Form, Input, Modal, Radio, Select, Typography } from "antd";
import { FileExcelOutlined, FolderOutlined, TableOutlined } from "@ant-design/icons";
import { API_BASE_URL } from "../config/api";
import { message } from "../shared/feedback";
import { WorkbookDrop, announceDatasetsChanged, uploadWorkbook } from "../shared/workbookUpload";

// ---------------------------------------------------------------------------
// Add or rename an item in the year's branch of the Universe Central DB menu.
//
// An item is a name and a place: a folder (to group things) or a table (the
// Planning Unit's own, columns and rows to be designed on its page). It goes
// under the year, under the Monitoring Plan folder, or inside a folder
// someone made. The server checks the year and the capability.
//
// Since 1 Dec 2026 a table can also come from an Excel workbook the person
// already has ("Table from Excel"): it is imported at once, with settings
// worked out from the file (Table settings changes them), and listed under
// the year with the year's other spreadsheets. Offered to the Developer, an
// Administrator and the Planning Admin (`canImportExcel`).
// ---------------------------------------------------------------------------

const api = (path, options = {}) =>
  fetch(`${API_BASE_URL}${path}`, { credentials: "include", headers: { "Content-Type": "application/json" }, ...options });

const nameOf = (file) => String(file?.name || "").replace(/\.(xlsx|xlsm|xls)$/i, "").replace(/[_-]+/g, " ").trim();

const MenuItemModal = ({ open, year, item, parent, folders = [], onClose, canImportExcel = false }) => {
  const [form] = Form.useForm();
  const isEdit = Boolean(item);
  const [kind, setKind] = useState("folder");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setKind(item?.kind || "folder");
    setFile(null);
    form.setFieldsValue(item ? { label: item.label, kind: item.kind, parent: item.parent } : { label: "", kind: "folder", parent: parent || "root" });
  }, [open, item, parent, form]);

  const importExcel = async (label) => {
    if (!file) {
      message.error("Choose the Excel workbook to import.");
      return;
    }
    setBusy(true);
    try {
      const r = await uploadWorkbook({ year, label: label || nameOf(file), file });
      message.success(`${r.label} added to ${year}: ${r.rowCount.toLocaleString()} rows in ${r.sheets.length} tab${r.sheets.length === 1 ? "" : "s"}.`);
      announceDatasetsChanged();
      form.resetFields();
      onClose({ year, kind: "dataset", key: r.key, label: r.label, parent: "root" });
    } catch (e) {
      message.error(e.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async () => {
    if (!isEdit && kind === "excel") {
      await importExcel(String(form.getFieldValue("label") || "").trim());
      return;
    }
    const v = await form.validateFields();
    const res = isEdit
      ? await api(`/api/ucds/menu-items/${item.id}`, { method: "PATCH", body: JSON.stringify({ label: v.label, parent: v.parent }) })
      : await api("/api/ucds/menu-items", { method: "POST", body: JSON.stringify({ label: v.label, kind: v.kind, parent: v.parent }) });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      message.error(body.message || body.error || "Could not save the item.");
      return;
    }
    message.success(isEdit ? `Renamed to ${body.item.label}.` : `${body.item.label} added to ${year}.`);
    form.resetFields();
    onClose(body.item);
  };

  const placeOptions = [
    { value: "root", label: `${year} (the year itself)` },
    { value: "monitoring", label: "Monitoring Plan" },
    ...folders.filter((f) => !item || f.id !== item.id).map((f) => ({ value: f.id, label: `Folder: ${f.label}` })),
  ];

  const excel = !isEdit && kind === "excel";

  return (
    <Modal
      open={open}
      title={isEdit ? `Rename ${item.label}` : `Add to ${year}`}
      okText={isEdit ? "Save" : excel ? "Import" : "Add"}
      okButtonProps={{ icon: excel ? <FileExcelOutlined /> : undefined, disabled: excel && !file }}
      confirmLoading={busy}
      onOk={submit}
      onCancel={() => {
        form.resetFields();
        onClose(null);
      }}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" preserve={false}>
        {!isEdit && (
          <Form.Item name="kind" label="What it is">
            <Radio.Group
              optionType="button"
              buttonStyle="solid"
              onChange={(e) => setKind(e.target.value)}
              options={[
                { value: "folder", label: <><FolderOutlined /> Folder</> },
                { value: "table", label: <><TableOutlined /> Table</> },
                ...(canImportExcel ? [{ value: "excel", label: <><FileExcelOutlined /> Table from Excel</> }] : []),
              ]}
            />
          </Form.Item>
        )}
        <Form.Item
          name="label"
          label="Name"
          rules={excel ? [] : [{ required: true, message: "Give it a name." }]}
          extra={excel ? "Left empty, the workbook's name is used." : undefined}
        >
          <Input maxLength={excel ? 60 : 80} placeholder={excel && file ? nameOf(file) : "e.g. Air quality stations"} autoFocus />
        </Form.Item>
        {excel ? (
          <Form.Item label="Workbook">
            <WorkbookDrop file={file} onFile={setFile} />
          </Form.Item>
        ) : (
          <Form.Item name="parent" label="Where">
            <Select placeholder="Choose where it goes" options={placeOptions} />
          </Form.Item>
        )}
        {!isEdit && (
          <Typography.Text type="secondary">
            {excel
              ? "The workbook is imported now: every sheet it shows becomes a tab, under the year with its other spreadsheets. Column names, formats, merged columns and tab names are worked out from the file; change them in Table settings."
              : "A folder groups other items. A table is the Planning Unit’s own — its columns and rows are designed on its page."}
          </Typography.Text>
        )}
      </Form>
    </Modal>
  );
};

export default MenuItemModal;
