import axios from "axios";
import { API_BASE } from "../config/api";

const ax = axios.create({
  withCredentials: true,
});

// Field Configs
// Introspection + Import
// PDF Forms

// Activity Logs
export const getActivityLogs = async (params = {}) => {
  const res = await ax.get(`${API_BASE}/dev/activity-logs`, { params });
  return res.data;
};

export const updateActivityLog = async (id, data) => {
  const res = await ax.put(`${API_BASE}/dev/activity-logs/${id}`, data);
  return res.data;
};

export const deleteActivityLog = async (id) => {
  const res = await ax.delete(`${API_BASE}/dev/activity-logs/${id}`);
  return res.data;
};

/** Audit entries made by no current account: counted with dryRun (the default), removed without. */
export const purgeNonHumanLogs = async ({ dryRun = true } = {}) => {
  const res = await ax.post(`${API_BASE}/dev/activity-logs/purge-non-human`, { dryRun });
  return res.data;
};

/** System Settings › Overview & maintenance: the application at a glance. */
export const getDevOverview = async () => {
  const res = await ax.get(`${API_BASE}/dev/overview`);
  return res.data;
};

/** The Document Portal's public link: held ("coming soon") or open, and the day it opens. */
export const getPortalLaunch = async () => {
  const res = await ax.get(`${API_BASE}/dev/portal/launch`);
  return res.data;
};
export const savePortalLaunch = async (body) => {
  const res = await ax.put(`${API_BASE}/dev/portal/launch`, body);
  return res.data;
};

/** Forget the server's short-lived caches; each is read again on demand. */
export const clearServerCaches = async () => {
  const res = await ax.post(`${API_BASE}/dev/caches/clear`);
  return res.data;
};
