import { useEffect, useState } from "react";
import toast from "react-hot-toast";
import { Loader2, Save, RotateCcw, Trash2, Plus } from "lucide-react";
import { triageAPI } from "../../utils/api";
import { Notice, SkeletonTable, timeAgo } from "../../components/ui";
import { PRIORITY, RULE_LABELS } from "../../utils/triage";

/**
 * Alert triage settings of the admin's organization: how many alerts the team reviews per day, when an alert is
 * escalated (P1), which AML scenario rules run, and which known-good patterns are suppressed.
 */
const errText = (e) => e?.response?.data?.error || e?.message || "Request failed";

const RULE_FIELDS = {
  FAN_OUT: [["minCounterparties", "Different receivers", 1]],
  FAN_IN: [["minCounterparties", "Different senders", 1]],
  STRUCTURING: [
    ["limit", "Reporting limit (base currency)", 1],
    ["band", "Just below by (share)", 0.01],
    ["minCount", "Payments needed", 1],
  ],
  ROUND_TRIP: [],
  CYCLE: [
    ["windowHours", "Whole circle within (hours)", 1],
    ["maxAccounts", "Accounts at most", 1],
    ["tolerance", "Amounts within (share)", 0.01],
  ],
  PASS_THROUGH: [
    ["tolerance", "Out ≈ in within (share)", 0.01],
    ["minAmount", "Minimum amount in (base currency)", 1],
  ],
};

export default function TriageTab() {
  const [settings, setSettings] = useState(null);
  const [saved, setSaved] = useState(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [run, setRun] = useState(null);

  const load = () =>
    triageAPI
      .settings()
      .then((r) => {
        setSettings(r.data.settings);
        setSaved(r.data.settings);
        setError(null);
      })
      .catch((e) => setError(errText(e)));
  useEffect(() => {
    load();
    triageAPI.reapplyStatus().then((r) => setRun(r.data)).catch(() => {});
  }, []);

  // follow a running re-apply
  useEffect(() => {
    if (!run || run.finishedAt) return;
    const t = setInterval(() => triageAPI.reapplyStatus().then((r) => setRun(r.data)).catch(() => {}), 1500);
    return () => clearInterval(t);
  }, [run]);

  const dirty = settings && saved && JSON.stringify(settings) !== JSON.stringify(saved);
  const set = (k, v) => setSettings((s) => ({ ...s, [k]: v }));
  const setRule = (code, k, v) => setSettings((s) => ({ ...s, rules: { ...s.rules, [code]: { ...s.rules[code], [k]: v } } }));

  const save = async () => {
    if (reason.trim().length < 5) return toast.error("Write why you change the settings (it goes to the audit log)");
    setSaving(true);
    try {
      const r = await triageAPI.save(settings, reason.trim());
      setSettings(r.data.settings);
      setSaved(r.data.settings);
      setReason("");
      toast.success("Triage settings saved. New analyses use them; re-apply to update earlier ones.");
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setSaving(false);
    }
  };

  const reapply = async () => {
    try {
      const r = await triageAPI.reapply();
      setRun(r.data);
      toast.success(`Re-applying to ${r.data.total} analyses…`);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  if (error) return <Notice tone="error">Could not load the triage settings: {error}</Notice>;
  if (!settings) return <SkeletonTable rows={5} cols={3} />;

  return (
    <div className="space-y-6">
      <div className="card-glass">
        <h3 className="text-sm font-semibold text-white">How alerts reach your team</h3>
        <p className="text-xs text-slate-400 mt-1 leading-relaxed max-w-3xl">
          The model's threshold stays where it was validated. Instead of moving it, DeepGuard ranks every alert and
          hands your team a daily worklist it can actually finish. Nothing is dropped: whatever does not fit today stays
          in the backlog.
        </p>
        <div className="grid sm:grid-cols-3 gap-3 mt-4">
          {[3, 2, 1].map((p) => (
            <div key={p} className="rounded-lg border border-slate-700 p-3">
              <p className="text-xs font-semibold" style={{ color: PRIORITY[p].color }}>
                {PRIORITY[p].label} · {PRIORITY[p].name}
              </p>
              <p className="text-[11px] text-slate-400 mt-1 leading-snug">{PRIORITY[p].hint}</p>
            </div>
          ))}
        </div>
      </div>

      <div className="card-glass space-y-4">
        <h3 className="text-sm font-semibold text-white">Capacity and escalation</h3>
        <div className="grid sm:grid-cols-3 gap-4">
          <label className="block">
            <span className="label">Alerts the team reviews per day</span>
            <input type="number" min={1} max={100000} className="input w-full" value={settings.dailyCapacity} onChange={(e) => set("dailyCapacity", Number(e.target.value))} />
            <span className="text-[11px] text-slate-500">Analysts × alerts each can check in a day.</span>
          </label>
          <label className="block">
            <span className="label">Escalate (P1) from risk score</span>
            <input type="number" min={50} max={100} step={0.5} className="input w-full" value={settings.escalateScore} onChange={(e) => set("escalateScore", Number(e.target.value))} />
            <span className="text-[11px] text-slate-500">Model alerts at or above this score go straight to P1.</span>
          </label>
          <label className="block">
            <span className="label">Rule time window (hours)</span>
            <input type="number" min={1} max={720} className="input w-full" value={settings.windowHours} onChange={(e) => set("windowHours", Number(e.target.value))} />
            <span className="text-[11px] text-slate-500">Activity counted together by the AML rules.</span>
          </label>
        </div>
      </div>

      <div className="card-glass">
        <h3 className="text-sm font-semibold text-white mb-1">AML scenario rules</h3>
        <p className="text-xs text-slate-400 mb-4">
          Rules explain a pattern in words a regulator understands. A rule lifts a Medium-score transfer into the queue
          (a cycle does so at any score), and turns a model alert into P1 when two rules agree. Rules never change the model's own score.
        </p>
        <div className="divide-y divide-slate-800">
          {Object.keys(RULE_LABELS).map((code) => {
            const r = settings.rules[code];
            return (
              <div key={code} className="py-3 grid md:grid-cols-[14rem_1fr] gap-3 items-start">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={!!r.enabled} onChange={(e) => setRule(code, "enabled", e.target.checked)} />
                  <span>
                    <span className="text-sm text-slate-100 font-medium">{RULE_LABELS[code].label}</span>
                    <span className="block text-[11px] text-slate-500 leading-snug">{RULE_LABELS[code].desc}</span>
                  </span>
                </label>
                <div className="flex flex-wrap gap-3">
                  {RULE_FIELDS[code].map(([k, label, step]) => (
                    <label key={k} className="block">
                      <span className="block text-[11px] text-slate-400 mb-1">{label}</span>
                      <input
                        type="number"
                        step={step}
                        className="input !w-36 text-xs"
                        value={r[k]}
                        disabled={!r.enabled}
                        onChange={(e) => setRule(code, k, Number(e.target.value))}
                      />
                    </label>
                  ))}
                  {!RULE_FIELDS[code].length && <span className="text-[11px] text-slate-500 pt-1">No settings.</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="card-glass space-y-3">
        <label htmlFor="triage-reason" className="text-sm font-semibold text-white">
          Reason for the change
        </label>
        <textarea
          id="triage-reason"
          className="input w-full text-xs min-h-[56px]"
          maxLength={500}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Two new analysts joined, capacity 50 → 80"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary text-xs" onClick={save} disabled={saving || !dirty}>
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />} Save settings
          </button>
          {dirty && (
            <button className="btn-ghost text-xs" onClick={() => setSettings(saved)}>
              Discard changes
            </button>
          )}
          <div className="flex-1" />
          <button className="btn-secondary text-xs" onClick={reapply} disabled={!!run && !run.finishedAt}>
            {run && !run.finishedAt ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Re-apply to earlier analyses
          </button>
        </div>
        {run && (
          <p className="text-[11px] text-slate-500">
            {run.finishedAt
              ? `Last re-apply: ${run.total} analyses, finished ${timeAgo(run.finishedAt)}${run.error ? ` (one failed: ${run.error})` : ""}.`
              : `Re-applying… ${run.done} of ${run.total} analyses.`}
          </p>
        )}
      </div>

      <Suppressions />
    </div>
  );
}

function Suppressions() {
  const [rows, setRows] = useState(null);
  const [form, setForm] = useState({ account: "", toAccount: "", reason: "", days: 30 });
  const [busy, setBusy] = useState(false);
  const load = () =>
    triageAPI
      .suppressions()
      .then((r) => setRows(r.data))
      .catch(() => setRows([]));
  useEffect(() => {
    load();
  }, []);
  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await triageAPI.addSuppression({ ...form, toAccount: form.toAccount || undefined, days: Number(form.days) });
      toast.success("Suppression added — its P2 alerts leave the queue now");
      setForm({ account: "", toAccount: "", reason: "", days: 30 });
      load();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const remove = async (id) => {
    if (!window.confirm("Remove this suppression? Its alerts come back into the queue.")) return;
    try {
      await triageAPI.removeSuppression(id);
      load();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  return (
    <div className="card-glass">
      <h3 className="text-sm font-semibold text-white mb-1">Suppressions (known legitimate patterns)</h3>
      <p className="text-xs text-slate-400 mb-4">
        After an account has been checked and found legitimate (salary runs, a vetted supplier), keep its P2 alerts out of
        the queue for a while. A suppression always expires, needs a reason, and never hides a P1 alert.
      </p>
      <form onSubmit={add} className="grid md:grid-cols-[1fr_1fr_2fr_6rem_auto] gap-2 items-end mb-4">
        <label className="block">
          <span className="text-[11px] text-slate-400">Sender account</span>
          <input className="input text-xs w-full" required value={form.account} onChange={(e) => setForm({ ...form, account: e.target.value })} />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Receiver (optional)</span>
          <input className="input text-xs w-full" value={form.toAccount} onChange={(e) => setForm({ ...form, toAccount: e.target.value })} />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Why it is legitimate</span>
          <input className="input text-xs w-full" required minLength={5} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
        </label>
        <label className="block">
          <span className="text-[11px] text-slate-400">Days</span>
          <input type="number" min={1} max={180} className="input text-xs w-full" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />
        </label>
        <button className="btn-secondary text-xs h-9" disabled={busy}>
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />} Add
        </button>
      </form>
      {rows === null ? (
        <SkeletonTable rows={2} cols={4} title={false} />
      ) : rows.length === 0 ? (
        <p className="text-xs text-slate-500">No suppressions.</p>
      ) : (
        <table className="dg-table w-full text-xs">
          <thead>
            <tr>
              <th>Account</th>
              <th>Reason</th>
              <th>By</th>
              <th>Expires</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.active ? "" : "opacity-50"}>
                <td className="px-4 py-2 font-mono text-slate-200">
                  {r.account}
                  {r.toAccount ? ` → ${r.toAccount}` : ""}
                </td>
                <td className="px-4 py-2 text-slate-300">{r.reason}</td>
                <td className="px-4 py-2 text-slate-400">{r.createdBy?.email}</td>
                <td className="px-4 py-2 text-slate-400">{r.active ? new Date(r.expiresAt).toLocaleDateString() : "expired"}</td>
                <td className="px-4 py-2 text-right">
                  <button className="icon-btn hover:text-red-400" onClick={() => remove(r.id)} aria-label={`Remove suppression of ${r.account}`}>
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
