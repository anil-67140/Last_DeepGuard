// The riskiest accounts across every analysis the user may see, so an investigation can start from the customer.
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { accountAPI } from "../utils/api";
import { PageHeader, Segmented, EmptyState, LoadError, SkeletonTable, timeAgo, nf } from "../components/ui";
import { IconSearch, IconTransfers } from "../components/icons";
import { LEVEL_COLORS } from "../components/viz/riskBands";
import { RuleChips } from "../utils/triage";
import { fmtUsd } from "../utils/graphModel";
import { Pager } from "./admin/AuditTab";

const PAGE = 25;
const LEVELS = ["Critical", "High", "Medium", "Low"];

export default function AccountsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const level = LEVELS.includes(params.get("level")) ? params.get("level") : "";
  const [qInput, setQInput] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const req = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setQ(qInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const load = () => {
    const id = ++req.current;
    setLoading(true);
    accountAPI
      .list({ level: level || undefined, q: q || undefined, page, limit: PAGE })
      .then((r) => {
        if (id !== req.current) return;
        setData(r.data);
        setError(null);
      })
      .catch((e) => id === req.current && setError(e))
      .finally(() => id === req.current && setLoading(false));
  };
  useEffect(load, [level, q, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const all = data ? Object.values(data.levels).reduce((a, b) => a + b, 0) : 0;
  const open = (a) => navigate(`/accounts/${encodeURIComponent(a)}`);

  return (
    <div className="page space-y-6">
      <PageHeader
        eyebrow="Investigation"
        title="Risky accounts"
        sub="Every account that sent or received an alert, riskiest first. Open one to see its money in and out, who it deals with and why it was flagged."
      />
      <div className="card overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-700 flex items-center gap-3 flex-wrap">
          <Segmented
            ariaLabel="Account risk level"
            value={level}
            onChange={(v) => {
              setParams(v ? { level: v } : {}, { replace: true });
              setPage(1);
            }}
            options={[
              { value: "", label: "All", count: data ? nf(all) : undefined },
              ...LEVELS.map((l) => ({ value: l, label: l, count: data ? nf(data.levels[l]) : undefined })),
            ]}
          />
          <div className="flex-1" />
          <label className="relative">
            <IconSearch className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" />
            <input className="input text-xs !py-1.5 pl-8 w-56" placeholder="Account number…" value={qInput} onChange={(e) => setQInput(e.target.value)} aria-label="Search accounts" />
          </label>
        </div>

        <p className="px-4 py-2.5 border-b border-slate-700 text-xs text-slate-400">
          Account score (0–100): 70% its riskiest transfer, 20% the share of its transfers that were flagged, +5 for more than one flagged transfer, +10 once fraud
          is confirmed on it. A transfer that was uploaded more than once counts once.
          {data?.capped && " Only the 5,000 accounts with the riskiest alerts are listed."}
        </p>

        {error ? (
          <LoadError error={error} onRetry={load} className="m-4" />
        ) : !data ? (
          <SkeletonTable rows={8} cols={7} title={false} className="border-0 rounded-none" />
        ) : data.items.length === 0 ? (
          <EmptyState icon={IconTransfers} title="No accounts here">
            {q || level ? "No account matches these filters." : "Accounts appear here as soon as an analysis raises an alert."}
          </EmptyState>
        ) : (
          <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
            <table className="dg-table w-full text-xs">
              <thead>
                <tr>
                  <th className="w-10">#</th>
                  <th>Account score</th>
                  <th>Account</th>
                  <th className="text-right">Flagged transfers</th>
                  <th className="text-right">Riskiest transfer</th>
                  <th className="text-right">Flagged money</th>
                  <th>AML rules</th>
                  <th>Last activity</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => {
                  const color = LEVEL_COLORS[a.level] || "#94a3b8";
                  return (
                    <tr
                      key={a.account}
                      tabIndex={0}
                      onClick={() => open(a.account)}
                      onKeyDown={(e) => e.key === "Enter" && open(a.account)}
                      className="cursor-pointer outline-none hover:bg-slate-800/40 focus-visible:bg-slate-800/60"
                    >
                      <td className="px-4 py-2.5 text-slate-500 tabular-nums">{nf(a.rank)}</td>
                      <td className="px-4 py-2.5">
                        <span className="inline-flex items-center gap-2">
                          <span className="w-16 h-1.5 rounded-full bg-slate-700 overflow-hidden" aria-hidden="true">
                            <span className="block h-full rounded-full" style={{ width: `${a.score}%`, background: color }} />
                          </span>
                          <span className="font-bold tabular-nums" style={{ color }}>
                            {a.score}
                          </span>
                          <span className="text-[10.5px] text-slate-500">{a.level}</span>
                        </span>
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-slate-200">{a.account}</span>
                        {a.confirmedCases > 0 && <span className="block text-[10.5px] text-red-300">fraud confirmed</span>}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">
                        {nf(a.flagged)} <span className="text-slate-500">of {nf(a.total)}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-200">{Number(a.maxRisk).toFixed(1)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-slate-200" title="In US dollars, at fixed approximate exchange rates">
                        {a.flagged ? fmtUsd(a.flaggedUsd) : "—"}
                      </td>
                      <td className="px-4 py-2.5 max-w-[14rem]">
                        <RuleChips rules={a.rules} />
                      </td>
                      <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{timeAgo(a.last)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {data?.total > PAGE && (
          <Pager
            page={page}
            pages={Math.ceil(data.total / PAGE)}
            setPage={setPage}
            text={`${nf((page - 1) * PAGE + 1)}–${nf(Math.min(page * PAGE, data.total))} of ${nf(data.total)}`}
          />
        )}
      </div>
    </div>
  );
}
