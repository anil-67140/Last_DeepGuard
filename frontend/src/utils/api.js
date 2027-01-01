import axios from "axios";
import { createClient } from "@supabase/supabase-js";

// ── Supabase Client ──
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL || "https://placeholder.supabase.co",
  import.meta.env.VITE_SUPABASE_ANON_KEY || "placeholder",
);

// ── Axios API Client ──
const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || "http://localhost:4000/api",
  timeout: 300000,
});

// ── A superadmin looking at one organization ──
// The chosen organization is sent with every request; the backend then answers with that organization's data only,
// read-only, and ignores the header for everyone who is not a superadmin. Kept per browser tab. Opening and leaving an
// organization reloads the app, so nothing of the previous one can stay on the screen or in memory.
const VIEW_KEY = "dg.viewOrg";
export function viewedOrg() {
  try {
    return sessionStorage.getItem(VIEW_KEY);
  } catch {
    return null;
  }
}
export function clearViewedOrg() {
  try {
    sessionStorage.removeItem(VIEW_KEY);
  } catch {
    /* storage blocked: nothing was stored */
  }
}
export function openOrgView(orgId, path = "/dashboard") {
  sessionStorage.setItem(VIEW_KEY, orgId);
  window.location.assign(path);
}
export function leaveOrgView(path = "/platform") {
  clearViewedOrg();
  window.location.assign(path);
}
const viewHeader = () => (viewedOrg() ? { "X-View-Org": viewedOrg() } : {});

// Auto-attach Supabase JWT
api.interceptors.request.use(async (config) => {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  if (session?.access_token) {
    config.headers.Authorization = `Bearer ${session.access_token}`;
  }
  if (!config.headers["X-View-Org"]) Object.assign(config.headers, viewHeader());
  return config;
});

// Turn any failure into an Error with a readable message, but KEEP `response` and `status` on it: pages use
// `err.response` to tell "server said no" (show the real error) apart from "server unreachable" (offline / demo).
// Before, the response was thrown away here, so every check like `e.response?.status === 429` was always false.
api.interceptors.response.use(
  (res) => res,
  async (err) => {
    let serverMsg = err.response?.data?.error;
    // Downloads use responseType "blob", so a JSON error body arrives as a Blob — read it to get the real message.
    const data = err.response?.data;
    if (!serverMsg && typeof Blob !== "undefined" && data instanceof Blob) {
      try {
        serverMsg = JSON.parse(await data.text())?.error;
      } catch {
        /* not JSON */
      }
    }
    let msg = serverMsg;
    if (!msg) {
      if (err.code === "ECONNABORTED")
        msg = "The request timed out — the server is busy, please try again.";
      else if (!err.response)
        msg =
          "Cannot reach the DeepGuard server. Check that the backend is running.";
      else msg = err.message || "Request failed";
    }
    const e = new Error(msg);
    e.response = err.response;
    e.status = err.response?.status;
    e.isNetworkError = !err.response;
    if (e.isNetworkError && !axios.isCancel(err))
      window.dispatchEvent(new Event("dg:network-error"));
    return Promise.reject(e);
  },
);

/** Save a Blob as a file. The object URL is released a moment later — revoking it straight after click()
 *  cancels the download in some browsers (Firefox / Safari). */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

// Fetch what the signed-in account may do: its organization, its role there (null = in no organization yet) and
// whether it is a platform superadmin. Decided by the backend.
// Takes the access token explicitly and uses plain axios on purpose: it is called from inside
// supabase.auth.onAuthStateChange, where calling supabase.auth.getSession() (what the `api`
// interceptor does) can deadlock. Returns null if the backend can't be reached.
export async function fetchAccess(accessToken) {
  try {
    const { data } = await axios.get(
      `${import.meta.env.VITE_API_URL || "http://localhost:4000/api"}/auth/me`,
      { headers: { Authorization: `Bearer ${accessToken}`, ...viewHeader() }, timeout: 10000 },
    );
    if (!data.viewing) clearViewedOrg(); // left over from another account in this tab
    return {
      role: data.role || null,
      superadmin: !!data.superadmin,
      viewing: !!data.viewing,
      organization: data.organization || null,
    };
  } catch (err) {
    if (err.response?.data?.code === "VIEW_ORG_NOT_FOUND" && viewedOrg()) {
      clearViewedOrg(); // it was deleted meanwhile: back to the normal account
      return fetchAccess(accessToken);
    }
    return null;
  }
}

export async function fetchRole(accessToken) {
  return (await fetchAccess(accessToken))?.role || null;
}

// ── API Methods ──
export const authAPI = {
  me: () => api.get("/auth/me"),
  login: (email, password) => api.post("/auth/login", { email, password }),
  register: (email, password, role) =>
    api.post("/auth/register", { email, password, role }),
  logout: () => api.post("/auth/logout"),
};

export const uploadAPI = {
  uploadFile: (formData, onProgress) =>
    api.post("/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress: (e) =>
        onProgress?.(Math.round((e.loaded / e.total) * 100)),
    }),
  getJobs: () => api.get("/upload/jobs"),
  getJobStatus: (jobId) => api.get(`/upload/jobs/${jobId}`),
  // Is the GNN option usable? Open to every logged-in user (the admin-only /admin/gnn/status gave auditors a 403).
  getGnnStatus: () => api.get("/upload/gnn-status"),
};

export const analysisAPI = {
  getJobTransactions: (jobId, params) =>
    api.get(`/analysis/job/${jobId}`, { params }),
  getTransaction: (txId, jobId) =>
    api.get(`/analysis/transaction/${encodeURIComponent(txId)}`, { params: { jobId } }),
  exportJob: (jobId, format = "csv", filter) =>
    api.get(`/analysis/job/${jobId}/export`, {
      params: { format, filter },
      responseType: "blob",
    }),
};

export const graphAPI = {
  getTransactionGraph: (txId, depth = 3, jobId, direction = "both") =>
    api.get(`/graph/transaction/${txId}`, {
      params: { depth, jobId, direction },
    }),
  getJobNetworks: (jobId) => api.get(`/graph/job/${jobId}/networks`),
  getAccountProfile: (account, jobId) =>
    api.get(`/graph/account/${encodeURIComponent(account)}`, {
      params: { jobId },
    }),
};

export const reportAPI = {
  // orgId: only for a superadmin, the organization the file belongs to (when it is not the one being viewed)
  generateReport: (jobId, orgId) =>
    api.get(`/reports/generate/${jobId}`, {
      responseType: "blob",
      headers: orgId ? { "X-View-Org": orgId } : {},
    }),
  // FR-11: verify a report's evidence hash hasn't drifted since generation
  verifyReport: (jobId) => api.get(`/reports/verify/${jobId}`),
};

export const dashboardAPI = {
  getOverview: () => api.get("/dashboard/overview"),
  // FR-12: model accuracy + system/processing-time analytics
  getPerformance: () => api.get("/dashboard/performance"),
};

// Case management + investigator feedback (see backend-node/src/routes/case.routes.js)
const caseUrl = (jobId, txId) =>
  `/cases/${encodeURIComponent(jobId)}/${encodeURIComponent(txId)}`;
export const caseAPI = {
  summary: () => api.get("/cases/summary"),
  list: (params) => api.get("/cases", { params }),
  get: (jobId, txId) => api.get(caseUrl(jobId, txId)),
  update: (jobId, txId, change) => api.patch(caseUrl(jobId, txId), change),
  bulk: (items, change) => api.post("/cases/bulk", { items, ...change }),
  sar: (jobId, txId) => api.get(`${caseUrl(jobId, txId)}/sar`),
  assignees: (jobId) => api.get("/cases/assignees", { params: { jobId } }),
  exportLabels: () => api.get("/cases/labels/export", { responseType: "blob" }),
  worklist: (params) => api.get("/cases/worklist", { params }),
  accounts: (params) => api.get("/cases/accounts", { params }),
};

// Alert triage of the organization: team capacity, escalation cut-off, AML rules, suppressions
// Base currency and conversion rates of the organization
export const currencyAPI = {
  get: () => api.get("/currency"),
  save: (update, reason) => api.put("/currency", { ...update, reason }),
};

export const triageAPI = {
  settings: () => api.get("/triage/settings"),
  save: (settings, reason) => api.put("/triage/settings", { ...settings, reason }),
  reapply: () => api.post("/triage/reapply"),
  reapplyStatus: () => api.get("/triage/reapply"),
  suppressions: () => api.get("/triage/suppressions"),
  addSuppression: (payload) => api.post("/triage/suppressions", payload),
  removeSuppression: (id) => api.delete(`/triage/suppressions/${id}`),
};

export const accountAPI = {
  list: (params) => api.get("/accounts", { params }), // riskiest accounts first
  profile: (account, jobId) =>
    api.get(`/accounts/${encodeURIComponent(account)}`, { params: { jobId } }),
};

export const adminAPI = {
  getAllJobs: () => api.get("/admin/jobs"),
  getStats: () => api.get("/admin/stats"),
  // FR-13: Manage Users
  getUsers: () => api.get("/admin/users"),
  createUser: (payload) => api.post("/admin/users", payload),
  updateUserRole: (userId, role) =>
    api.patch(`/admin/users/${userId}/role`, { role }),
  deleteUser: (userId) => api.delete(`/admin/users/${userId}`),
  // FR-14: Manage AI Models
  getModelConfig: () => api.get("/admin/model-config"),
  updateModelConfig: (payload, reason) => api.patch("/admin/model-config", { ...payload, reason }),
  // the organization's own threshold: { ensemble_threshold, threshold_costs? } or { use_platform: true }
  updateOrgThreshold: (payload) => api.patch("/admin/threshold", payload),
  // …and model weights: { ensemble_weights } or { use_platform: true }
  updateOrgWeights: (payload) => api.patch("/admin/weights", payload),
  getModelHistory: () => api.get("/admin/model-config/history"),
  // FR-15: System Logs
  getLogs: (params) => api.get("/admin/logs", { params }),
  // audit trail: { email, action, from, to, page, limit }
  getAudit: (params) => api.get("/admin/audit", { params }),
  getAuditFilters: () => api.get("/admin/audit/filters"),
  // FR-18: Bulk Processing Queue
  getQueueStatus: () => api.get("/admin/queue/status"),
  // FR-20: Data Backup & Recovery
  getBackups: () => api.get("/admin/backups"),
  runBackup: () => api.post("/admin/backups/run"),
  getBackupStatus: () => api.get("/admin/backups/status"),
  restoreBackup: (name) =>
    api.post(`/admin/backups/${encodeURIComponent(name)}/restore`),
  deleteBackup: (name) =>
    api.delete(`/admin/backups/${encodeURIComponent(name)}`),
  downloadBackup: (name) =>
    api.get(`/admin/backups/${encodeURIComponent(name)}/download`, {
      responseType: "blob",
    }),
  // GNN
  getGnnStatus: () => api.get("/admin/gnn/status"),
};

// Platform console (superadmin): organizations and their members
export const platformAPI = {
  organizations: () => api.get("/platform/organizations"),
  createOrganization: (payload) => api.post("/platform/organizations", payload),
  updateOrganization: (orgId, payload) => api.patch(`/platform/organizations/${orgId}`, payload),
  deleteOrganization: (orgId) => api.delete(`/platform/organizations/${orgId}`),
  activity: (orgId) => api.get(`/platform/organizations/${orgId}/activity`),
  members: (orgId) => api.get(`/platform/organizations/${orgId}/members`),
  addMember: (orgId, payload) => api.post(`/platform/organizations/${orgId}/members`, payload),
  setMemberRole: (orgId, userId, role) => api.patch(`/platform/organizations/${orgId}/members/${userId}`, { role }),
  removeMember: (orgId, userId) => api.delete(`/platform/organizations/${orgId}/members/${userId}`),
  unassigned: () => api.get("/platform/unassigned"),
  superadmins: () => api.get("/platform/superadmins"),
  addSuperadmin: (email) => api.post("/platform/superadmins", { email }),
  removeSuperadmin: (email) => api.delete(`/platform/superadmins/${encodeURIComponent(email)}`),
  audit: () => api.get("/platform/audit"),
};

export default api;
