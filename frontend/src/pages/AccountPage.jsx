// Account profile: one account's money in and out, who it deals with, how its risk moved over time,
// what usually made its transfers look suspicious (SHAP) and any investigation cases on it.
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft, GitBranch } from "lucide-react";
import { accountAPI } from "../utils/api";
import { PageHeader, Notice, EmptyState, Segmented, SkeletonStats, SkeletonChart, SkeletonTable, timeAgo, nf } from "../components/ui";
import { IconTransfers, IconFlag, IconTrail, IconMeter, IconCases } from "../components/icons";
import { CaseStatusChip } from "../components/CaseReview";
import { LEVEL_COLORS } from "../components/viz/riskBands";

const money = (n) => {
  const v = Number(n || 0);
  if (Math.abs(v) >= 1e9) return `${(v / 1e9).toFixed(1)}B`;
  if (Math.abs(v) >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
  if (Math.abs(v) >= 1e4) return `${(v / 1e3).toFixed(0)}K`;
  return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
};
const day = (d) => (d ? new Date(d).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "—");

// first / last activity over both directions (either side may be empty)
function span(d) {
  const ts = [d.sent.first, d.sent.last, d.received.first, d.received.last]
    .filter(Boolean)
    .map((x) => new Date(x).getTime());
  return ts.length ? { first: Math.min(...ts), last: Math.max(...ts) } : {};
}

function Kpi({ icon: Icon, label, value, sub, tone = "#94a3b8" }) {
  return (
    <div className="card p-4">
      <div className="flex items-center justify-between">
        <p className="text-[11px] uppercase tracking-wider text-slate-500">{label}</p>
        <Icon className="w-4 h-4" style={{ color: tone }} />
      </div>
      <p className="text-2xl font-bold text-white tabular-nums mt-1.5">{value}</p>
      {sub && <p className="text-[11px] text-slate-500 mt-0.5">{sub}</p>}
    </div>
  );
}

/** Daily activity: grey = all transfers, red = flagged; the line is the day's highest risk score. */
function Timeline({ data }) {
  const W = 720;
  const H = 150;
  const pad = { l: 28, r: 8, t: 10, b: 22 };
  const n = data.length;
  const maxN = Math.max(1, ...data.map((d) => d.n));
  const bw = Math.max(2, Math.min(28, (W - pad.l - pad.r) / Math.max(n, 1) - 3));
  const x = (i) => pad.l + ((i + 0.5) * (W - pad.l - pad.r)) / Math.max(n, 1);
  const y = (v) => pad.t + (1 - v / maxN) * (H - pad.t - pad.b);
  const yr = (v) => pad.t + (1 - v / 100) * (H - pad.t - pad.b);
  const line = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${yr(d.maxRisk).toFixed(1)}`).join(" ");
  const ticks = n <= 8 ? data.map((_, i) => i) : [0, Math.floor(n / 2), n - 1];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto" role="img" aria-label="Daily activity of this account">
      {[0, 0.5, 1].map((f) => (
        <line key={f} x1={pad.l} x2={W - pad.r} y1={pad.t + f * (H - pad.t - pad.b)} y2={pad.t + f * (H - pad.t - pad.b)} stroke="currentColor" className="text-slate-800" />
      ))}
      <text x={pad.l - 6} y={pad.t + 4} textAnchor="end" className="fill-slate-500" fontSize="9">{maxN}</text>
      <text x={pad.l - 6} y={H - pad.b} textAnchor="end" className="fill-slate-500" fontSize="9">0</text>
      {data.map((d, i) => (
        <g key={d.day}>
          <title>{`${d.day}: ${d.n} transfer(s), ${d.flagged} flagged, highest risk ${Math.round(d.maxRisk)}`}</title>
          <rect x={x(i) - bw / 2} y={y(d.n)} width={bw} height={H - pad.b - y(d.n)} rx="1.5" className="fill-slate-600" opacity="0.55" />
          {d.flagged > 0 && <rect x={x(i) - bw / 2} y={y(d.flagged)} width={bw} height={H - pad.b - y(d.flagged)} rx="1.5" fill="#ef4444" />}
        </g>
      ))}
      {n > 1 && <path d={line} fill="none" stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="3 2" />}
      {ticks.map((i) => (
        <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="fill-slate-500" fontSize="9">
          {data[i].day.slice(5)}
        </text>
      ))}
    </svg>
  );
}

function Parties({ title, rows, jobId, dir }) {
  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-3 border-b border-slate-700">
        <h3 className="section-title">{title}</h3>
      </div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-xs text-slate-500">No {dir === "out" ? "outgoing" : "incoming"} transfers.</p>
      ) : (
        <table className="dg-table w-full text-xs">
          <thead>
            <tr>
              <th>Account</th>
              <th className="text-right">Transfers</th>
              <th className="text-right">Amount</th>
              <th className="text-right">Flagged</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.account}>
                <td className="px-4 py-2">
                  <Link to={`/accounts/${encodeURIComponent(p.account)}${jobId ? `?jobId=${jobId}` : ""}`} className="font-mono text-sky-300 hover:underline">
                    {p.account}
                  </Link>
                </td>
                <td className="px-4 py-2 text-right tabular-nums text-slate-300">{nf(p.n)}</td>
                <td className="px-4 py-2 text-right tabular-nums text-slate-200">{money(p.amount)}</td>
                <td className="px-4 py-2 text-right tabular-nums" style={{ color: p.flagged ? "#ef4444" : undefined }}>
                  {nf(p.flagged)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function AccountPage() {
  const { account } = useParams();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const jobParam = params.get("jobId") || "";
  const [scope, setScope] = useState(jobParam ? "job" : "all");
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => setScope(jobParam ? "job" : "all"), [account, jobParam]);

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    accountAPI
      .profile(account, scope === "job" && jobParam ? jobParam : undefined)
      .then((r) => live && setData(r.data))
      .catch((e) => live && setError({ status: e?.response?.status, message: e?.response?.data?.error || e.message }));
    return () => {
      live = false;
    };
  }, [account, scope, jobParam]);

  const color = LEVEL_COLORS[data?.risk?.level] || "#94a3b8";
  const maxReason = useMemo(() => Math.max(1e-9, ...(data?.reasons || []).map((r) => r.value)), [data]);
  const jobId = scope === "job" ? jobParam : "";

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Account profile"
        title={<span className="font-mono">{account}</span>}
        sub="Everything DeepGuard has seen for this account: money in and out, who it deals with, how risky its transfers were and why."
        actions={
          <>
            {jobParam && (
              <Segmented
                ariaLabel="Scope"
                value={scope}
                onChange={setScope}
                options={[
                  { value: "job", label: "This analysis" },
                  { value: "all", label: "All analyses" },
                ]}
              />
            )}
            <button className="btn-ghost text-xs" onClick={() => navigate(-1)}>
              <ArrowLeft className="w-3.5 h-3.5" /> Back
            </button>
          </>
        }
      />

      {error ? (
        error.status === 404 ? (
          <EmptyState icon={IconTransfers} title="No transactions for this account">
            {scope === "job" ? "Try “All analyses” to look across every uploaded file." : "This account does not appear in any analysis."}
            {scope === "job" && (
              <span className="block mt-3">
                <button className="btn-secondary text-xs" onClick={() => setParams({})}>
                  Look in all analyses
                </button>
              </span>
            )}
          </EmptyState>
        ) : (
          <Notice tone="error">Could not load the account: {error.message}</Notice>
        )
      ) : !data ? (
        <>
          <SkeletonStats />
          <SkeletonChart h={170} />
          <div className="grid lg:grid-cols-2 gap-4">
            <SkeletonTable rows={5} cols={4} />
            <SkeletonTable rows={5} cols={4} />
          </div>
        </>
      ) : (
        <>
          {/* verdict strip */}
          <div className="card p-5 flex items-center gap-5 flex-wrap" style={{ borderColor: `${color}55` }}>
            <div className="flex items-center gap-4">
              <div className="w-16 h-16 rounded-full grid place-items-center border-4 tabular-nums text-xl font-bold" style={{ borderColor: color, color }}>
                {data.risk.score}
              </div>
              <div>
                <span className="chip" style={{ color, borderColor: `${color}66`, background: `${color}1f` }}>
                  {data.risk.level} risk account
                </span>
                <p className="text-xs text-slate-400 mt-1.5 max-w-md">
                  Based on its riskiest transfer ({data.risk.maxRisk}), the share of its transfers that were flagged ({(data.risk.flaggedShare * 100).toFixed(1)}%)
                  {data.risk.confirmedCases ? ` and ${data.risk.confirmedCases} confirmed fraud ${data.risk.confirmedCases === 1 ? "case" : "cases"}` : ""}.
                </p>
              </div>
            </div>
            <div className="flex-1" />
            {data.passThrough > 0.8 && data.sent.n > 0 && data.received.n > 0 && (
              <Notice tone="warn" className="max-w-md">
                Money in and money out are almost equal ({Math.round(data.passThrough * 100)}%). Accounts that pass funds straight through are a common
                sign of a money mule.
              </Notice>
            )}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Kpi icon={IconTransfers} label="Sent" value={money(data.sent.amount)} sub={`${nf(data.sent.n)} ${data.sent.n === 1 ? "transfer" : "transfers"} · ${nf(data.topReceivers.length)}${data.topReceivers.length >= 8 ? "+" : ""} ${data.topReceivers.length === 1 ? "receiver" : "receivers"}`} tone="#38bdf8" />
            <Kpi icon={IconTransfers} label="Received" value={money(data.received.amount)} sub={`${nf(data.received.n)} ${data.received.n === 1 ? "transfer" : "transfers"} · ${nf(data.topSenders.length)}${data.topSenders.length >= 8 ? "+" : ""} ${data.topSenders.length === 1 ? "sender" : "senders"}`} tone="#2dd4bf" />
            <Kpi icon={IconFlag} label="Flagged transfers" value={nf(data.risk.flagged)} sub={`${money(data.sent.flaggedAmount + data.received.flaggedAmount)} involved`} tone="#ef4444" />
            <Kpi
              icon={IconMeter}
              label="Active"
              value={day(span(data).first)}
              sub={`last seen ${day(span(data).last)}`}
            />
          </div>

          <div className="grid lg:grid-cols-5 gap-4">
            <div className="card p-4 lg:col-span-3">
              <div className="flex items-center justify-between mb-2">
                <h3 className="section-title">Activity over time</h3>
                <div className="flex items-center gap-3 text-[10.5px] text-slate-500">
                  <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-slate-600" /> transfers</span>
                  <span className="flex items-center gap-1"><i className="w-2 h-2 rounded-sm bg-red-500" /> flagged</span>
                  <span className="flex items-center gap-1"><i className="w-3 border-t border-dashed border-amber-500" /> highest risk</span>
                </div>
              </div>
              <Timeline data={data.timeline} />
            </div>
            <div className="card p-4 lg:col-span-2">
              <h3 className="section-title">Why its transfers look suspicious</h3>
              <p className="section-sub mb-3">Average SHAP push towards “fraud” over its flagged transfers.</p>
              {data.reasons.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">None of its transfers were flagged, so there is nothing to explain.</p>
              ) : (
                <ul className="space-y-2.5">
                  {data.reasons.map((r) => (
                    <li key={r.feature} title={r.desc}>
                      <div className="flex justify-between text-xs mb-1">
                        <span className="text-slate-200">{r.label}</span>
                        <span className="text-slate-500 tabular-nums">+{r.value.toFixed(2)}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-full bg-red-500/80" style={{ width: `${(r.value / maxReason) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <Parties title="Sends money to" rows={data.topReceivers} jobId={jobId} dir="out" />
            <Parties title="Receives money from" rows={data.topSenders} jobId={jobId} dir="in" />
          </div>

          <div className="card overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-700 flex items-center justify-between">
              <h3 className="section-title">Flagged transfers</h3>
              <span className="text-[11px] text-slate-500">highest risk first{data.risk.flagged > 25 ? " · top 25" : ""}</span>
            </div>
            {data.flaggedTransactions.length === 0 ? (
              <p className="px-4 py-6 text-xs text-slate-500">No flagged transfers.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="dg-table w-full text-xs">
                  <thead>
                    <tr>
                      <th>Risk</th>
                      <th>Transaction</th>
                      <th>Direction</th>
                      <th className="text-right">Amount</th>
                      <th>Typology</th>
                      <th>Review</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.flaggedTransactions.map((t) => (
                      <tr key={`${t.jobId}-${t.transactionId}`}>
                        <td className="px-4 py-2 font-bold tabular-nums" style={{ color: LEVEL_COLORS[t.riskLevel] }}>
                          {Number(t.riskScore).toFixed(1)}
                        </td>
                        <td className="px-4 py-2">
                          <Link to={`/analysis/${t.jobId}?q=${encodeURIComponent(t.transactionId)}`} className="font-mono text-sky-300 hover:underline">
                            {t.transactionId}
                          </Link>
                          <p className="text-[10.5px] text-slate-500">{day(t.timestamp)}</p>
                        </td>
                        <td className="px-4 py-2 font-mono text-slate-400 whitespace-nowrap">
                          {t.account === data.account ? (
                            <>out → {t.toAccount}</>
                          ) : (
                            <>in ← {t.account}</>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right tabular-nums text-slate-200">{money(t.amountPaid)}</td>
                        <td className="px-4 py-2 text-slate-300">{t.fraudCategory}</td>
                        <td className="px-4 py-2">
                          <CaseStatusChip status={t.reviewStatus || "untriaged"} verdict={t.reviewVerdict} />
                        </td>
                        <td className="px-4 py-2">
                          <button
                            className="icon-btn hover:text-sky-300"
                            title="Trace this transfer in the network"
                            aria-label={`Trace ${t.transactionId}`}
                            onClick={() => navigate(`/graph/${encodeURIComponent(t.transactionId)}?jobId=${t.jobId}`)}
                          >
                            <GitBranch className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="card overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center gap-2">
                <IconCases className="w-4 h-4 text-slate-500" />
                <h3 className="section-title">Investigation cases</h3>
              </div>
              {data.cases.length === 0 ? (
                <p className="px-4 py-6 text-xs text-slate-500">
                  No case has been opened on this account. Open one from a flagged transfer in <Link className="text-sky-300 hover:underline" to="/cases">Cases</Link>.
                </p>
              ) : (
                <ul className="divide-y divide-slate-800">
                  {data.cases.map((c) => (
                    <li key={`${c.jobId}-${c.transactionId}`} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono text-xs text-slate-200">{c.transactionId}</p>
                        <p className="text-[10.5px] text-slate-500 truncate">
                          {c.assignee?.email ? `${c.assignee.email} · ` : ""}
                          {c.noteCount} note(s) · updated {timeAgo(c.updatedAt)}
                        </p>
                      </div>
                      <CaseStatusChip status={c.status} verdict={c.verdict} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="card overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-700 flex items-center gap-2">
                <IconTrail className="w-4 h-4 text-slate-500" />
                <h3 className="section-title">Seen in analyses</h3>
              </div>
              {data.repeated > 0 && (
                <p className="px-4 py-2.5 border-b border-slate-800 text-xs text-slate-400">
                  Some of these files contain the same transfers. Each transfer is counted only once on this page.
                </p>
              )}
              <ul className="divide-y divide-slate-800">
                {data.jobs.map((j) => (
                  <li key={j.jobId} className="px-4 py-2.5 flex items-center justify-between gap-3">
                    <Link to={`/analysis/${j.jobId}?q=${encodeURIComponent(data.account)}`} className="text-xs text-sky-300 hover:underline truncate">
                      {j.fileName || j.jobId}
                    </Link>
                    <span className="text-[10.5px] text-slate-500 flex-shrink-0">{timeAgo(j.completedAt)}</span>
                  </li>
                ))}
              </ul>
              {data.formats.length > 0 && (
                <div className="px-4 py-3 border-t border-slate-800 flex flex-wrap gap-1.5">
                  {data.formats.map((f) => (
                    <span key={f.format} className="chip border-slate-700 text-slate-300">
                      {f.format} · {nf(f.n)}
                      {f.flagged ? <b className="text-red-400 ml-1">{nf(f.flagged)}!</b> : null}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
