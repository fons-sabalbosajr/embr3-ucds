import { useState } from "react";
import { Alert, Form, Input, Modal, Select, Space, Typography } from "antd";
import { FileExcelOutlined } from "@ant-design/icons";
import { message } from "../../../shared/feedback";
import { WorkbookDrop, announceDatasetsChanged, nameOf, uploadWorkbook } from "../../../shared/workbookUpload";

export { WorkbookDrop, uploadWorkbook };

const { Text } = Typography;

// ---------------------------------------------------------------------------
// A new table in a year's menu, from an Excel workbook the person already
// has (1 Dec 2026). The server reads it — every sheet the workbook shows —
// keeps the rows in the database and works out the table's settings
// (labels, formats, the name merged with the address), which can then be
// changed in Table settings. Nothing is saved to the data folder.
// ---------------------------------------------------------------------------

const ImportExcelModal = ({ open, years = [], defaultYear, onClose }) => {
  const [year, setYear] = useState(defaultYear || years[0] || null);
  const [label, setLabel] = useState("");
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const reset = () => {
    setLabel("");
    setFile(null);
    setError(null);
  };

  const submit = async () => {
    if (!file || !year) return;
    setBusy(true);
    setError(null);
    try {
      const r = await uploadWorkbook({ year, label: label.trim() || nameOf(file), file });
      message.success(`${r.label} added to ${year}: ${r.rowCount.toLocaleString()} rows in ${r.sheets.length} tab${r.sheets.length === 1 ? "" : "s"}.`);
      announceDatasetsChanged();
      reset();
      onClose?.(r);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={
        <Space>
          <FileExcelOutlined style={{ color: "#217346" }} />
          Add a table from Excel
        </Space>
      }
      okText="Import"
      okButtonProps={{ disabled: !file || !year, icon: <FileExcelOutlined /> }}
      confirmLoading={busy}
      onOk={submit}
      onCancel={() => {
        reset();
        onClose?.(null);
      }}
      destroyOnHidden
    >
      <Form layout="vertical">
        {years.length > 1 && (
          <Form.Item label="Year">
            <Select value={year} onChange={setYear} options={years.map((y) => ({ value: y, label: String(y) }))} style={{ width: 160 }} />
          </Form.Item>
        )}
        <Form.Item label="Menu name" extra="Shown under the year in the menu. Left empty, the file's name is used.">
          <Input value={label} maxLength={60} placeholder={file ? nameOf(file) : "e.g. Complaints"} onChange={(e) => setLabel(e.target.value)} />
        </Form.Item>
        <Form.Item label="Workbook">
          <WorkbookDrop file={file} onFile={setFile} />
        </Form.Item>
      </Form>
      <Text type="secondary" style={{ fontSize: 12 }}>
        Column names, formats (dates, checkboxes, IIS links), merged columns and tab names are worked out from the file and can be changed afterwards in Table settings.
      </Text>
      {error && <Alert type="error" showIcon message={error} style={{ marginTop: 12 }} />}
    </Modal>
  );
};

export default ImportExcelModal;
