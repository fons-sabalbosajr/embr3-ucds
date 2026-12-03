import { useEffect, useState } from "react";
import { Alert, Button, Col, Modal, Row, Segmented, Space, Spin, Tag, Tooltip, Typography } from "antd";
import { FolderAddOutlined, NumberOutlined, PlusOutlined } from "@ant-design/icons";
import { message } from "../../shared/feedback";
import { createCase, nextDocket } from "./legalService";
import { useLegalMeta } from "./useLegalMeta";
import FieldInput, { AddressBuilder } from "./FieldInput";
import { openDrive } from "./driveAccess";
import { blank } from "./legalFormat";

const { Text } = Typography;

// ---------------------------------------------------------------------------
// Opening a case (3 Dec 2026): the province, then the essentials of the case
// as the NOV and the report give them. The docket number is the system's —
// the next of the province and year, from the Legal unit's own counter (the
// one ERMS issues from), shown before and given on saving, so two clerks
// opening cases at once never share one. The rest is encoded in the case
// window that opens next.
// ---------------------------------------------------------------------------

const ESSENTIALS = ["company", "municipality", "address", "natureOfBusiness", "iisNo", "dateReported", "reportType", "caseHandler", "novIssued", "dateDocketed", "modeOfService", "vPd1586", "vRa9275", "vRa8749", "vHazwaste", "vToxicChem", "vRa9003", "driveUrl"];
const today = () => new Date().toISOString().slice(0, 10);

export default function NewCaseModal({ open, year, province: fixedProvince, onClose, onCreated }) {
  const { meta, field, choices } = useLegalMeta();
  const [province, setProvince] = useState(fixedProvince || null);
  const [values, setValues] = useState({});
  const [next, setNext] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setProvince(fixedProvince || null);
    setValues({ dateDocketed: today() });
  }, [open, fixedProvince]);

  // The number this case would get, read again when the province changes.
  useEffect(() => {
    if (!open || !province) return setNext(null);
    let live = true;
    setNext({ loading: true });
    nextDocket(year, province)
      .then((n) => live && setNext(n))
      .catch((e) => live && setNext({ error: e?.response?.data?.message || "The next number could not be read." }));
    return () => {
      live = false;
    };
  }, [open, province, year]);

  if (!meta) return null;
  const required = meta.settings.required || [];
  const missing = required.filter((k) => blank(values[k]));
  const set = (k, v) => setValues((s) => ({ ...s, [k]: v }));
  const fill = (filled, item) => {
    const empty = Object.entries(filled).filter(([k, v]) => v && blank(values[k]));
    if (!empty.length) return;
    setValues((s) => ({ ...s, ...Object.fromEntries(empty) }));
    message.info(`Filled ${empty.map(([k]) => field[k]?.label.toLowerCase()).join(", ")} from ${item.source === "register" ? `the register (${item.serial})` : "the docket"}.`);
  };

  const save = async () => {
    if (!province) return message.error("Choose the province.");
    if (missing.length) return message.error(`Fill in ${missing.map((k) => field[k]?.label).join(", ")}.`);
    setSaving(true);
    try {
      const made = await createCase(year, province, values);
      message.success(`${made.docketNo} opened for ${made.company}.`);
      onCreated?.(made);
    } catch (e) {
      message.error(e?.response?.data?.message || "The case could not be opened.");
    } finally {
      setSaving(false);
    }
  };

  const folder = province ? meta.settings.driveFolders?.[province] : "";
  return (
    <Modal
      className="lg-modal"
      open={open}
      onCancel={onClose}
      width={980}
      destroyOnHidden
      title={
        <Space>
          <PlusOutlined />
          Open a case — {year}
        </Space>
      }
      footer={
        <Space style={{ width: "100%", justifyContent: "space-between" }}>
          <Text type="secondary" style={{ fontSize: 12 }}>
            The rest — the conference, the order, payments — is encoded in the case window that opens next.
          </Text>
          <Space>
            <Button onClick={onClose}>Cancel</Button>
            <Button type="primary" icon={<NumberOutlined />} loading={saving} disabled={!province} onClick={save}>
              Open the case{next?.docketNo ? ` as ${next.docketNo}` : ""}
            </Button>
          </Space>
        </Space>
      }
    >
      <Space direction="vertical" size="middle" style={{ width: "100%" }}>
        <div className="lg-new-head">
          <div>
            <div className="lg-field__label">Province</div>
            {fixedProvince ? (
              <Tag color="purple">{meta.provinces.find((p) => p.key === fixedProvince)?.label}</Tag>
            ) : (
              <Segmented value={province || undefined} onChange={setProvince} options={meta.provinces.map((p) => ({ value: p.key, label: p.label }))} />
            )}
          </div>
          <div className="lg-new-docket">
            <div className="lg-field__label">Docket number</div>
            {!province ? (
              <Text type="secondary">Choose the province</Text>
            ) : next?.loading ? (
              <Spin size="small" />
            ) : next?.error ? (
              <Text type="danger">{next.error}</Text>
            ) : (
              <Tooltip title="The next number of the province and year. It is given when the case is saved — another clerk saving first takes this one, and this case the next.">
                <span className="lg-docket is-strong is-preview">{next?.docketNo}</span>
              </Tooltip>
            )}
          </div>
          {folder && (
            <Button icon={<FolderAddOutlined />} onClick={() => openDrive(folder)}>
              Make its folder on Google Drive
            </Button>
          )}
        </div>
        {!province ? (
          <Alert type="info" showIcon message="Choose the province first: the municipalities, the case handlers and the docket number are the province's." />
        ) : (
          <Row gutter={[16, 10]} className="lg-form">
            {ESSENTIALS.map((k) => field[k]).filter(Boolean).map((f) => {
              const wide = ["company", "address", "driveUrl"].includes(f.key) || f.type === "multi";
              return (
                <Col key={f.key} xs={24} md={wide ? 24 : 12} xl={wide ? (f.type === "multi" ? 12 : 24) : 8}>
                  <div className="lg-field">
                    <div className="lg-field__label">
                      <Tooltip title={f.hint}>
                        <span>
                          {f.label}
                          {required.includes(f.key) && <span className="lg-required"> *</span>}
                        </span>
                      </Tooltip>
                    </div>
                    <FieldInput field={f} value={values[f.key]} onChange={(v) => set(f.key, v)} onFill={fill} choices={choices(f, province)} year={year} province={province} status={required.includes(f.key) && blank(values[f.key]) ? "error" : undefined} />
                    {/* The address from the app's built-in barangays, the barangay's centre as the coordinates. */}
                    {f.key === "address" && (
                      <AddressBuilder
                        provinceLabel={meta.provinces.find((p) => p.key === province)?.label}
                        town={values.municipality}
                        onApply={(v, point) =>
                          setValues((s) => ({ ...s, ...v, ...(point && blank(s.latitude) && blank(s.longitude) ? { latitude: point.latitude, longitude: point.longitude } : {}) }))
                        }
                      />
                    )}
                  </div>
                </Col>
              );
            })}
          </Row>
        )}
      </Space>
    </Modal>
  );
}
