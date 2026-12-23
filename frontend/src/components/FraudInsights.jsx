/**
 * Dashboard "what did we find?" section — written for someone who is not a data scientist.
 *
 *  - KeyFindings:   4-5 plain sentences generated from the numbers ("Bitcoin transfers are flagged 6× more often…")
 *  - DetectionFunnel: checked → worth a look → flagged → critical, as stepped bars with exact counts
 *  - PaymentRisk:   which payment methods get flagged most (rate vs. the overall average)
 *  - HourStrip:     a 24-hour SVG strip showing when flagged transfers happen
 *  - AccountsToInvestigate: the senders with the most flagged transfers, one click to their transactions
 *
 * All numbers come from the per-job summaries the backend builds while a file is analysed (no extra scans).
 */
import { useNavigate } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { LEVEL_COLORS } from "./viz/riskBands";

const nf = (n) => Number(n || 0).toLocaleString();
const pct = (x, d = 2) => `${(x * 100).toFixed(d)}%`;
const money = (n) => {
  const v = Number(n || 0);
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
};
const hh = (h) => `${String(h).padStart(2, "0")}:00`;

function Header({ title, sub, right }) {
  return (
    <div className="flex items-start justify-between gap-3 mb-4">
      <div>
        <h3 className="section-title">{title}</h3>
        {sub && <p className="text-xs text-slate-500 mt-0.5">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

/* ───────────────────────── key findings ───────────────────────── */

export function buildFindings({ totals, byLevel, insights }) {
  const out = [];
  const total = totals.totalTransactions || 0;
  const flagged = totals.totalFlagged || 0;
  if (!total) return out;
  const per10k = (flagged / total) * 10000;
  out.push({
    tone: flagged ? "warn" : "ok",
    text: flagged
      ? `${nf(flagged)} of ${nf(total)} transactions were flagged as possible money laundering — about ${per10k < 1 ? per10k.toFixed(2) : Math.round(per10k)} in every 10,000.`
      : `None of the ${nf(total)} transactions crossed the alert threshold.`,
  });
  if (byLevel.Critical)
    out.push({
      tone: "danger",
      text: `${nf(byLevel.Critical)} are Critical — the model is most certain about these, so review them first.`,
    });
  if (insights?.flaggedAmount)
    out.push({
      tone: "warn",
      text: `${money(insights.flaggedAmount)} moved through flagged transactions.`,
    });
  const avgRate = flagged / Math.max(total, 1);
  const risky = (insights?.byFormat || [])
    .filter((f) => f.flagged >= 3 && f.total >= 50)
    .sort((a, b) => b.rate - a.rate)[0];
  if (risky && avgRate > 0 && risky.rate > avgRate * 1.5)
    out.push({
      tone: "info",
      text: `${risky.format} payments are flagged ${(risky.rate / avgRate).toFixed(1)}× more often than average (${pct(risky.rate)} vs ${pct(avgRate)}).`,
    });
  const hours = insights?.byHour || [];
  const peak = hours.reduce((b, h) => (h.flagged > (b?.flagged || 0) ? h : b), null);
  if (peak && peak.flagged > 0)
    out.push({
      tone: "info",
      text: `Most flagged activity happens around ${hh(peak.hour)} (${nf(peak.flagged)} flagged in that hour).`,
    });
  const acc = insights?.topAccounts?.[0];
  if (acc && acc.flagged > 1)
    out.push({
      tone: "info",
      text: `Account ${acc.account} sent the most flagged transfers (${nf(acc.flagged)}, ${money(acc.amount)}) — a good place to start tracing.`,
    });
  return out;
}

const TONE = {
  danger: "#ef4444",
  warn: "#f59e0b",
  info: "var(--accent)",
  ok: "#22c55e",
};

export function KeyFindings({ findings }) {
  if (!findings.length) return null;
  return (
    <div className="card">
      <Header
        title="Key findings"
        sub="What the models found, in plain words"
      />
      <ol className="space-y-2.5">
        {findings.map((f, i) => (
          <li key={i} className="flex gap-3 text-[13px] leading-relaxed text-slate-300">
            <svg viewBox="0 0 20 20" className="w-5 h-5 flex-shrink-0 mt-px" aria-hidden="true">
              <circle cx="10" cy="10" r="9" fill="none" stroke={TONE[f.tone]} strokeWidth="1.5" />
              <text x="10" y="14" textAnchor="middle" fontSize="10" fontWeight="600" fill={TONE[f.tone]}>
                {i + 1}
              </text>
            </svg>
            <span>{f.text}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* ───────────────────────── detection funnel ───────────────────────── */

export function DetectionFunnel({ total, byLevel, flagged }) {
  const review = byLevel.Critical + byLevel.High + byLevel.Medium;
  const steps = [
    { label: "Transactions checked", value: total, color: "#64748b", note: "every row in the uploaded files" },
    { label: "Worth a look", value: review, color: LEVEL_COLORS.Medium, note: "Medium risk or above" },
    { label: "Flagged as suspicious", value: flagged, color: LEVEL_COLORS.High, note: "above the alert threshold" },
    { label: "Critical", value: byLevel.Critical, color: LEVEL_COLORS.Critical, note: "highest certainty" },
  ];
  // log scale so 0.1% of a million rows is still a visible bar
  const w = (v) => (v > 0 && total > 0 ? Math.max(3, (Math.log10(v + 1) / Math.log10(total + 1)) * 100) : 0);
  return (
    <div className="card">
      <Header
        title="From all transactions to the ones that matter"
        sub="Each step narrows the list an investigator has to read"
      />
      <div className="space-y-3.5">
        {steps.map((s, i) => (
          <div key={s.label}>
            <div className="flex items-baseline justify-between text-xs mb-1.5">
              <span className="text-slate-300">
                <b className="text-white font-semibold">{s.label}</b>
                <span className="text-slate-500 ml-1.5 hidden sm:inline">{s.note}</span>
              </span>
              <span className="tabular-nums text-slate-400">
                <b className="text-white font-semibold">{nf(s.value)}</b>
                {i > 0 && total > 0 && (
                  <span className="ml-2 text-slate-500">{pct(s.value / total)}</span>
                )}
              </span>
            </div>
            <div className="h-2.5 rounded-sm bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-sm grow-right"
                style={{ width: `${w(s.value)}%`, background: s.color, animationDelay: `${i * 80}ms` }}
              />
            </div>
          </div>
        ))}
      </div>
      <p className="text-[10px] text-slate-600 mt-3">Bar lengths use a log scale so small groups stay visible.</p>
    </div>
  );
}

/* ───────────────────────── payment methods ───────────────────────── */

export function PaymentRisk({ byFormat, avgRate }) {
  const rows = (byFormat || []).filter((f) => f.total > 0).sort((a, b) => b.rate - a.rate);
  const maxRate = Math.max(...rows.map((r) => r.rate), avgRate || 0, 1e-9);
  return (
    <div className="card">
      <Header
        title="Which payment methods get flagged"
        sub="Share of each method's transactions that were flagged"
      />
      {rows.length ? (
        <div className="space-y-3">
          {rows.slice(0, 7).map((r) => {
            const x = avgRate > 0 ? r.rate / avgRate : 0;
            return (
              <div key={r.format}>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-slate-300">{r.format}</span>
                  <span className="tabular-nums text-slate-400">
                    <b className="text-white font-semibold">{pct(r.rate)}</b>
                    <span className="ml-2 text-slate-500">
                      {nf(r.flagged)} of {nf(r.total)}
                    </span>
                  </span>
                </div>
                <svg viewBox="0 0 100 8" preserveAspectRatio="none" className="w-full h-2" aria-hidden="true">
                  <rect x="0" y="0" width="100" height="8" rx="1" fill="rgb(var(--c-slate-800))" />
                  <rect
                    x="0"
                    y="0"
                    width={Math.max(r.flagged ? 1 : 0, (r.rate / maxRate) * 100)}
                    height="8"
                    rx="1"
                    fill={x >= 2 ? LEVEL_COLORS.Critical : x >= 1.2 ? LEVEL_COLORS.High : "var(--accent)"}
                  />
                  {avgRate > 0 && (
                    <line
                      x1={(avgRate / maxRate) * 100}
                      x2={(avgRate / maxRate) * 100}
                      y1="0"
                      y2="8"
                      stroke="var(--fg)"
                      strokeWidth="0.6"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </svg>
              </div>
            );
          })}
          <p className="text-[10px] text-slate-500 flex items-center gap-1.5 pt-1">
            <svg width="2" height="10" aria-hidden="true">
              <line x1="1" x2="1" y1="0" y2="10" stroke="var(--fg)" />
            </svg>
            overall average ({pct(avgRate || 0)}) · red = more than twice the average
          </p>
        </div>
      ) : (
        <p className="text-xs text-slate-500 py-8 text-center">No data yet</p>
      )}
    </div>
  );
}

/* ───────────────────────── hour of day ───────────────────────── */

export function HourStrip({ byHour }) {
  const hours = byHour || [];
  const max = Math.max(1, ...hours.map((h) => h.flagged || 0));
  const totalFlagged = hours.reduce((a, h) => a + (h.flagged || 0), 0);
  const peak = hours.reduce((b, h) => (h.flagged > (b?.flagged ?? -1) ? h : b), null);
  const night = hours.filter((h) => h.hour >= 22 || h.hour <= 5).reduce((a, h) => a + (h.flagged || 0), 0);
  const W = 24 * 14;
  return (
    <div className="card">
      <Header title="When flagged transfers happen" sub="Flagged transactions by hour of the day (file time)" />
      {totalFlagged ? (
        <>
          <svg viewBox={`0 0 ${W} 74`} className="w-full h-auto" role="img" aria-label="Flagged transactions by hour">
            {hours.map((h) => {
              const v = (h.flagged || 0) / max;
              const bh = Math.max(v * 46, h.flagged ? 2 : 0);
              return (
                <g key={h.hour}>
                  <title>{`${hh(h.hour)} — ${nf(h.flagged)} flagged of ${nf(h.total)}`}</title>
                  <rect x={h.hour * 14 + 1.5} y={4} width={11} height={46} rx={1.5} fill="rgb(var(--c-slate-800))" />
                  <rect
                    x={h.hour * 14 + 1.5}
                    y={50 - bh}
                    width={11}
                    height={bh}
                    rx={1.5}
                    fill={h.hour === peak?.hour ? LEVEL_COLORS.Critical : "var(--accent)"}
                    opacity={0.35 + v * 0.65}
                  />
                </g>
              );
            })}
            <rect x={22 * 14} y={56} width={2 * 14} height={2} fill="rgb(var(--c-slate-600))" />
            <rect x={0} y={56} width={6 * 14} height={2} fill="rgb(var(--c-slate-600))" />
            {[0, 6, 12, 18, 23].map((h) => (
              <text key={h} x={h * 14 + 7} y={70} textAnchor="middle" fontSize="9" fill="var(--chart-axis)">
                {String(h).padStart(2, "0")}
              </text>
            ))}
          </svg>
          <div className="flex flex-wrap gap-x-5 gap-y-1 mt-2 text-xs text-slate-400">
            <span>
              Peak: <b className="text-white">{hh(peak.hour)}</b>
            </span>
            <span>
              Night (22:00–05:59): <b className="text-white">{pct(night / totalFlagged, 0)}</b> of flagged
            </span>
          </div>
        </>
      ) : (
        <p className="text-xs text-slate-500 py-8 text-center">No flagged transactions yet</p>
      )}
    </div>
  );
}

/* ───────────────────────── accounts ───────────────────────── */

export function AccountsToInvestigate({ accounts }) {
  const navigate = useNavigate();
  const rows = accounts || [];
  const max = Math.max(1, ...rows.map((a) => a.flagged));
  return (
    <div className="card">
      <Header
        title="Accounts to investigate"
        sub="Senders with the most flagged transfers — click one to open its account profile"
      />
      {rows.length ? (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-[13px]">
            <thead>
              <tr className="text-xs text-slate-500 border-b border-slate-700">
                <th className="text-left font-medium px-1 pb-2">Account</th>
                <th className="text-left font-medium px-1 pb-2 w-2/5">Flagged transfers</th>
                <th className="text-right font-medium px-1 pb-2">Amount</th>
                <th className="text-right font-medium px-1 pb-2">Top score</th>
                <th className="w-4" />
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr
                  key={a.account}
                  onClick={() => navigate(`/accounts/${encodeURIComponent(a.account)}${a.jobId ? `?jobId=${encodeURIComponent(a.jobId)}` : ""}`)}
                  className="border-b border-slate-800 last:border-0 cursor-pointer hover:bg-slate-800/60"
                >
                  <td className="px-1 py-2 font-mono text-xs text-slate-200">{a.account}</td>
                  <td className="px-1 py-2">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 flex-1 max-w-[120px] rounded-sm bg-slate-800 overflow-hidden">
                        <div className="h-full rounded-sm" style={{ width: `${(a.flagged / max) * 100}%`, background: LEVEL_COLORS.High }} />
                      </div>
                      <span className="tabular-nums text-white font-medium">{nf(a.flagged)}</span>
                    </div>
                  </td>
                  <td className="px-1 py-2 text-right tabular-nums text-slate-300">{money(a.amount)}</td>
                  <td className="px-1 py-2 text-right tabular-nums">
                    <span
                      className="font-semibold"
                      style={{ color: a.maxScore >= 80 ? LEVEL_COLORS.Critical : LEVEL_COLORS.High }}
                    >
                      {Number(a.maxScore || 0).toFixed(0)}
                    </span>
                  </td>
                  <td className="py-2 text-slate-600">
                    <ChevronRight className="w-3.5 h-3.5" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-xs text-slate-500 py-8 text-center">No flagged accounts yet</p>
      )}
    </div>
  );
}
