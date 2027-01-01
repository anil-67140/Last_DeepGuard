import React, { useState, useEffect } from "react";
import { adminAPI, saveBlob } from "../utils/api";
import { useSelector } from "react-redux";
import { canAuth, useCan } from "../utils/permissions";
import { useSearchParams } from "react-router-dom";
import {
  PageHeader,
  Notice,
  LoadError,
  SkeletonStats,
  SkeletonTable,
  SkeletonLine,
} from "../components/ui";
import toast from "react-hot-toast";
import CostThreshold from "../components/CostThreshold";
import { scoreText } from "../utils/costThreshold";
import {
  Users,
  Database,
  Activity,
  Shield,
  Loader2,
  Trash2,
  Save,
  Sliders,
  ScrollText,
  LayoutGrid,
  UserPlus,
  Network,
  ListOrdered,
  Download,
  RotateCcw,
  Settings as SettingsIcon,
  Filter,
  Coins,
  History,
} from "lucide-react";
import TriageTab from "./admin/TriageTab";
import CurrencyTab from "./admin/CurrencyTab";
import AuditTab from "./admin/AuditTab";
import { formatDuration, getJobTiming } from "../utils/duration";
import { breakdownText } from "../components/JobTime";
import { formatDistanceToNow } from "date-fns";

// Organization admins manage their own organization (overview, users, logs, its queue) and can view the model
// settings; the platform superadmin changes the shared model settings and runs the whole-database backups.
const TABS = [
  { id: "overview", label: "Overview", icon: LayoutGrid, permission: "admin:users" },
  { id: "users", label: "Users", icon: Users, permission: "admin:users" },
  { id: "triage", label: "Alert triage", icon: Filter, permission: "triage:manage" },
  { id: "currency", label: "Currencies", icon: Coins, permission: "currency:manage" },
  { id: "models", label: "AI Models", icon: Sliders, permission: "admin:models" },
  { id: "queue", label: "Queue", icon: ListOrdered, permission: "admin:queue" },
  { id: "backups", label: "Backups", icon: Database, permission: "admin:backups" },
  { id: "audit", label: "Audit log", icon: History, permission: "admin:logs" },
  { id: "logs", label: "System Logs", icon: ScrollText, permission: "admin:logs" },
];

// Catches any render-time crash in whatever tab is currently showing (e.g. an
// API response in an unexpected shape) and shows the actual error instead of
// a silent blank page — React unmounts the WHOLE surrounding tree on an
// uncaught render error by default, and without this boundary one tab's bug
// could blank out the tab bar too, making it look like the entire Admin
// panel (not just that tab) had simply vanished. `resetKey` forces a fresh
// mount (another chance to render) when the admin switches tabs.
class TabErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }
  render() {
    if (this.state.error) {
      return (
        <div className="card border border-red-800/40">
          <p className="text-sm text-red-300 font-semibold mb-1">
            This tab couldn't render
          </p>
          <p className="text-xs text-red-400 font-mono mb-2">
            {this.state.error.message}
          </p>
          <p className="text-xs text-slate-500">
            Usually means the backend returned something unexpected (check the
            Node console for the actual API response). Other tabs are
            unaffected.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function AdminPage() {
  // The open tab lives in the URL (?tab=users), so a refresh or a shared link opens the same tab.
  const [params, setParams] = useSearchParams();
  const auth = useSelector((s) => s.auth);
  const tabs = TABS.filter((t) => canAuth(auth, t.permission));
  const first = tabs[0]?.id || "overview";
  const tab = tabs.some((t) => t.id === params.get("tab")) ? params.get("tab") : first;
  const setTab = (id) => setParams(id === first ? {} : { tab: id }, { replace: true });
  const orgName = auth.organization?.name;

  return (
    <div className="page">
      <PageHeader
        icon={SettingsIcon}
        title="Admin panel"
        eyebrow={orgName && auth.role === "admin" ? orgName : auth.superadmin ? "Platform" : undefined}
        sub={
          auth.role === "admin"
            ? `Manage ${orgName || "your organization"}'s users, its processing queue and its logs${auth.superadmin ? ", plus the shared AI model settings and backups" : ""}.`
            : "The shared AI model settings, the processing queue of every organization, and the database backups."
        }
      />

      <div className="flex items-center gap-1 border-b border-slate-700 overflow-x-auto w-full">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            aria-pressed={tab === id}
            className={`flex items-center gap-1.5 px-3.5 py-2.5 -mb-px text-[13px] font-medium whitespace-nowrap border-b-2 transition-colors ${tab === id ? "border-[var(--accent)] text-white" : "border-transparent text-slate-400 hover:text-white"}`}
          >
            <Icon className="w-3.5 h-3.5" />
            {label}
          </button>
        ))}
      </div>

      <TabErrorBoundary resetKey={tab}>
        {tab === "overview" && <OverviewTab />}
        {tab === "users" && <UsersTab />}
        {tab === "triage" && <TriageTab />}
        {tab === "currency" && <CurrencyTab />}
        {tab === "models" && <ModelsTab />}
        {tab === "queue" && <QueueTab />}
        {tab === "backups" && <BackupsTab />}
        {tab === "audit" && <AuditTab />}
        {tab === "logs" && <LogsTab />}
      </TabErrorBoundary>
    </div>
  );
}

/** Change history of the shared model settings (who, when, why, old → new). */
function ModelHistory({ rows }) {
  const fmt = (x) =>
    x
      ? `threshold ${Number(x.ensemble_threshold).toFixed(3)} · ${Object.entries(x.ensemble_weights || {})
          .filter(([, w]) => Number(w) > 0)
          .map(([k, w]) => `${k} ${Number(w).toFixed(2)}`)
          .join(", ")}`
      : "—";
  return (
    <div className="card-glass">
      <h3 className="text-sm font-semibold text-white mb-1">Change history</h3>
      <p className="text-xs text-slate-400 mb-4">Every change of the platform's default threshold or weights, newest first.</p>
      {rows === null ? (
        <SkeletonLine w="w-2/3" />
      ) : rows.length === 0 ? (
        <p className="text-xs text-slate-500">No change recorded yet: the model runs with the validated settings.</p>
      ) : (
        <ul className="space-y-3">
          {rows.map((r, i) => (
            <li key={i} className="text-xs border-l-2 border-slate-700 pl-3">
              <p className="text-slate-300">
                <span className="font-medium text-slate-100">{r.by || "unknown"}</span> ·{" "}
                {r.at ? formatDistanceToNow(new Date(r.at), { addSuffix: true }) : ""}
              </p>
              <p className="text-slate-400 mt-0.5">{r.reason || <em>no reason recorded (change made before reasons were required)</em>}</p>
              <p className="text-slate-500 mt-0.5 font-mono text-[11px]">
                {fmt(r.before)} → {fmt(r.after)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// Overview
// ─────────────────────────────────────────────
function OverviewTab() {
  const [stats, setStats] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = () =>
    Promise.all([adminAPI.getStats(), adminAPI.getAllJobs()])
      .then(([s, j]) => {
        setStats(s.data);
        setJobs(Array.isArray(j.data) ? j.data : []);
        setError(null);
      })
      .catch(setError)
      .finally(() => setLoading(false));
  // Live view of what everyone is uploading: quick refresh while a file is being processed, slower otherwise.
  const running = jobs.some((j) => !["completed", "failed"].includes(j.status));
  useEffect(() => {
    load();
    const t = setInterval(
      () => document.visibilityState === "visible" && load(),
      running ? 4000 : 20000,
    );
    return () => clearInterval(t);
  }, [running]);

  if (loading)
    return (
      <div className="space-y-4">
        <SkeletonStats n={3} className="grid grid-cols-1 sm:grid-cols-3 gap-4" />
        <SkeletonTable rows={5} cols={7} />
      </div>
    );

  if (!stats) return <LoadError error={error} onRetry={load} />;

  return (
    <div className="space-y-6">
      {error && (
        <Notice tone="warn">
          Couldn’t refresh ({error.message}) Showing the last loaded data.
        </Notice>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
        {[
          {
            icon: Database,
            label: "Total Jobs",
            value: stats?.totalJobs || 0,
            color: "sky",
          },
          {
            icon: Activity,
            label: "Total Transactions",
            value: (stats?.totalTransactions || 0).toLocaleString(),
            color: "green",
          },
          {
            icon: Shield,
            label: "Total Fraud Found",
            value: (stats?.totalFraud || 0).toLocaleString(),
            color: "red",
          },
        ].map(({ icon: Icon, label, value, color }) => (
          <div key={label} className="card flex items-center gap-4">
            <div
              className={`w-10 h-10 rounded-lg flex items-center justify-center
              ${color === "sky" ? "bg-sky-500/10 text-sky-400" : color === "green" ? "bg-green-500/10 text-green-400" : "bg-red-500/10 text-red-400"}`}
            >
              <Icon className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs text-slate-400">{label}</p>
              <p className="text-xl font-bold text-white">{value}</p>
            </div>
          </div>
        ))}
      </div>

      <div className="card-glass">
        <h3 className="text-sm font-semibold text-white mb-4">All Jobs</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700">
                {[
                  "Job ID",
                  "File",
                  "Uploaded by",
                  "Total",
                  "Flagged",
                  "Status",
                  "Took",
                  "Created",
                ].map((h) => (
                  <th
                    key={h}
                    className="text-left px-3 py-2 text-slate-400 font-semibold"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr
                  key={job.jobId}
                  className="border-b border-slate-800/50 hover:bg-slate-800/40"
                >
                  <td className="px-3 py-2 font-mono text-slate-300">
                    {job.jobId?.slice(0, 8)}…
                  </td>
                  <td className="px-3 py-2 text-slate-200 max-w-36 truncate">
                    {job.originalName}
                  </td>
                  <td className="px-3 py-2 text-slate-300" title={job.userId}>
                    <span className="block max-w-48 truncate">
                      {job.uploadedBy?.email || "removed account"}
                    </span>
                    {job.uploadedBy?.role && (
                      <span className="text-slate-500 capitalize">
                        {job.uploadedBy.role}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-200">
                    {(job.totalTransactions || 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-red-400 font-semibold">
                    {(job.flaggedCount || 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        job.status === "completed"
                          ? "bg-green-500/10 text-green-400"
                          : job.status === "failed"
                            ? "bg-red-500/10 text-red-400"
                            : "bg-amber-500/10 text-amber-400"
                      }`}
                    >
                      {job.status}
                      {!["completed", "failed"].includes(job.status) &&
                        ` ${Math.round(job.progress || 0)}%`}
                    </span>
                  </td>
                  <td
                    className="px-3 py-2 text-slate-300 tabular-nums whitespace-nowrap"
                    title={breakdownText(job) || undefined}
                  >
                    {job.status === "completed" || job.status === "failed"
                      ? formatDuration(getJobTiming(job).tookMs)
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-400">
                    {formatDistanceToNow(new Date(job.createdAt), {
                      addSuffix: true,
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// FR-13: Manage Users
// ─────────────────────────────────────────────
function UsersTab() {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const [error, setError] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({
    email: "",
    password: "",
    role: "auditor",
  });

  const load = () => {
    setLoading(true);
    adminAPI
      .getUsers()
      .then((r) => {
        setUsers(Array.isArray(r.data) ? r.data : []);
        setError(null);
      })
      .catch((err) =>
        // only a real server answer can be a Supabase-key problem; "server unreachable" is not
        setError({ message: err.message, offline: !!err.isNetworkError }),
      )
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    if (!form.email) {
      toast.error("Email is required");
      return;
    }
    // the password is only needed for a brand-new account; someone who already signed up is just added
    if (form.password && form.password.length < 6) {
      toast.error("Password must be at least 6 characters");
      return;
    }
    setCreating(true);
    try {
      const { data } = await adminAPI.createUser(form);
      toast.success(data?.created === false ? `${form.email} added to your organization` : `User ${form.email} created`);
      setForm({ email: "", password: "", role: "auditor" });
      setShowForm(false);
      load();
    } catch (err) {
      toast.error(
        "Failed to create user: " + (err.response?.data?.error || err.message),
      );
    } finally {
      setCreating(false);
    }
  };

  const handleRoleChange = async (userId, role) => {
    setSavingId(userId);
    try {
      await adminAPI.updateUserRole(userId, role);
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, role } : u)),
      );
      toast.success("Role updated");
    } catch (err) {
      toast.error("Failed to update role: " + err.message);
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (userId, email) => {
    if (!window.confirm(`Remove user ${email}? This cannot be undone.`)) return;
    try {
      await adminAPI.deleteUser(userId);
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      toast.success("User removed");
    } catch (err) {
      toast.error("Failed to remove user: " + err.message);
    }
  };

  if (loading) return <SkeletonTable rows={5} cols={5} />;

  return (
    <div className="space-y-4">
      <div className="card-glass">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">User Accounts</h3>
          <div className="flex items-center gap-3">
            <p className="text-xs text-slate-500">
              {users.length} user{users.length !== 1 ? "s" : ""}
            </p>
            <button
              onClick={() => setShowForm((s) => !s)}
              className="btn-primary text-xs flex items-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              Add User
            </button>
          </div>
        </div>

        {showForm && (
          <form
            onSubmit={handleCreate}
            className="mt-4 p-4 bg-slate-800/50 rounded-lg flex flex-wrap items-end gap-3"
          >
            <div>
              <label className="block text-xs text-slate-400 mb-1">Email</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) =>
                  setForm((f) => ({ ...f, email: e.target.value }))
                }
                placeholder="user@example.com"
                className="input text-xs h-8 w-56"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">
                Password <span className="text-slate-500">(new accounts)</span>
              </label>
              <input
                type="text"
                value={form.password}
                onChange={(e) =>
                  setForm((f) => ({ ...f, password: e.target.value }))
                }
                placeholder="leave empty if they signed up"
                className="input text-xs h-8 w-40"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Role</label>
              <select
                value={form.role}
                onChange={(e) =>
                  setForm((f) => ({ ...f, role: e.target.value }))
                }
                className="bg-slate-700 border border-slate-600 rounded-lg text-xs px-2 py-1.5 h-8 text-white"
              >
                <option value="admin">admin</option>
                <option value="auditor">auditor</option>
                <option value="analyst">analyst</option>
              </select>
            </div>
            <button
              type="submit"
              disabled={creating}
              className="btn-primary text-xs flex items-center gap-1.5 h-8"
            >
              {creating ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <UserPlus className="w-3 h-3" />
              )}
              Create
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="btn-secondary text-xs h-8"
            >
              Cancel
            </button>
          </form>
        )}
      </div>

      <div className="card-glass">
        {error && (
          <div className="bg-amber-950/30 border border-amber-800/40 rounded-lg p-3 mb-4">
            {error.offline ? (
              <p className="text-xs text-amber-300">{error.message}</p>
            ) : (
              <p className="text-xs text-amber-300">
                Could not reach Supabase admin API:{" "}
                {String(error.message).replace(/\.+$/, "")}. Make sure{" "}
                <code className="font-mono">SUPABASE_SERVICE_KEY</code> in the
                backend's <code className="font-mono">.env</code> is the{" "}
                <strong>service_role</strong> key, not the anon key.
              </p>
            )}
          </div>
        )}

        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700">
                {[
                  "Email",
                  "Role",
                  "Confirmed",
                  "Last Sign-in",
                  "Created",
                  "",
                ].map((h) => (
                  <th
                    key={h}
                    className="text-left px-3 py-2 text-slate-400 font-semibold"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr
                  key={u.id}
                  className="border-b border-slate-800/50 hover:bg-slate-800/40"
                >
                  <td className="px-3 py-2 text-slate-200">{u.email}</td>
                  <td className="px-3 py-2">
                    <select
                      value={u.role}
                      disabled={savingId === u.id}
                      onChange={(e) => handleRoleChange(u.id, e.target.value)}
                      className="bg-slate-700 border border-slate-600 rounded-lg text-xs px-2 py-1 text-white"
                    >
                      <option value="admin">admin</option>
                      <option value="auditor">auditor</option>
                      <option value="analyst">analyst</option>
                    </select>
                  </td>
                  <td className="px-3 py-2">
                    {u.confirmed ? (
                      <span className="text-green-400">✓ Confirmed</span>
                    ) : (
                      <span className="text-slate-500">Pending</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-400">
                    {u.lastSignInAt
                      ? formatDistanceToNow(new Date(u.lastSignInAt), {
                          addSuffix: true,
                        })
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-400">
                    {u.createdAt
                      ? formatDistanceToNow(new Date(u.createdAt), {
                          addSuffix: true,
                        })
                      : "—"}
                  </td>
                  <td className="px-3 py-2">
                    <button
                      onClick={() => handleDelete(u.id, u.email)}
                      className="p-1.5 rounded-lg hover:bg-red-500/10 text-slate-400 hover:text-red-400 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
              {users.length === 0 && !error && (
                <tr>
                  <td
                    colSpan={6}
                    className="px-3 py-8 text-center text-slate-500"
                  >
                    No users found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────
// FR-14: Manage AI Models
// ─────────────────────────────────────────────
function ModelsTab() {
  const viewing = useSelector((s) => s.auth.viewing);
  const canEditModel = useCan("admin:modelsEdit") && !viewing; // the platform's settings
  const canEditOwn = useCan("org:model"); // the organization's own threshold and weights
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [threshold, setThreshold] = useState(0.48);
  const [weights, setWeights] = useState({
    xgboost: 1.0,
    autoencoder: 0,
    isolation_forest: 0,
  });
  const [gnnStatus, setGnnStatus] = useState(null);
  const [gnnLoading, setGnnLoading] = useState(true);
  // governance: every change of the shared model settings needs a written reason and is kept in a history
  const [reason, setReason] = useState("");
  const [history, setHistory] = useState(null);
  const loadHistory = () =>
    adminAPI
      .getModelHistory()
      .then((r) => setHistory(r.data))
      .catch(() => setHistory([]));
  useEffect(() => {
    loadHistory();
  }, []);
  const needReason = () => {
    if (reason.trim().length >= 10) return false;
    toast.error("Write why you change the model settings (at least 10 characters) before saving");
    document.getElementById("model-change-reason")?.focus();
    return true;
  };

  useEffect(() => {
    adminAPI
      .getModelConfig()
      .then((r) => {
        setConfig(r.data);
        setThreshold(r.data.ensemble_threshold);
        setWeights(r.data.ensemble_weights);
        setError(null);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));

    adminAPI
      .getGnnStatus()
      .then((r) => setGnnStatus(r.data))
      .catch(() => setGnnStatus({ available: false }))
      .finally(() => setGnnLoading(false));
  }, []);

  const forOrg = config?.scope === "organization";
  const canEdit = forOrg ? canEditOwn : canEditModel;
  const weightSum = Object.values(weights).reduce(
    (a, b) => a + Number(b || 0),
    0,
  );

  // costs: the two amounts it was chosen with, when it comes from "Threshold by cost"
  const saveThreshold = (value, costs) =>
    applyThreshold({
      ensemble_threshold: value,
      ...(costs ? { threshold_costs: costs } : {}),
    });
  const applyThreshold = async (change) => {
    if (!forOrg && needReason()) return;
    setSaving(true);
    try {
      const res = await (forOrg ? adminAPI.updateOrgThreshold(change) : adminAPI.updateModelConfig(change, reason.trim()));
      setConfig((c) => ({ ...c, ...res.data }));
      setThreshold(res.data.ensemble_threshold);
      if (!forOrg) {
        setReason("");
        loadHistory();
      }
      toast.success("Threshold updated");
    } catch (err) {
      toast.error("Failed: " + err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveWeights = async () => {
    if (Math.abs(weightSum - 1) > 0.01) {
      toast.error(
        `Weights must sum to 1.0 (currently ${weightSum.toFixed(2)})`,
      );
      return;
    }
    applyWeights({
      ensemble_weights: Object.fromEntries(Object.entries(weights).map(([k, v]) => [k, Number(v) || 0])),
    });
  };
  const applyWeights = async (change) => {
    if (!forOrg && needReason()) return;
    setSaving(true);
    try {
      const res = await (forOrg ? adminAPI.updateOrgWeights(change) : adminAPI.updateModelConfig(change, reason.trim()));
      setConfig((c) => ({ ...c, ...res.data }));
      setWeights(res.data.ensemble_weights);
      if (!forOrg) {
        setReason("");
        loadHistory();
      }
      toast.success("Ensemble weights updated");
    } catch (err) {
      toast.error("Failed: " + err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleGnnWeight = (enable) => {
    setWeights((w) => {
      const next = { ...w };
      if (enable) {
        // Carve out 20% for the GNN from xgboost's share, rather than just
        // appending a weight that would push the sum above 1.0 and force
        // the admin to manually rebalance everything before they can save.
        const take = Math.min(0.2, Number(next.xgboost || 0));
        next.xgboost = Number((Number(next.xgboost || 0) - take).toFixed(2));
        next.gnn = take;
      } else {
        next.xgboost = Number(
          (Number(next.xgboost || 0) + Number(next.gnn || 0)).toFixed(2),
        );
        delete next.gnn;
      }
      return next;
    });
  };

  if (loading)
    return (
      <div className="space-y-4">
        <SkeletonStats n={3} className="grid grid-cols-1 sm:grid-cols-3 gap-4" />
        <SkeletonTable rows={4} cols={4} />
      </div>
    );

  if (error) {
    return (
      <div className="card-glass">
        <p className="text-xs text-amber-300">
          Could not reach the AI Engine config endpoint: {error}. Make sure the
          AI Engine (FastAPI, port 8000) is running.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Notice
        tone="info"
        action={
          forOrg && config.own_threshold && canEditOwn ? (
            <button
              type="button"
              className="btn-secondary text-xs whitespace-nowrap"
              disabled={saving}
              onClick={() => applyThreshold({ use_platform: true })}
            >
              Use platform default
            </button>
          ) : null
        }
      >
        {!forOrg
          ? "This is the platform's default threshold. It applies to organizations that have not set their own."
          : config.own_threshold
            ? `This organization uses its own threshold${config.threshold_updated_by ? `, set by ${config.threshold_updated_by}` : ""}. The platform default is ${scoreText(config.platform_threshold * 100)} / 100.`
            : "This organization uses the platform's default threshold until its admin sets its own."}
      </Notice>
      {!forOrg && canEdit && (
        <div className="card-glass">
          <label htmlFor="model-change-reason" className="text-sm font-semibold text-white">
            Reason for the change
          </label>
          <p className="text-xs text-slate-400 mt-1 mb-3">
            These settings apply to every organization that has not set its own. Moving the threshold trades missed fraud against
            false alarms (see Model performance → Operating points), so each change is kept with its reason, the old
            and the new values. Prefer changing an organization's team capacity (Alert triage) over the model threshold.
          </p>
          <textarea
            id="model-change-reason"
            className="input w-full text-xs min-h-[64px]"
            maxLength={1000}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Validation on the March data showed precision 0.91 at 0.52; approved by the compliance head on 12 March"
          />
        </div>
      )}
      {config && (
        <CostThreshold
          key={JSON.stringify(config.threshold_costs)}
          config={config}
          canEdit={canEdit}
          saving={saving}
          onApply={saveThreshold}
        />
      )}
      <fieldset disabled={!canEdit} className="min-w-0 disabled:opacity-90">
      <div className="card-glass">
        <h3 className="text-sm font-semibold text-white mb-1">
          Set the threshold by hand
        </h3>
        <p className="text-xs text-slate-400 mb-4">
          A transaction is flagged as fraud when its risk score is at or above
          this value. The default (0.48) is the F1-optimal threshold tuned on
          the validation period for the final XGBoost + Autoencoder model. Lower
          = more sensitive (more flags, more false positives); higher =
          stricter. See Performance Analytics → Operating points for the
          precision/recall trade-offs.
        </p>
        <div className="flex items-center gap-4 max-w-lg">
          <input
            type="range"
            min="0.001"
            max="0.9"
            step="0.001"
            aria-label="Fraud threshold"
            value={threshold}
            onChange={(e) => setThreshold(e.target.value)}
            className="flex-1"
          />
          <span className="text-sm font-bold text-white w-16 text-right">
            {Number(threshold).toFixed(threshold < 0.01 ? 4 : 3)}
          </span>
          <button
            onClick={() => saveThreshold(parseFloat(threshold))}
            disabled={saving}
            className="btn-primary text-xs flex items-center gap-1.5 flex-shrink-0"
          >
            {saving ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Save className="w-3 h-3" />
            )}
            Save
          </button>
        </div>
      </div>
      </fieldset>

      <fieldset disabled={!canEdit} className="space-y-6 min-w-0 disabled:opacity-90">
      <div className="card-glass">
        <h3 className="text-sm font-semibold text-white mb-1">
          Ensemble Weights
        </h3>
        <p className="text-xs text-slate-300 mb-2">
          {!forOrg
            ? "These are the platform's default weights, for organizations that have not set their own."
            : config.own_weights
              ? `This organization uses its own weights${config.weights_updated_by ? `, set by ${config.weights_updated_by}` : ""}.`
              : "This organization uses the platform's default weights until its admin sets its own."}{" "}
          New weights apply to files analysed from then on.
        </p>
        <p className="text-xs text-slate-400 mb-4">
          How much each model contributes to the final risk score. Must sum to
          1.0. The default is 100% XGBoost (the Autoencoder is already an input
          feature of it, and the ablation showed extra blending adds nothing).
          If you change the weights, re-tune the threshold above — the Isolation
          Forest / Autoencoder scores use a different 0–1 scale than the XGBoost
          probability. Current sum:{" "}
          <span
            className={
              Math.abs(weightSum - 1) > 0.01
                ? "text-red-400 font-bold"
                : "text-green-400 font-bold"
            }
          >
            {weightSum.toFixed(2)}
          </span>
        </p>
        <div className="space-y-3 max-w-lg">
          {Object.entries(weights).map(([model, val]) => (
            <div key={model} className="flex items-center gap-3">
              <span className="text-xs text-slate-300 w-32 capitalize">
                {model.replace("_", " ")}
              </span>
              <input
                type="number"
                min="0"
                max="1"
                step="0.01"
                value={val}
                onChange={(e) =>
                  setWeights((w) => ({ ...w, [model]: e.target.value }))
                }
                className="input text-xs h-8 w-24"
              />
            </div>
          ))}
        </div>
        {gnnStatus?.available && !("gnn" in weights) && (
          <button
            onClick={() => toggleGnnWeight(true)}
            className="btn-secondary text-xs mt-3 flex items-center gap-1.5"
          >
            <Network className="w-3 h-3" /> Add GNN to the ensemble
          </button>
        )}
        {"gnn" in weights && (
          <button
            onClick={() => toggleGnnWeight(false)}
            className="text-xs text-slate-500 hover:text-red-400 mt-2 underline"
          >
            Remove GNN from the ensemble
          </button>
        )}
        <button
          onClick={handleSaveWeights}
          disabled={saving}
          className="btn-primary text-xs flex items-center gap-1.5 mt-4"
        >
          {saving ? (
            <Loader2 className="w-3 h-3 animate-spin" />
          ) : (
            <Save className="w-3 h-3" />
          )}
          Save Weights
        </button>
        {forOrg && config.own_weights && canEditOwn && (
          <button
            type="button"
            className="btn-secondary text-xs mt-2"
            disabled={saving}
            onClick={() => applyWeights({ use_platform: true })}
          >
            Use platform weights
          </button>
        )}
        {"gnn" in weights && (
          <p className="text-xs text-slate-500 mt-2">
            A "gnn" weight here only takes effect for jobs uploaded with the GNN
            option checked (Upload page) — it has no effect on jobs that didn't
            request it.
          </p>
        )}
      </div>

      <div className="card-glass">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-sm font-semibold text-white flex items-center gap-2">
            <Network className="w-4 h-4 text-purple-400" /> Graph Neural Network
            (GNN)
          </h3>
          {!gnnLoading && (
            <span
              className={`px-2 py-0.5 rounded-full text-xs font-semibold
              ${gnnStatus?.available ? "bg-purple-500/10 text-purple-300" : "bg-slate-700 text-slate-400"}`}
            >
              {gnnStatus?.available ? "Available" : "Not loaded"}
            </span>
          )}
        </div>

        {gnnLoading ? (
          <Loader2 className="w-4 h-4 text-slate-500 animate-spin mt-2" />
        ) : gnnStatus?.available ? (
          <div className="space-y-3 mt-3">
            <p className="text-xs text-slate-400">
              An optional extra: an edge-aware graph neural network, trained
              separately from the core detector, that scores transactions using
              the account-connection graph. It works on a whole batch/period
              graph (batch analysis, not real-time), so use it as an
              investigation aid next to the network graph. Selectable per-upload
              from the Upload page, or blended into the score above.
            </p>
            <div className="grid grid-cols-2 gap-3 max-w-md">
              {[
                ["Architecture", gnnStatus.architecture || "GINE"],
                ["Layers", gnnStatus.n_layers],
                ["Hidden dim", gnnStatus.hidden_dim],
                ["Decision threshold", gnnStatus.threshold?.toFixed(4)],
                ["Edge features", gnnStatus.edge_feature_count],
                ["Node features", gnnStatus.node_feature_count],
              ].map(([label, value]) => (
                <div
                  key={label}
                  className="flex justify-between text-xs bg-slate-800/50 rounded-lg px-3 py-2"
                >
                  <span className="text-slate-400">{label}</span>
                  <span className="text-slate-200 font-medium">
                    {value ?? "—"}
                  </span>
                </div>
              ))}
            </div>
            {gnnStatus.test_performance && (
              <div className="text-xs text-slate-500">
                Test performance (from training):{" "}
                {Object.entries(gnnStatus.test_performance)
                  .map(
                    ([k, v]) =>
                      `${k}=${typeof v === "number" ? v.toFixed(4) : v}`,
                  )
                  .join(", ")}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-3 bg-slate-800/50 rounded-lg p-3 space-y-2">
            <p className="text-xs text-slate-400">
              The GNN isn't loaded on the AI Engine right now — the rest of the
              platform (Autoencoder + XGBoost + Isolation Forest signal) is
              completely unaffected by this.
            </p>
            <p className="text-xs text-slate-500">
              It needs no extra packages beyond PyTorch (already required). Make
              sure the folder
              <code className="mx-1">
                ai-engine/saved_models/deepguard_gnn_results/models/
              </code>
              (from the GNN notebook) exists, then restart the AI Engine and
              look for the startup line "✅ GNN loaded" (or the specific error).
            </p>
          </div>
        )}
      </div>

      {config?.model_performance && (
        <div className="card-glass">
          <h3 className="text-sm font-semibold text-white mb-3">
            Model Performance (from training)
          </h3>
          <p className="text-xs text-slate-500">
            Full evaluation tables and figures:
            ai-engine/saved_models/deepguard_training_results/ (tables/ and
            figures/).
          </p>
        </div>
      )}
      </fieldset>
      <ModelHistory rows={history} />
    </div>
  );
}

// ─────────────────────────────────────────────
// FR-18: Bulk Processing Queue
// ─────────────────────────────────────────────
const fmtBytes = (b) => {
  const n = Number(b || 0);
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${n} B`;
};
const STAGE = {
  queued: "Waiting in line",
  parsing: "Reading the file",
  analyzing: "Scoring with the AI models",
  completed: "Done",
  failed: "Failed",
};

function QueueTab() {
  const [status, setStatus] = useState(null);
  const [error, setError] = useState(null);

  // Polls every 3 s while something is running (4 s when idle), only while the tab is visible, never two requests at
  // once, and backs off (up to 60 s) when the backend is struggling.
  useEffect(() => {
    let alive = true,
      inFlight = false,
      delay = 3000,
      timer;
    const schedule = () => {
      if (alive) timer = setTimeout(tick, delay);
    };
    const tick = async () => {
      if (document.hidden || inFlight) return schedule();
      inFlight = true;
      try {
        const r = await adminAPI.getQueueStatus();
        if (alive) {
          setStatus(r.data);
          setError(null);
          delay = (r.data?.jobs || []).length ? 3000 : 4000;
        }
      } catch (e) {
        if (alive)
          setError(
            e.response?.status === 429
              ? "Too many requests — slowing down"
              : e.message,
          );
        delay = Math.min(delay * 2, 60000);
      } finally {
        inFlight = false;
        schedule();
      }
    };
    const onVisible = () => {
      if (!document.hidden) {
        clearTimeout(timer);
        tick();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  if (!status && error) return <Notice tone="warn">Could not reach the backend: {error}</Notice>;
  if (!status)
    return (
      <div className="space-y-4">
        <SkeletonStats n={4} />
        <SkeletonTable rows={3} cols={4} />
      </div>
    );

  const jobs = status.jobs || [];
  const recent = status.recent || [];
  const allTime = status.allTime || {};
  const cards = [
    { label: "Running now", value: status.active, tone: "text-sky-300", note: `up to ${status.concurrency} at once` },
    { label: "Waiting", value: status.waiting, tone: "text-amber-300", note: "start automatically" },
    { label: "Completed", value: allTime.completed ?? status.completed, tone: "text-emerald-300", note: "all time" },
    { label: "Failed", value: allTime.failed ?? status.failed, tone: "text-red-300", note: "all time" },
  ];

  return (
    <div className="space-y-4">
      {error && <Notice tone="warn">Live updates paused: {error}</Notice>}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c) => (
          <div key={c.label} className="card">
            <p className="text-xs text-slate-400">{c.label}</p>
            <p className={`text-3xl font-semibold tabular-nums mt-1 ${c.tone}`}>{c.value ?? 0}</p>
            <p className="text-[11px] text-slate-500 mt-1">{c.note}</p>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="flex items-start justify-between gap-4 flex-wrap mb-4">
          <div>
            <h3 className="section-title">In the queue</h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Files being analysed right now and the ones waiting their turn. Updates every few seconds.
            </p>
          </div>
          <span
            className="chip"
            title={
              status.mode === "redis"
                ? "Jobs are stored in Redis, so waiting files survive a server restart."
                : "Set REDIS_URL in the backend .env for a queue that survives restarts."
            }
          >
            {status.mode === "redis" ? "Redis queue" : "In-memory queue"} · {status.concurrency} at a time
          </span>
        </div>
        {jobs.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            Nothing is running. New uploads start immediately.
          </p>
        ) : (
          <div className="space-y-2">
            {jobs.map((j) => {
              const waiting = j.queueState === "waiting" || j.status === "queued";
              const p = Math.max(2, Math.min(100, j.progress || 0));
              return (
                <div key={j.jobId} className="p-3 rounded-lg border border-slate-700 bg-slate-950">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{j.originalName}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {fmtBytes(j.fileSize)} · uploaded {formatDistanceToNow(new Date(j.createdAt), { addSuffix: true })}
                        {j.totalTransactions ? ` · ${Number(j.processedTransactions || 0).toLocaleString()} / ${Number(j.totalTransactions).toLocaleString()} rows` : ""}
                      </p>
                    </div>
                    <span className={`badge ${waiting ? "badge-medium" : "badge-low"} whitespace-nowrap`}>
                      {waiting ? (j.position ? `#${j.position} in line` : "Waiting") : STAGE[j.status] || j.status}
                    </span>
                  </div>
                  {!waiting && (
                    <div className="mt-2.5 flex items-center gap-3">
                      <div className="h-1.5 flex-1 rounded-sm bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-sm transition-all duration-700" style={{ width: `${p}%`, background: "var(--accent)" }} />
                      </div>
                      <span className="text-[11px] tabular-nums text-slate-400 w-9 text-right">{p}%</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {recent.length > 0 && (
        <div className="card">
          <h3 className="section-title mb-3">Recently finished</h3>
          <div className="overflow-x-auto">
            <table className="dg-table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Result</th>
                  <th className="!text-right">Rows</th>
                  <th className="!text-right">Flagged</th>
                  <th className="!text-right">Took</th>
                  <th>Finished</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((j) => (
                  <tr key={j.jobId}>
                    <td className="max-w-[260px] truncate text-slate-200" title={j.originalName}>{j.originalName}</td>
                    <td>
                      <span className={`badge ${j.status === "completed" ? "badge-low" : "badge-critical"}`} title={j.errorMessage || ""}>
                        {j.status === "completed" ? "Completed" : "Failed"}
                      </span>
                    </td>
                    <td className="text-right tabular-nums">{Number(j.totalTransactions || 0).toLocaleString()}</td>
                    <td className="text-right tabular-nums text-amber-300">{Number(j.flaggedCount || 0).toLocaleString()}</td>
                    <td className="text-right tabular-nums text-slate-400">{j.processingTimeMs ? formatDuration(j.processingTimeMs) : "—"}</td>
                    <td className="text-slate-400 whitespace-nowrap">
                      {formatDistanceToNow(new Date(j.completedAt || j.createdAt), { addSuffix: true })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// FR-20: Data Backup and Recovery
// ─────────────────────────────────────────────
function BackupsTab() {
  const [backups, setBackups] = useState([]);
  const [loading, setLoading] = useState(true);
  const [op, setOp] = useState(null); // live state of a running backup / restore
  const [error, setError] = useState(null);

  const load = () =>
    adminAPI
      .getBackups()
      .then((r) => {
        setBackups(Array.isArray(r.data) ? r.data : []);
        setError(null);
      })
      .catch((e) => setError(e.message))
      .finally(() => setLoading(false));

  // Backups and restores run on the server in the background; follow them here until they finish.
  const follow = () => {
    let stopped = false;
    const poll = async () => {
      if (stopped) return;
      try {
        const { data } = await adminAPI.getBackupStatus();
        setOp(data);
        if (data.running) return void setTimeout(poll, 1000);
        if (data.error)
          toast.error(`${data.op === "restore" ? "Restore" : "Backup"} failed: ${data.error}`);
        else if (data.op === "restore")
          toast.success(`Restore complete — ${Object.entries(data.result?.restored || {}).map(([k, v]) => `${v.toLocaleString()} ${k}`).join(", ") || "nothing to restore"}`);
        else if (data.op === "backup") toast.success("Backup created");
        load();
      } catch (e) {
        setTimeout(poll, 3000);
      }
    };
    poll();
    return () => (stopped = true);
  };

  useEffect(() => {
    load();
    // a backup/restore started earlier (or by the 2:00 AM schedule) may still be running
    adminAPI
      .getBackupStatus()
      .then(({ data }) => {
        if (data?.running) {
          setOp(data);
          follow();
        }
      })
      .catch(() => {});
  }, []);

  const busy = !!op?.running;

  const start = async (fn, label) => {
    try {
      const r = await fn();
      setOp(r.data?.state || { running: true, op: label });
      follow();
    } catch (err) {
      toast.error(`${label === "restore" ? "Restore" : "Backup"} failed: ${err.response?.data?.error || err.message}`);
    }
  };

  const handleRun = () => start(() => adminAPI.runBackup(), "backup");

  const handleRestore = (name) => {
    if (
      !window.confirm(
        `Restore "${name}"?\n\nRecords in the backup are written back (matching IDs are overwritten). Nothing that exists now is deleted.`,
      )
    )
      return;
    start(() => adminAPI.restoreBackup(name), "restore");
  };

  const handleDownload = async (name) => {
    try {
      const res = await adminAPI.downloadBackup(name);
      saveBlob(new Blob([res.data]), name);
    } catch (err) {
      toast.error("Download failed: " + (err.response?.data?.error || err.message));
    }
  };

  const handleDelete = async (name) => {
    if (!window.confirm(`Delete backup "${name}"? This cannot be undone.`)) return;
    try {
      await adminAPI.deleteBackup(name);
      setBackups((prev) => prev.filter((b) => b.name !== name));
      toast.success("Backup deleted");
    } catch (err) {
      toast.error("Delete failed: " + (err.response?.data?.error || err.message));
    }
  };

  const latest = backups[0];
  const pctDone = op?.total ? Math.min(100, Math.round((op.done / op.total) * 100)) : null;

  return (
    <div className="space-y-4">
      <div className="card flex items-start justify-between gap-4 flex-wrap">
        <div className="max-w-2xl">
          <h3 className="section-title">Backups</h3>
          <p className="text-xs text-slate-400 mt-1 leading-relaxed">
            A full backup runs automatically every day at 2:00 AM and is kept for 30 days. It covers every analysis,
            all transaction results (with their explanations) and the audit log. Each file is checked for damage before
            a restore, and a restore never deletes anything — it only writes the backed-up records back.
          </p>
          {latest && (
            <p className="text-xs text-slate-500 mt-2">
              Last backup {formatDistanceToNow(new Date(latest.createdAt), { addSuffix: true })} · {fmtBytes(latest.size)}
            </p>
          )}
        </div>
        <button onClick={handleRun} disabled={busy} className="btn-primary flex-shrink-0">
          {busy && op?.op === "backup" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Database className="w-4 h-4" />}
          {busy && op?.op === "backup" ? "Backing up…" : "Back up now"}
        </button>
      </div>

      {busy && (
        <div className="card" role="status" aria-live="polite">
          <div className="flex items-center justify-between text-sm">
            <span className="text-white font-medium">
              {op.op === "restore"
                ? op.phase === "verifying"
                  ? "Checking the backup file for damage…"
                  : "Restoring records…"
                : "Writing backup…"}
            </span>
            <span className="tabular-nums text-slate-400 text-xs">
              {Number(op.done || 0).toLocaleString()}
              {op.total ? ` / ${Number(op.total).toLocaleString()} records` : " records"}
            </span>
          </div>
          <div className="h-1.5 rounded-sm bg-slate-800 overflow-hidden mt-2.5">
            <div
              className={`h-full rounded-sm transition-all duration-500 ${pctDone == null ? "w-1/3 animate-pulse" : ""}`}
              style={{ width: pctDone == null ? undefined : `${pctDone}%`, background: "var(--accent)" }}
            />
          </div>
          <p className="text-[11px] text-slate-500 mt-2">
            Runs on the server — you can leave this page; it keeps going.
          </p>
        </div>
      )}

      {error && <Notice tone="warn">Could not reach the backend: {error}</Notice>}

      {loading ? (
        <SkeletonTable rows={3} cols={5} />
      ) : (
        <div className="card !p-0 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="dg-table">
              <thead>
                <tr>
                  <th>Created</th>
                  <th className="!text-right">Analyses</th>
                  <th className="!text-right">Transactions</th>
                  <th className="!text-right">Audit entries</th>
                  <th className="!text-right">Size</th>
                  <th className="!text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((b) => (
                  <tr key={b.name} className="hover:bg-slate-800/40">
                    <td>
                      <p className="text-slate-200">{new Date(b.createdAt).toLocaleString()}</p>
                      <p className="text-[11px] text-slate-500">{formatDistanceToNow(new Date(b.createdAt), { addSuffix: true })}</p>
                    </td>
                    <td className="text-right tabular-nums">{b.counts?.jobs?.toLocaleString() ?? "—"}</td>
                    <td className="text-right tabular-nums">{b.counts?.transactions?.toLocaleString() ?? "—"}</td>
                    <td className="text-right tabular-nums text-slate-400">{b.counts?.auditLogs?.toLocaleString() ?? "—"}</td>
                    <td className="text-right tabular-nums text-slate-400">{fmtBytes(b.size)}</td>
                    <td>
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => handleDownload(b.name)} title="Download" aria-label={`Download ${b.name}`} className="icon-btn">
                          <Download className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => handleRestore(b.name)}
                          disabled={busy}
                          title="Restore"
                          aria-label={`Restore ${b.name}`}
                          className="icon-btn disabled:opacity-40"
                        >
                          {busy && op?.op === "restore" && op?.name === b.name ? (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          ) : (
                            <RotateCcw className="w-4 h-4" />
                          )}
                        </button>
                        <button
                          onClick={() => handleDelete(b.name)}
                          disabled={busy && op?.name === b.name}
                          title="Delete"
                          aria-label={`Delete ${b.name}`}
                          className="icon-btn hover:!text-red-400 disabled:opacity-40"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {backups.length === 0 && (
                  <tr>
                    <td colSpan={6} className="!py-10 text-center text-slate-500">
                      No backups yet — click “Back up now”, or wait for the 2:00 AM schedule.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// FR-15: System Logs
// ─────────────────────────────────────────────
function LogsTab() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("");

  useEffect(() => {
    setLoading(true);
    adminAPI
      .getLogs({ status: statusFilter || undefined })
      .then((r) => setLogs(Array.isArray(r.data?.logs) ? r.data.logs : []))
      .catch(() => setLogs([]))
      .finally(() => setLoading(false));
  }, [statusFilter]);

  return (
    <div className="card-glass">
      <div className="flex items-center justify-between mb-4">
        <h3 className="text-sm font-semibold text-white">
          System Logs — Uploads & Processing
        </h3>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="bg-slate-700 border border-slate-600 rounded-lg text-xs px-2 py-1 text-white"
        >
          <option value="">All statuses</option>
          <option value="completed">Completed</option>
          <option value="failed">Failed</option>
          <option value="analyzing">Analyzing</option>
        </select>
      </div>

      {loading ? (
        <SkeletonTable rows={6} cols={6} title={false} className="!p-0 !border-0 !shadow-none" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-700">
                {[
                  "Job ID",
                  "File",
                  "User",
                  "Status",
                  "Total",
                  "Flagged",
                  "Took",
                  "Error",
                  "Created",
                ].map((h) => (
                  <th
                    key={h}
                    className="text-left px-3 py-2 text-slate-400 font-semibold"
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {logs.map((log) => (
                <tr
                  key={log.jobId}
                  className="border-b border-slate-800/50 hover:bg-slate-800/40"
                >
                  <td className="px-3 py-2 font-mono text-slate-300">
                    {log.jobId?.slice(0, 8)}…
                  </td>
                  <td className="px-3 py-2 text-slate-200 max-w-36 truncate">
                    {log.originalName}
                  </td>
                  <td className="px-3 py-2 font-mono text-slate-400">
                    {log.userId?.slice(0, 8)}…
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-2 py-0.5 rounded-full text-xs font-semibold ${
                        log.status === "completed"
                          ? "bg-green-500/10 text-green-400"
                          : log.status === "failed"
                            ? "bg-red-500/10 text-red-400"
                            : "bg-amber-500/10 text-amber-400"
                      }`}
                    >
                      {log.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-slate-200">
                    {(log.totalTransactions || 0).toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-red-400">
                    {(log.flaggedCount || 0).toLocaleString()}
                  </td>
                  <td
                    className="px-3 py-2 text-slate-300 tabular-nums whitespace-nowrap"
                    title={breakdownText(log) || undefined}
                  >
                    {log.status === "completed" || log.status === "failed"
                      ? formatDuration(getJobTiming(log).tookMs)
                      : "—"}
                  </td>
                  <td className="px-3 py-2 text-red-400 max-w-48 truncate">
                    {log.errorMessage || "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-400">
                    {formatDistanceToNow(new Date(log.createdAt), {
                      addSuffix: true,
                    })}
                  </td>
                </tr>
              ))}
              {logs.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="px-3 py-8 text-center text-slate-500"
                  >
                    No logs found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
