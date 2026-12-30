// Cases: the investigator's work queue. Every flagged transaction across all analyses, highest risk first, with
// review status, owner and verdict. Verdicts feed back into "Model performance" as real-world precision.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";
import toast from "react-hot-toast";
import { X, Download, GitBranch, ChevronLeft, ChevronRight, Loader2 } from "lucide-react";
import { caseAPI } from "../utils/api";
import { can } from "../utils/permissions";
import { PageHeader, Segmented, EmptyState, Notice, SkeletonTable, timeAgo, nf } from "../components/ui";
import { IconCases, IconSearch, IconFlag, IconAlert, IconPrecision } from "../components/icons";
import CaseReview, { CaseStatusChip } from "../components/CaseReview";
import { LEVEL_COLORS } from "../components/viz/riskBands";
import { fmtUsd } from "../utils/graphModel";
import { PRIORITY, RULE_LABELS, PriorityChip, RuleChips } from "../utils/triage";

// "worklist" and "accounts" are views of the untriaged alerts: today's share by team capacity, and one row per account
const QUEUES = [
  { value: "worklist", label: "Today's worklist" },
  { value: "accounts", label: "By account" },
  { value: "untriaged", label: "Not reviewed", key: "untriaged" },
  { value: "mine", label: "My cases", key: "mine" },
  { value: "active", label: "Active", key: "active" },
  { value: "escalated", label: "Escalated", key: "escalated" },
  { value: "closed", label: "Closed", key: "closed" },
  { value: "all", label: "All cases" },
];
const LEVELS = ["", "Critical", "High", "Medium", "Low"];
const PRIORITIES = [["", "Any priority"], ["3", "P1 · Escalate"], ["2", "P2 · Review"]];
const PAGE = 25;
const SORTS = [["", "Most urgent first"], ["loss", "Largest expected loss first"]];
const LOSS_HINT = "Amount × risk score, in US dollars at fixed approximate exchange rates";
const lossText = (n) => (n == null ? "—" : fmtUsd(n));
const money = (n, cur) =>
  `${Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}${cur && cur !== "US Dollar" ? ` ${cur}` : ""}`;
const errText = (e) => e?.response?.data?.error || e?.message || "Request failed";
const keyOf = (r) => `${r.jobId}::${r.transactionId}`;

function SummaryTile({ icon: Icon, label, value, sub, tone, onClick, active }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`card text-left p-4 transition-colors ${active ? "border-sky-500/50" : "hover:border-slate-600"}`}
    >
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wider text-slate-500">{label}</p>
        {Icon && <Icon className="w-4 h-4" style={{ color: tone }} />}
      </div>
      <p className="text-2xl font-bold text-white tabular-nums mt-1.5">{value}</p>
      {sub && <p className="text-[11px] text-slate-500 mt-0.5 truncate">{sub}</p>}
    </button>
  );
}

function SummarySkeleton() {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
      {Array.from({ length: 4 }).map((_, i) => (
        <div key={i} className="card p-4 space-y-2.5">
          <div className="skeleton h-3 w-1/2 rounded" />
          <div className="skeleton h-6 w-1/3 rounded" />
          <div className="skeleton h-2.5 w-2/3 rounded" />
        </div>
      ))}
    </div>
  );
}

/** Side drawer with the alert's facts and the full review controls. */
function CaseDrawer({ row, onClose, onChange }) {
  const navigate = useNavigate();
  const color = LEVEL_COLORS[row.riskLevel] || "#94a3b8";
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && !document.querySelector('[role="dialog"]') && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const acct = (a) => (
    <Link to={`/accounts/${encodeURIComponent(a)}?jobId=${encodeURIComponent(row.jobId)}`} className="font-mono text-sky-300 hover:underline">
      {a}
    </Link>
  );
  return (
    <aside
      aria-label="Case details"
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[28rem] border-l border-slate-700 bg-slate-900 overflow-y-auto shadow-2xl shadow-black/40 fade-in"
    >
      <div className="sticky top-0 z-10 px-5 py-3 border-b border-slate-800 bg-slate-900 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Case</p>
          <p className="text-sm font-mono text-slate-100 truncate">{row.transactionId}</p>
        </div>
        <button onClick={onClose} className="icon-btn" aria-label="Close">
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="p-5 space-y-5">
        <div className="rounded-xl border p-4" style={{ borderColor: `${color}55`, background: `${color}0d` }}>
          <div className="flex items-end justify-between">
            <div>
              <p className="text-[11px] uppercase tracking-wider text-slate-500">Risk score</p>
              <p className="text-3xl font-bold tabular-nums" style={{ color }}>
                {Number(row.riskScore || 0).toFixed(1)}
              </p>
            </div>
            <div className="text-right">
              <span className="chip" style={{ color, borderColor: `${color}66`, background: `${color}1f` }}>
                {row.riskLevel} risk
              </span>
              {row.fraudCategory && row.fraudCategory !== "Clean" && (
                <p className="text-[11px] text-slate-400 mt-1.5">{row.fraudCategory}</p>
              )}
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
            <dt className="text-slate-500">From</dt>
            <dd className="text-right truncate">{row.account ? acct(row.account) : "—"}</dd>
            <dt className="text-slate-500">To</dt>
            <dd className="text-right truncate">{row.toAccount ? acct(row.toAccount) : "—"}</dd>
            <dt className="text-slate-500">Amount</dt>
            <dd className="text-right text-slate-200">{money(row.amount, row.currency)}</dd>
            <dt className="text-slate-500" title={LOSS_HINT}>Expected loss</dt>
            <dd className="text-right text-slate-200">{lossText(row.expectedLoss)}</dd>
            <dt className="text-slate-500">Method</dt>
            <dd className="text-right text-slate-200">{row.paymentFormat || "—"}</dd>
            <dt className="text-slate-500">When</dt>
            <dd className="text-right text-slate-200">{row.timestamp ? new Date(row.timestamp).toLocaleString() : "—"}</dd>
            <dt className="text-slate-500">File</dt>
            <dd className="text-right text-slate-300 truncate" title={row.fileName}>{row.fileName || "—"}</dd>
          </dl>
        </div>

        {(row.priority || row.ruleHits?.length > 0) && (
          <div className="rounded-xl border border-slate-700 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-[11px] uppercase tracking-wider text-slate-500">Triage</p>
              <PriorityChip p={row.priority} />
            </div>
            {PRIORITY[row.priority] && (
              <p className="text-xs text-slate-400">
                <span className="text-slate-200 font-medium">{PRIORITY[row.priority].name}.</span> {PRIORITY[row.priority].hint}
              </p>
            )}
            {row.ruleAlert && (
              <Notice tone="info">The model alone scored this {row.riskLevel}; it is in the queue because AML scenario rules matched.</Notice>
            )}
            {row.ruleHits?.length > 0 && (
              <ul className="space-y-1.5">
                {row.ruleHits.map((r) => (
                  <li key={r} className="text-xs">
                    <span className="text-sky-300 font-medium">{RULE_LABELS[r]?.label || r}</span>
                    <span className="text-slate-400"> — {RULE_LABELS[r]?.desc}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <CaseReview tx={row} jobId={row.jobId} onChange={onChange} />

        <div className="grid grid-cols-2 gap-2">
          <button
            className="btn-secondary text-xs justify-center"
            onClick={() => navigate(`/analysis/${row.jobId}?q=${encodeURIComponent(row.transactionId)}`)}
          >
            Why flagged (SHAP)
          </button>
          <button
            className="btn-primary text-xs justify-center"
            onClick={() => navigate(`/graph/${encodeURIComponent(row.transactionId)}?jobId=${row.jobId}`)}
          >
            <GitBranch className="w-3.5 h-3.5" /> Trace money
          </button>
        </div>
      </div>
    </aside>
  );
}

/** What today's worklist is made of: capacity, what is already done today, and what waits. */
function WorklistBanner({ w }) {
  const role = useSelector((s) => s.auth.role);
  const used = w.reviewedToday || 0;
  const pct = Math.min(100, Math.round((used / Math.max(w.capacity, 1)) * 100));
  return (
    <div className="px-4 py-3 border-b border-slate-700 bg-slate-800/30 grid gap-3 md:grid-cols-[1fr_auto] items-center">
      <div className="space-y-2 min-w-0">
        <p className="text-xs text-slate-300">
          <span className="font-semibold text-white">{nf(w.shown)}</span> alert{w.shown === 1 ? "" : "s"} for today
          {w.p1Total > 0 && (
            <>
              {" "}· <span className="font-semibold" style={{ color: PRIORITY[3].color }}>{nf(w.p1Total)} P1</span> (always included)
            </>
          )}
          {" "}· {nf(w.backlog)} in the backlog
          {w.suppressed > 0 && <> · {nf(w.suppressed)} suppressed</>}
          {w.cutoffScore != null && <> · today's cut-off score {Number(w.cutoffScore).toFixed(1)}</>}
        </p>
        <div className="flex items-center gap-2">
          <div className="h-1.5 flex-1 max-w-xs rounded-full bg-slate-700 overflow-hidden" aria-hidden="true">
            <div className="h-full rounded-full bg-emerald-500" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-[11px] text-slate-500 tabular-nums">
            {nf(used)} of {nf(w.capacity)} reviewed today
          </span>
        </div>
      </div>
      {role === "admin" && (
        <Link to="/admin?tab=triage" className="btn-ghost text-xs justify-self-start md:justify-self-end">
          Change capacity & rules
        </Link>
      )}
    </div>
  );
}

/** One row per sender account with open alerts: decide once for the account instead of alert by alert. */
function AccountTable({ rows, loading, onOpen }) {
  return (
    <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
      <table className="dg-table w-full text-xs">
        <thead>
          <tr>
            <th>Priority</th>
            <th>Account</th>
            <th className="text-right">Open alerts</th>
            <th className="text-right">Highest score</th>
            <th className="text-right">Amount</th>
            <th className="text-right">Receivers</th>
            <th>Rules · typology</th>
            <th>Last activity</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr
              key={a.account}
              tabIndex={0}
              onClick={() => onOpen(a.account)}
              onKeyDown={(e) => e.key === "Enter" && onOpen(a.account)}
              className="cursor-pointer outline-none hover:bg-slate-800/40 focus-visible:bg-slate-800/60"
            >
              <td className="px-4 py-2.5">
                <PriorityChip p={a.maxPriority} small />
              </td>
              <td className="px-4 py-2.5 font-mono text-slate-200">{a.account}</td>
              <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">
                {nf(a.alerts)}
                {a.untriaged < a.alerts && <span className="text-slate-500"> ({nf(a.untriaged)} new)</span>}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">{Number(a.maxScore || 0).toFixed(1)}</td>
              <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">
                {(a.currencies || []).length === 1 ? money(a.amount, a.currencies[0]) : `${(a.currencies || []).length} currencies`}
              </td>
              <td className="px-4 py-2.5 text-right tabular-nums text-slate-400">{nf(a.receivers)}</td>
              <td className="px-4 py-2.5 max-w-[16rem]">
                <RuleChips rules={a.rules} />
                <p className="text-[10.5px] text-slate-500 truncate">{(a.categories || []).filter((c) => c && c !== "Clean").join(", ")}</p>
              </td>
              <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{timeAgo(a.last)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function CasesPage() {
  const role = useSelector((s) => s.auth.role);
  const canWork = can(role, "cases:work");
  const canExport = can(role, "data:export");
  const [params, setParams] = useSearchParams();
  const queue = QUEUES.some((q) => q.value === params.get("queue")) ? params.get("queue") : "worklist";
  const sort = params.get("sort") === "loss" ? "loss" : "";
  const account = params.get("account") || ""; // one account's alerts (from the "By account" view)
  const [level, setLevel] = useState("");
  const [priority, setPriority] = useState("");
  const [qInput, setQInput] = useState(params.get("q") || "");
  const [q, setQ] = useState(params.get("q") || "");
  const [page, setPage] = useState(1);

  const [summary, setSummary] = useState(null);
  const [data, setData] = useState(null); // { items, total }
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState(new Set());
  const [bulkBusy, setBulkBusy] = useState(null);
  const [open, setOpen] = useState(null);
  const reqId = useRef(0);

  // debounce search
  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);
  useEffect(() => setPage(1), [queue, level, q, priority, account, sort]);

  const loadSummary = useCallback(() => {
    caseAPI
      .summary()
      .then((r) => setSummary(r.data))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const r =
        queue === "worklist"
          ? await caseAPI.worklist({ sort: sort || undefined })
          : queue === "accounts"
            ? await caseAPI.accounts({ q: q || undefined, page, limit: PAGE })
            : await caseAPI.list({
                queue,
                level: level || undefined,
                q: q || undefined,
                priority: priority || undefined,
                account: account || undefined,
                sort: sort || undefined,
                page,
                limit: PAGE,
              });
      if (id !== reqId.current) return;
      setData({ ...r.data, view: queue });
      setError(null);
    } catch (e) {
      if (id === reqId.current) setError(errText(e));
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  }, [queue, level, q, priority, account, sort, page]);

  useEffect(() => {
    load();
    setPicked(new Set());
  }, [load]);
  useEffect(() => loadSummary(), [loadSummary]);

  const refresh = () => {
    load();
    loadSummary();
  };

  const isAccounts = queue === "accounts";
  const go = (next) => setParams(sort ? { ...next, sort } : next); // changing the queue keeps the order
  // rows of another view (still on screen while the new one loads) are never drawn in the wrong table
  const sameView = data?.view === queue;
  const items = !isAccounts && sameView ? data?.items || [] : [];
  const accounts = isAccounts && sameView ? data?.items || [] : [];
  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE));
  const allPicked = items.length > 0 && items.every((r) => picked.has(keyOf(r)));
  const toggle = (r) =>
    setPicked((s) => {
      const n = new Set(s);
      n.has(keyOf(r)) ? n.delete(keyOf(r)) : n.add(keyOf(r));
      return n;
    });

  const bulk = async (change, label) => {
    const list = items.filter((r) => picked.has(keyOf(r))).map((r) => ({ jobId: r.jobId, transactionId: r.transactionId }));
    if (!list.length) return;
    if (change.verdict && !window.confirm(`Close ${list.length} alert(s) as "${change.verdict === "confirmed_fraud" ? "confirmed fraud" : "false alarm"}"?`))
      return;
    setBulkBusy(label);
    try {
      const r = await caseAPI.bulk(list, change);
      toast.success(`${r.data.updated} case(s) updated${r.data.failed?.length ? `, ${r.data.failed.length} failed` : ""}`);
      setPicked(new Set());
      refresh();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBulkBusy(null);
    }
  };

  const exportLabels = async () => {
    try {
      const r = await caseAPI.exportLabels();
      const url = URL.createObjectURL(r.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = "deepguard_investigator_labels.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const fb = summary?.feedback;
  const counts = useMemo(
    () =>
      summary
        ? {
            untriaged: summary.untriaged,
            mine: summary.mine,
            active: summary.open + summary.in_review + summary.escalated,
            escalated: summary.escalated,
            closed: summary.closed,
          }
        : {},
    [summary],
  );

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Investigation"
        title="Cases"
        sub="Alerts from the model and the AML rules, most urgent first. Start with today's worklist: every P1 plus the highest P2 alerts your team can review today."
        actions={
          canExport && (
            <button className="btn-secondary text-xs" onClick={exportLabels} disabled={!fb?.reviewed} title="Reviewed alerts as labelled data for retraining the model">
              <Download className="w-3.5 h-3.5" /> Export verdicts (CSV)
            </button>
          )
        }
      />

      {!summary ? (
        <SummarySkeleton />
      ) : (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <SummaryTile
            icon={IconFlag}
            label="Waiting for review"
            value={nf(summary.untriaged)}
            sub="flagged, nobody has looked yet"
            tone="#f59e0b"
            active={queue === "untriaged"}
            onClick={() => go({ queue: "untriaged" })}
          />
          <SummaryTile
            icon={IconCases}
            label="Being investigated"
            value={nf(counts.active)}
            sub={`${nf(summary.mine)} assigned to you`}
            tone="#a78bfa"
            active={queue === "active"}
            onClick={() => go({ queue: "active" })}
          />
          <SummaryTile
            icon={IconAlert}
            label="Escalated"
            value={nf(summary.escalated)}
            sub="need a senior decision"
            tone="#ef4444"
            active={queue === "escalated"}
            onClick={() => go({ queue: "escalated" })}
          />
          <SummaryTile
            icon={IconPrecision}
            label="Confirmed by people"
            value={fb?.precision == null ? "—" : `${Math.round(fb.precision * 100)}%`}
            sub={fb?.reviewed ? `${nf(fb.confirmed)} fraud · ${nf(fb.falsePositive)} false alarm${fb.falsePositive === 1 ? "" : "s"}` : "no verdicts yet"}
            tone="#22c55e"
            active={queue === "closed"}
            onClick={() => go({ queue: "closed" })}
          />
        </div>
      )}

      <div className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-700 flex items-center gap-3 flex-wrap">
          <Segmented
            ariaLabel="Case queue"
            value={queue}
            onChange={(v) => go({ queue: v })}
            options={QUEUES.map((o) => ({ ...o, count: o.key && summary ? nf(counts[o.key]) : undefined }))}
          />
          <div className="flex-1" />
          {!isAccounts && (
            <select
              className="input !w-auto text-xs !py-1.5"
              value={sort}
              title={LOSS_HINT}
              aria-label="Order"
              onChange={(e) => {
                const n = new URLSearchParams(params);
                e.target.value ? n.set("sort", e.target.value) : n.delete("sort");
                setParams(n);
              }}
            >
              {SORTS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          )}
          {queue !== "worklist" && !isAccounts && (
            <>
              <select className="input !w-auto text-xs !py-1.5" value={priority} onChange={(e) => setPriority(e.target.value)} aria-label="Priority">
                {PRIORITIES.map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </select>
              <select className="input !w-auto text-xs !py-1.5" value={level} onChange={(e) => setLevel(e.target.value)} aria-label="Risk level">
                {LEVELS.map((l) => (
                  <option key={l} value={l}>
                    {l || "Any risk level"}
                  </option>
                ))}
              </select>
            </>
          )}
          {queue !== "worklist" && (
          <label className="relative">
            <IconSearch className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input
              className="input text-xs !py-1.5 pl-8 w-56"
              placeholder="Account, transaction, typology…"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
              aria-label="Search cases"
            />
          </label>
          )}
        </div>

        {account && !isAccounts && queue !== "worklist" && (
          <div className="px-4 py-2 border-b border-slate-700 flex items-center gap-2 text-xs bg-slate-800/40">
            <span className="text-slate-400">Alerts sent by</span>
            <Link to={`/accounts/${encodeURIComponent(account)}`} className="font-mono text-sky-300 hover:underline">
              {account}
            </Link>
            {canWork && items.length > 0 && (
              <button className="btn-ghost text-xs !py-0.5" onClick={() => setPicked(new Set(items.map(keyOf)))}>
                Select all {items.length}
              </button>
            )}
            <button
              className="icon-btn ml-auto"
              aria-label="Show all accounts"
              onClick={() => {
                const n = new URLSearchParams(params);
                n.delete("account");
                setParams(n);
              }}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {queue === "worklist" && sameView && <WorklistBanner w={data} />}

        {canWork && picked.size > 0 && (
          <div role="toolbar" aria-label="Bulk actions" className="px-4 py-2.5 border-b border-slate-700 bg-sky-500/5 flex items-center gap-2 flex-wrap fade-in">
            <span className="text-xs text-slate-300 mr-2">{picked.size} selected</span>
            {[
              ["take", "Take", { assignee: "me" }, "btn-secondary"],
              ["esc", "Escalate", { status: "escalated" }, "btn-secondary"],
              ["fp", "False alarm", { verdict: "false_positive" }, "btn-secondary"],
              ["fraud", "Confirmed fraud", { verdict: "confirmed_fraud" }, "btn-danger"],
            ].map(([id, label, change, cls]) => (
              <button key={id} className={`${cls} text-xs !py-1`} disabled={!!bulkBusy} onClick={() => bulk(change, id)}>
                {bulkBusy === id && <Loader2 className="w-3 h-3 animate-spin" />} {label}
              </button>
            ))}
            <button className="btn-ghost text-xs !py-1" onClick={() => setPicked(new Set())}>
              Clear
            </button>
          </div>
        )}

        {error && (
          <div className="p-4">
            <Notice tone="error" action={<button className="btn-secondary text-xs" onClick={load}>Retry</button>}>
              Could not load cases: {error}
            </Notice>
          </div>
        )}

        {loading && !sameView ? (
          <SkeletonTable rows={8} cols={7} title={false} className="border-0 rounded-none" />
        ) : isAccounts ? (
          accounts.length === 0 && !error ? (
            <EmptyState icon={IconCases} title="No open alerts">
              Accounts appear here while they have alerts that are not closed yet.
            </EmptyState>
          ) : (
            <AccountTable rows={accounts} loading={loading} onOpen={(a) => go({ queue: "untriaged", account: a })} />
          )
        ) : items.length === 0 && !error ? (
          <EmptyState icon={IconCases} title={queue === "untriaged" || queue === "worklist" ? "Nothing waiting for review" : "No cases here"}>
            {queue === "worklist"
              ? data?.remainingToday === 0 && data?.total > 0
                ? "Today's capacity is used up. The remaining alerts wait in the backlog for tomorrow (P1 alerts would still appear here)."
                : "No alert is waiting. New alerts appear here as soon as an analysis finishes."
              : queue === "untriaged"
              ? q || level
                ? "No unreviewed alert matches these filters."
                : "Every flagged transaction has been picked up. New alerts appear here as soon as an analysis finishes."
              : "Cases appear here once someone takes an alert, writes a note or gives a verdict."}
          </EmptyState>
        ) : (
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="dg-table w-full text-xs">
              <thead>
                <tr>
                  {canWork && (
                  <th className="w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all on this page"
                      checked={allPicked}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(items.map(keyOf)))}
                    />
                  </th>
                  )}
                  <th>Priority</th>
                  <th>Risk</th>
                  <th>Transaction</th>
                  <th>From → To</th>
                  <th className="text-right" title={LOSS_HINT}>
                    Amount
                    <span className="block font-normal text-[10.5px] text-slate-500">expected loss</span>
                  </th>
                  <th>Typology · rules</th>
                  <th>Status</th>
                  <th>Owner</th>
                  <th>{queue === "untriaged" ? "When" : "Updated"}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((r) => {
                  const color = LEVEL_COLORS[r.riskLevel] || "#94a3b8";
                  const k = keyOf(r);
                  return (
                    <tr
                      key={k}
                      tabIndex={0}
                      onClick={() => setOpen(r)}
                      onKeyDown={(e) => e.key === "Enter" && setOpen(r)}
                      className={`cursor-pointer outline-none hover:bg-slate-800/40 focus-visible:bg-slate-800/60 ${open && keyOf(open) === k ? "bg-sky-500/10" : ""}`}
                    >
                      {canWork && (
                        <td className="px-4 py-2.5" onClick={(e) => e.stopPropagation()}>
                          <input type="checkbox" aria-label={`Select ${r.transactionId}`} checked={picked.has(k)} onChange={() => toggle(r)} />
                        </td>
                      )}
                      <td className="px-4 py-2.5">
                        <PriorityChip p={r.priority} small />
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="inline-flex items-center gap-2">
                          <span className="font-bold tabular-nums" style={{ color }}>
                            {Number(r.riskScore || 0).toFixed(1)}
                          </span>
                          <span className="text-[10.5px] text-slate-500">{r.riskLevel}</span>
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-mono text-slate-200">{r.transactionId}</p>
                        <p className="text-[10.5px] text-slate-500 truncate max-w-[12rem]" title={r.fileName}>{r.fileName || r.jobId}</p>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-slate-400 whitespace-nowrap">
                        {r.account || "—"} <span className="text-slate-600">→</span> {r.toAccount || "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right text-slate-200 tabular-nums">
                        {money(r.amount, r.currency)}
                        <span className="block text-[10.5px] text-slate-500 whitespace-nowrap" title={LOSS_HINT}>
                          {lossText(r.expectedLoss)}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-300 max-w-[14rem]">
                        <p className="truncate">{r.ruleAlert ? "Raised by AML rules" : r.fraudCategory || "—"}</p>
                        <RuleChips rules={r.ruleHits} />
                      </td>
                      <td className="px-4 py-2.5">
                        <CaseStatusChip status={r.case ? r.status : "untriaged"} verdict={r.verdict} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-400 max-w-[10rem] truncate">{r.assignee?.email || "—"}</td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">
                        {timeAgo(queue === "untriaged" || queue === "worklist" ? r.timestamp : r.closedAt || r.updatedAt)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {queue !== "worklist" && sameView && data?.total > PAGE && (
          <div className="px-4 py-2.5 border-t border-slate-700 flex items-center justify-between text-xs text-slate-500">
            <span>
              {nf((page - 1) * PAGE + 1)}–{nf(Math.min(page * PAGE, data.total))} of {nf(data.total)}
            </span>
            <div className="flex items-center gap-1">
              <button className="icon-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="tabular-nums px-2">
                {page} / {nf(pages)}
              </span>
              <button className="icon-btn" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {open && (
        <CaseDrawer
          key={keyOf(open)}
          row={open}
          onClose={() => setOpen(null)}
          onChange={() => {
            refresh();
          }}
        />
      )}
    </div>
  );
}
