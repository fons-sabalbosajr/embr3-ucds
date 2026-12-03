import { useState } from "react";
import { Alert, Button, Card, Checkbox, Col, Empty, InputNumber, List, Popconfirm, Radio, Row, Select, Space, Table, Tag, Tooltip, Typography, Upload } from "antd";
import { CloudUploadOutlined, FileExcelOutlined, InboxOutlined, NumberOutlined, PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import dayjs from "dayjs";
import { message } from "../../shared/feedback";
import ContentLoading from "../../shared/components/ContentLoading";
import { addYear, exportDocket, importFromFolder, importWorkbook, listWorkbooks, nextDocket } from "./legalService";
import { LEGAL_META_KEY, useLegalMeta } from "./useLegalMeta";
import LegalHeader from "./LegalHeader";
import "./legal.css";

const { Text, Paragraph } = Typography;

// ---------------------------------------------------------------------------
// The Legal Docket's tools (3 Dec 2026):
//   Import    the docketing workbook into a year — from data/legal on the
//             server or a file sent from here; the new dockets only, or the
//             ones there given the workbook's values too
//   Export    a year's docket in the workbook's layout
//   Numbers   the next docket number of each province
//   Years     the docket's year containers
// ---------------------------------------------------------------------------

const fmt = (n) => Number(n || 0).toLocaleString("en-US");

export default function LegalTools() {
  const { meta, can, isLoading } = useLegalMeta();
  const queryClient = useQueryClient();
  const years = meta?.years?.map((y) => y.year) || [];
  const latest = years[years.length - 1] || new Date().getFullYear();
  const [year, setYear] = useState(null);
  const [source, setSource] = useState("folder");
  const [file, setFile] = useState(null);
  const [upload, setUpload] = useState(null);
  const [mode, setMode] = useState("new");
  const [provinces, setProvinces] = useState([]);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [exportYear, setExportYear] = useState(null);
  const [exportProvince, setExportProvince] = useState("all");
  const [exporting, setExporting] = useState(false);
  const [newYear, setNewYear] = useState(null);
  const manage = can?.("manage");
  const workbooks = useQuery({ queryKey: ["legal", "workbooks"], queryFn: listWorkbooks, enabled: Boolean(manage) });
  const numbersYear = year || latest;
  const numbers = useQuery({
    queryKey: ["legal", "next-numbers", numbersYear],
    queryFn: async () => Object.fromEntries(await Promise.all(meta.provinces.map(async (p) => [p.key, await nextDocket(numbersYear, p.key).then((n) => n.docketNo).catch(() => null)]))),
    enabled: Boolean(meta && can?.("edit") && years.includes(numbersYear)),
  });

  if (isLoading || !meta) return <ContentLoading />;
  const target = year || (source === "folder" ? workbooks.data?.find((w) => w.file === file)?.year : null) || latest;

  const runImport = async () => {
    setRunning(true);
    setResult(null);
    try {
      const res = source === "upload" ? await importWorkbook(target, { upload, mode, provinces }) : await importFromFolder(target, { file, mode, provinces });
      setResult(res);
      queryClient.invalidateQueries({ queryKey: ["legal"] });
      message.success(`Imported into ${res.year}: ${fmt(res.totals.inserted)} new, ${fmt(res.totals.updated)} updated, ${fmt(res.totals.unchanged)} unchanged.`);
    } catch (e) {
      message.error(e?.response?.data?.message || "The workbook could not be imported.");
    } finally {
      setRunning(false);
    }
  };

  const doExport = async () => {
    setExporting(true);
    try {
      const n = await exportDocket(exportYear || latest, exportProvince);
      message.success(`Exported ${fmt(n)} cases.`);
    } catch (e) {
      message.error(e?.response?.data?.message || "The docket could not be exported.");
    } finally {
      setExporting(false);
    }
  };

  const makeYear = async () => {
    try {
      const list = await addYear(newYear);
      queryClient.setQueryData(LEGAL_META_KEY, (old) => ({ ...old, years: list }));
      window.dispatchEvent(new Event("legal:years-changed"));
      message.success(`The ${newYear} container is ready.`);
      setNewYear(null);
    } catch (e) {
      message.error(e?.response?.data?.message || "The year could not be added.");
    }
  };

  const importCard = (
    <Card size="small" title={<Space><CloudUploadOutlined />Import the docketing workbook</Space>} className="lg-card">
      {!manage ? (
        <Alert type="info" showIcon message="Only an account that manages the Legal Docket imports." />
      ) : (
        <Space direction="vertical" size="middle" style={{ width: "100%" }}>
          <Paragraph type="secondary" style={{ margin: 0 }}>
            The province sheets (AURORA … ZAMBALES) are read by the template&rsquo;s columns: the bands on row 1, the headings on row 2, a case per row from row 3, its docket number linked to its Drive folder. Rows numbered ahead with nothing else on them are not cases. Nothing in the docket is ever removed by an import.
          </Paragraph>
          <Radio.Group value={source} onChange={(e) => setSource(e.target.value)} optionType="button" options={[{ value: "folder", label: "From data/legal on the server" }, { value: "upload", label: "A file from this computer" }]} />
          {source === "folder" ? (
            workbooks.isLoading ? (
              <ContentLoading />
            ) : workbooks.data?.length ? (
              <Radio.Group value={file} onChange={(e) => { setFile(e.target.value); setYear(workbooks.data.find((w) => w.file === e.target.value)?.year || null); }} style={{ width: "100%" }}>
                <List
                  size="small"
                  bordered
                  dataSource={workbooks.data}
                  renderItem={(w) => (
                    <List.Item>
                      <Radio value={w.file}>
                        <FileExcelOutlined /> {w.file} {w.year && <Tag color="purple">{w.year}</Tag>} <Text type="secondary" style={{ fontSize: 12 }}>{(w.size / 1048576).toFixed(1)} MB · {dayjs(w.modifiedAt).format("MMM D, YYYY h:mm A")}</Text>
                      </Radio>
                    </List.Item>
                  )}
                />
              </Radio.Group>
            ) : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No workbook in data/legal on the server." />
            )
          ) : (
            <Upload.Dragger accept=".xlsx" maxCount={1} beforeUpload={(f) => { setUpload(f); const y = Number((/(20\d{2})/.exec(f.name) || [])[1]); if (y) setYear(y); return false; }} onRemove={() => setUpload(null)} fileList={upload ? [{ uid: "1", name: upload.name, status: "done" }] : []}>
              <p className="ant-upload-drag-icon"><InboxOutlined /></p>
              <p className="ant-upload-text">Drop the docketing workbook here, or click to choose it</p>
            </Upload.Dragger>
          )}
          <Row gutter={16}>
            <Col xs={24} md={8}>
              <div className="lg-field__label">Into the year</div>
              <InputNumber min={2000} max={new Date().getFullYear() + 2} value={target} onChange={setYear} style={{ width: "100%" }} />
              {!years.includes(target) && <Text type="secondary" style={{ fontSize: 12 }}>The {target} container is made by the import.</Text>}
            </Col>
            <Col xs={24} md={16}>
              <div className="lg-field__label">The dockets already in the year</div>
              <Radio.Group value={mode} onChange={(e) => setMode(e.target.value)} options={[{ value: "new", label: "Leave them; add the new ones" }, { value: "update", label: "Give them the workbook's values too" }]} />
            </Col>
          </Row>
          <div>
            <div className="lg-field__label">Provinces</div>
            <Checkbox.Group value={provinces} onChange={setProvinces} options={meta.provinces.map((p) => ({ value: p.key, label: p.label }))} />
            <Text type="secondary" style={{ fontSize: 12 }}> {provinces.length ? "" : "(all of them)"}</Text>
          </div>
          <Popconfirm
            title={`Import into ${target}?`}
            description={mode === "update" ? "Cases already in the docket take the workbook's values; each change is written to their history." : "Only dockets not yet in the year are added."}
            okText="Import"
            onConfirm={runImport}
            disabled={source === "folder" ? !file : !upload}
          >
            <Button type="primary" icon={<CloudUploadOutlined />} loading={running} disabled={source === "folder" ? !file : !upload}>
              Import
            </Button>
          </Popconfirm>
          {result && (
            <Table
              size="small"
              bordered
              rowKey="sheet"
              pagination={false}
              dataSource={result.sheets}
              columns={[
                { key: "sheet", dataIndex: "sheet", title: "Sheet" },
                { key: "read", dataIndex: "read", title: "Cases read", align: "right", render: fmt },
                { key: "inserted", dataIndex: "inserted", title: "New", align: "right", render: fmt },
                { key: "updated", dataIndex: "updated", title: "Updated", align: "right", render: fmt },
                { key: "unchanged", dataIndex: "unchanged", title: "Unchanged", align: "right", render: fmt },
                { key: "duplicates", dataIndex: "duplicates", title: "Repeated", align: "right", render: (v, r) => (v ? <Tooltip title={`Docket numbers on two rows — the first kept: ${r.duplicateDockets.join("; ")}`}><Tag color="orange">{v}</Tag></Tooltip> : 0) },
                { key: "problem", dataIndex: "problem", title: "Note", render: (v) => (v ? <Text type="warning">{v}</Text> : null) },
              ]}
            />
          )}
        </Space>
      )}
    </Card>
  );

  return (
    <div className="province-container-card lg-page">
      <LegalHeader title="Legal Docket tools" description="Import and export the docketing workbook, the next docket numbers, and the year containers." />
      <Row gutter={[12, 12]}>
        <Col xs={24} xl={14}>{importCard}</Col>
        <Col xs={24} xl={10}>
          <Space direction="vertical" size="middle" style={{ width: "100%" }}>
            <Card size="small" title={<Space><FileExcelOutlined />Export to Excel</Space>} className="lg-card">
              <Space wrap>
                <Select value={exportYear || latest} onChange={setExportYear} options={years.map((y) => ({ value: y, label: y }))} style={{ width: 100 }} />
                <Select value={exportProvince} onChange={setExportProvince} options={[{ value: "all", label: "All provinces (with CONSOLIDATED)" }, ...meta.provinces.map((p) => ({ value: p.key, label: p.label }))]} style={{ width: 260 }} />
                <Button type="primary" icon={<FileExcelOutlined />} loading={exporting} onClick={doExport}>
                  Export
                </Button>
              </Space>
              <Paragraph type="secondary" style={{ margin: "8px 0 0", fontSize: 12 }}>
                In the workbook&rsquo;s layout: a sheet per province, the bands and headings, each docket number linked to its Drive folder, the days processed as of today.
              </Paragraph>
            </Card>
            {can("edit") && (
              <Card size="small" title={<Space><NumberOutlined />Next docket numbers — {numbersYear}</Space>} className="lg-card" extra={<Button size="small" type="text" icon={<ReloadOutlined />} onClick={() => numbers.refetch()} />}>
                <Table
                  size="small"
                  rowKey="key"
                  pagination={false}
                  loading={numbers.isLoading}
                  dataSource={meta.provinces}
                  columns={[
                    { key: "label", dataIndex: "label", title: "Province" },
                    { key: "code", dataIndex: "code", title: "Code", width: 70 },
                    { key: "next", title: "Next number", render: (_, p) => <span className="lg-docket is-strong">{numbers.data?.[p.key] || "—"}</span> },
                  ]}
                />
                <Text type="secondary" style={{ fontSize: 12 }}>The Legal unit&rsquo;s counter, shared with ERMS: a number is given only when a case is opened.</Text>
              </Card>
            )}
            <Card size="small" title="Year containers" className="lg-card">
              <Space wrap style={{ marginBottom: 8 }}>
                {years.map((y) => (
                  <Tag key={y} color="purple">{y}</Tag>
                ))}
              </Space>
              {manage && (
                <Space>
                  <InputNumber min={2000} max={new Date().getFullYear() + 2} placeholder="Year" value={newYear} onChange={setNewYear} />
                  <Button icon={<PlusOutlined />} disabled={!newYear || years.includes(newYear)} onClick={makeYear}>
                    Add the container
                  </Button>
                </Space>
              )}
            </Card>
          </Space>
        </Col>
      </Row>
    </div>
  );
}
