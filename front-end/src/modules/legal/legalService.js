import axios from "axios";
import { API_BASE } from "../../config/api";

// ---------------------------------------------------------------------------
// The Legal Docket's API (server modules/legal/routes.js).
// ---------------------------------------------------------------------------

const client = axios.create({ baseURL: `${API_BASE}/legal`, withCredentials: true });

export const getMeta = async () => (await client.get("/meta")).data;
export const addYear = async (year) => (await client.post("/years", { year })).data.years;
export const saveSettings = async (settings) => (await client.put("/settings", settings)).data.settings;

export const listCases = async (year, province) => (await client.get(`/${year}/cases`, { params: { province } })).data.cases;
export const getCase = async (year, id) => (await client.get(`/${year}/cases/${id}`)).data.case;
export const caseHistory = async (year, id) => (await client.get(`/${year}/cases/${id}/history`)).data.history;
export const createCase = async (year, province, values) => (await client.post(`/${year}/cases`, { province, values })).data.case;
export const updateCase = async (year, id, values) => (await client.patch(`/${year}/cases/${id}`, { values })).data;
export const deleteCase = async (year, id) => (await client.delete(`/${year}/cases/${id}`)).data;
export const nextDocket = async (year, province) => (await client.get(`/${year}/next-docket`, { params: { province } })).data;
export const suggest = async (year, field, q, province) => (await client.get(`/${year}/suggest`, { params: { field, q, province } })).data.items;
export const activity = async (year, params) => (await client.get(`/${year}/activity`, { params })).data.items;

export const summary = async (year) => (await client.get(`/${year}/summary`)).data;
export const tcSchedule = async (year, params) => (await client.get(`/${year}/tc`, { params })).data.items;

export const listWorkbooks = async () => (await client.get("/workbooks")).data.workbooks;
// A workbook sent from the computer.
export const importWorkbook = async (year, { upload, mode, provinces }) => {
  const form = new FormData();
  if (upload) form.append("file", upload);
  form.append("mode", mode || "new");
  if (provinces?.length) form.append("provinces", provinces.join(","));
  return (await client.post(`/${year}/import`, form, { timeout: 10 * 60 * 1000 })).data;
};
// A workbook already in data/legal is named, not sent.
export const importFromFolder = async (year, { file, mode, provinces }) =>
  (await client.post(`/${year}/import`, { file, mode, provinces: provinces?.join(",") }, { timeout: 10 * 60 * 1000 })).data;

/** Save a response's file (Excel) as the browser's download. */
export function saveBlob(res, fallback) {
  const name = /filename="([^"]+)"/.exec(res.headers["content-disposition"] || "")?.[1] || fallback;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return Number(res.headers["x-export-rows"]) || 0;
}
export const exportDocket = async (year, province) =>
  saveBlob(await client.get(`/${year}/export.xlsx`, { params: { province }, responseType: "blob", timeout: 5 * 60 * 1000 }), `${year} DOCKETING SYSTEM.xlsx`);

export const getCheck = async (year) => (await client.get(`/${year}/check`)).data;
export const runCheck = async (year) => (await client.post(`/${year}/check`, {}, { timeout: 5 * 60 * 1000 })).data.report;
export const applyFixes = async (year, body) => (await client.post(`/${year}/check/apply`, body)).data;
export const undoFixes = async (year, ids) => (await client.post(`/${year}/check/undo`, { ids })).data;

export const listTables = async (year) => (await client.get(`/${year}/tables`)).data.items;
export const createTable = async (year, label, kind = "table") => (await client.post(`/${year}/tables`, { label, kind })).data.item;
export const renameTable = async (year, id, label) => (await client.patch(`/${year}/tables/${id}`, { label })).data.item;
export const removeTable = async (year, id) => (await client.delete(`/${year}/tables/${id}`)).data;

/** The custom-table API of a year's Legal table, in the shape CustomTable takes (ucds/custom/customTableService). */
export const legalTableService = (year) => {
  const t = (id) => `/${year}/tables/${id}`;
  return {
    readTable: async (id) => (await client.get(`${t(id)}/content`)).data,
    saveColumns: async (id, columns) => (await client.put(`${t(id)}/columns`, { columns })).data.columns,
    addRows: async (id, rows) => (await client.post(`${t(id)}/rows`, { rows })).data,
    updateRow: async (id, rowId, values) => (await client.patch(`${t(id)}/rows/${rowId}`, { values })).data.row,
    deleteRows: async (id, ids) => (await client.post(`${t(id)}/rows/delete`, { ids })).data,
    exportTable: async (id, { headers, rows, totals }) =>
      saveBlob(await client.post(`${t(id)}/export.xlsx`, { headers, rows, totals }, { responseType: "blob", timeout: 5 * 60 * 1000 }), "table.xlsx") || rows.length,
  };
};

// The Google account a legal user opens the case folders with (driveAccess.jsx).
export const setDriveEmail = async (email) => (await client.put("/me/drive-email", { email })).data.driveEmail;

// The cases matched with the Universe Central DB, for a legal user's approval (server matchService.js).
export const listMatches = async (year, params) => (await client.get(`/${year}/matches`, { params })).data;
export const scanMatches = async (year) => (await client.post(`/${year}/matches/scan`, {}, { timeout: 5 * 60 * 1000 })).data;
export const decideMatch = async (year, id, decision, fill = true) => (await client.post(`/${year}/matches/${id}/decide`, { decision, fill })).data;
export const unlinkCase = async (year, caseId) => (await client.post(`/${year}/cases/${caseId}/unlink`)).data;

// The name a legal user presides under at technical conferences (their TC alarm).
export const setOfficerName = async (name) => (await client.put("/me/officer", { name })).data.officerName;
// The dashboard's figures (server reports.dashboard).
export const dashboard = async (year) => (await client.get(`/${year}/dashboard`)).data;
// The cases ticked in a table, as the workbook (POST …/export.xlsx { ids }).
export const exportSelected = async (year, ids) =>
  saveBlob(await client.post(`/${year}/export.xlsx`, { ids }, { responseType: "blob", timeout: 5 * 60 * 1000 }), `${year} DOCKETING SYSTEM - selected.xlsx`);
// Who holds the Legal Docket (Settings › Access).
export const legalAccessList = async () => (await client.get("/access")).data;

// The documents ERMS Legal filed under a case's docket number (3 Dec 2026).
export const caseErmsDocuments = async (year, id) => (await client.get(`/${year}/cases/${id}/erms-documents`)).data;
