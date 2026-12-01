import { useEffect, useMemo, useRef, useState } from "react";
import { AutoComplete, Button, Checkbox, ConfigProvider, DatePicker, Form, Input, Popconfirm, Space, Tabs, Tag } from "antd";
import { CloseOutlined, DeleteOutlined, EditOutlined, SaveOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import customParseFormat from "dayjs/plugin/customParseFormat";
import FloatingModal from "../../../shared/components/FloatingModal";
import { Field, Section, Value } from "../province/tabpanes/RecordForm";
import { UCDS_ACCENT } from "../ucdsColors";
import { FormattedValue, asBool, blank, columnTabs, formatDay, formatText } from "./datasetFormat";

dayjs.extend(customParseFormat);

// ---------------------------------------------------------------------------
// A year table's row, viewed and edited in tabs (1 Dec 2026), in the
// Monitoring Plan record window's look: the row's Serial No and name in the
// title bar, its columns in tabs — the workbook's own header bands ("General
// information", "Applicable laws"…) or, without them, General information /
// Permits and clearances / Monitoring / Other details, as Table settings say —
// each a section of labelled fields, and the row's actions at the foot.
//
// Editing (1 Dec 2026): a date column takes a date picker (MM/DD/YYYY); a
// text column suggests the values the sheet already holds as it is typed in
// (GET …/values, from the server's sheet memory), so names, places and
// remarks are spelled one way; numbers, IIS numbers and links are typed.
//
// Editing keeps every tab mounted and saves the row's whole data with the
// changes over it, so a value on a tab never opened is never lost.
// ---------------------------------------------------------------------------

const DAY_FORMATS = ["MM/DD/YYYY", "M/D/YYYY", "YYYY-MM-DD", "M/D/YY"];

/** A date field that keeps the table's MM/DD/YYYY. */
export const DayField = ({ value, onChange }) => {
  const shown = formatDay(value);
  const day = shown ? dayjs(shown, DAY_FORMATS, true) : null;
  return (
    <DatePicker
      value={day && day.isValid() ? day : null}
      format="MM/DD/YYYY"
      placeholder={!day && value ? String(value) : "MM/DD/YYYY"}
      onChange={(d) => onChange?.(d ? d.format("MM/DD/YYYY") : null)}
      style={{ width: "100%" }}
    />
  );
};

/**
 * A text field that suggests the column's values already in the sheet,
 * those starting with what is typed first, most used first, each with how
 * many rows hold it.
 */
const SuggestInput = ({ value, onChange, column, suggest, placeholder }) => {
  const [options, setOptions] = useState([]);
  const timer = useRef(null);
  const asked = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const look = (q) => {
    if (!suggest) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      asked.current = q;
      const items = await suggest(column, q).catch(() => []);
      if (asked.current !== q) return; // something newer was typed
      setOptions(
        items
          .filter((i) => i.value !== q)
          .map((i) => ({
            value: i.value,
            label: (
              <span className="ds-suggest">
                <span className="ds-suggest-text">{i.value}</span>
                <span className="ds-suggest-count">{i.count}</span>
              </span>
            ),
          })),
      );
    }, 180);
  };
  return (
    <AutoComplete
      value={value == null ? "" : String(value)}
      onChange={onChange}
      options={options}
      onSearch={look}
      onFocus={() => look(value == null ? "" : String(value))}
      placeholder={placeholder}
      allowClear
      style={{ width: "100%" }}
    />
  );
};

/** A date column, or a column named a date whose value reads as one (or is empty). */
const DATE_LABEL = /\b(date|dated|deadline|expir\w*|valid until)\b/i;
const isDateField = (c, v) => {
  if (c.format === "date") return true;
  if (c.format !== "text" || !DATE_LABEL.test(`${c.label} ${c.key}`)) return false;
  if (blank(v)) return true;
  const d = dayjs(formatDay(v), DAY_FORMATS, true);
  return d.isValid();
};
const SUGGEST = new Set(["text", undefined, null, ""]);

const isLong = (c, v) => c.format === "url" || String(c.label).length > 42 || formatText(v, c.format).length > 70;
const MONO = new Set(["date", "iis", "number", "amount"]);

/** One field: its value as text when viewing, the input its format calls for when editing. */
function RecordField({ column: c, value, editing, suggest }) {
  const date = isDateField(c, value);
  const md = !date && isLong(c, value) ? 24 : 12;
  if (!editing) {
    return (
      <Field label={c.label} hint={c.hidden ? "hidden in the table" : undefined} md={md}>
        <Value mono={MONO.has(c.format) || date}>{blank(value) ? null : <FormattedValue value={value} format={c.format} />}</Value>
      </Field>
    );
  }
  if (c.format === "checkbox") {
    return (
      <Field label={c.label} md={md} box>
        <Form.Item name={c.key} valuePropName="checked" noStyle>
          <Checkbox>{c.label}</Checkbox>
        </Form.Item>
      </Field>
    );
  }
  return (
    <Field label={c.label} hint={c.hidden ? "hidden in the table" : undefined} md={md} box>
      <Form.Item name={c.key} noStyle>
        {date ? (
          <DayField />
        ) : md === 24 ? (
          <Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} placeholder={c.label} />
        ) : SUGGEST.has(c.format) ? (
          <SuggestInput column={c.key} suggest={suggest} placeholder={c.label} />
        ) : (
          <Input allowClear placeholder={c.format === "iis" ? "R3-2026-000000" : c.label} />
        )}
      </Form.Item>
    </Field>
  );
}

export default function DatasetRecordWindow({ record, columns, sheetLabel, serial, title, canEdit, busy, suggest, onClose, onEdit, onCancelEdit, onSave, onDelete }) {
  const [form] = Form.useForm();
  const [tab, setTab] = useState(null);
  const row = record?.row || null;
  const editing = Boolean(record?.editing);
  const tabs = useMemo(() => columnTabs(columns), [columns]);

  // The form starts from the row (checkboxes as true / false) each time the window opens or changes mode.
  useEffect(() => {
    if (!record) return;
    const values = row ? { ...row.data } : {};
    for (const c of columns) if (c.format === "checkbox" && values[c.key] != null) values[c.key] = asBool(values[c.key]) === true;
    form.resetFields();
    form.setFieldsValue(values);
    setTab((t) => (t && tabs.some((x) => x.name === t) ? t : tabs[0]?.name || null));
  }, [record, row, columns, form, tabs]);

  const accent = {
    components: {
      Tabs: {
        itemHoverColor: UCDS_ACCENT,
        itemSelectedColor: UCDS_ACCENT,
        itemActiveColor: UCDS_ACCENT,
        inkBarColor: UCDS_ACCENT,
        titleFontSize: 15,
      },
    },
  };
  const filled = (cols) => cols.filter((c) => !blank(row?.data?.[c.key])).length;

  const save = (values) => onSave?.(row ? { ...row.data, ...values } : values);

  return (
    <FloatingModal
      open={record !== null}
      title={
        <span>
          <span className="ds-record-serial">{row ? `${serial ? String(row.data?.[serial] ?? "") || `#${row.n}` : `#${row.n}`}` : "New row"}</span>
          <strong>{row ? title : sheetLabel}</strong>
        </span>
      }
      extra={
        sheetLabel ? (
          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
            {sheetLabel}
          </Tag>
        ) : null
      }
      onCancel={onClose}
      width={1180}
      height="min(88vh, 920px)"
      maxHeight="min(88vh, 920px)"
      bodyStyle={{
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
      }}
      resizable={false}
      top={32}
      className="ucds-record-modal"
    >
      {record && (
        <div className="ucds-record ds-record">
          <Form form={form} component={false} onFinish={save}>
            <ConfigProvider theme={accent}>
              <Tabs
                className="ucds-record-tabs"
                activeKey={tab || undefined}
                onChange={setTab}
                items={tabs.map((t) => ({
                  key: t.name,
                  // Every tab mounted while editing, so all its fields are in the form.
                  forceRender: editing,
                  label: (
                    <span>
                      {t.name}
                      {!editing && row && (
                        <span className="ds-tab-count">
                          {filled(t.columns)}/{t.columns.length}
                        </span>
                      )}
                    </span>
                  ),
                  children: (
                    <div className={`rf rf-roomy ${editing ? "is-editing" : "is-viewing"}`}>
                      <Section title={t.name}>
                        {t.columns.map((c) => (
                          <RecordField key={c.key} column={c} value={row?.data?.[c.key]} editing={editing} suggest={suggest} />
                        ))}
                      </Section>
                    </div>
                  ),
                }))}
              />
            </ConfigProvider>
          </Form>

          {/* The row's actions, fixed at the foot of the window. */}
          <div className="ucds-record-footer">
            <span className="ucds-record-footer__note">
              {editing ? (row ? "Editing — save to keep the changes." : `A new row on ${sheetLabel}.`) : canEdit ? "Viewing. Edit to change the row." : "Viewing (read only)."}
            </span>
            <Space size={8} wrap>
              {editing ? (
                <>
                  <Button icon={<CloseOutlined />} onClick={onCancelEdit}>
                    Cancel
                  </Button>
                  <Button type="primary" icon={<SaveOutlined />} loading={busy} onClick={() => form.submit()}>
                    Save
                  </Button>
                </>
              ) : (
                canEdit && (
                  <>
                    <Popconfirm title="Delete this row?" description="It is removed from this year's table. It cannot be undone." okText="Delete" okButtonProps={{ danger: true }} onConfirm={onDelete}>
                      <Button danger icon={<DeleteOutlined />}>
                        Delete
                      </Button>
                    </Popconfirm>
                    <Button type="primary" icon={<EditOutlined />} onClick={onEdit}>
                      Edit
                    </Button>
                  </>
                )
              )}
            </Space>
          </div>
        </div>
      )}
    </FloatingModal>
  );
}
