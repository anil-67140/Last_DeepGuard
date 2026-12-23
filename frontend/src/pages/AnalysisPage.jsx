import { useState, useEffect, useRef } from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import { useSelector } from "react-redux";
import { can } from "../utils/permissions";
import {
  analysisAPI,
  uploadAPI,
  reportAPI,
  dashboardAPI,
  saveBlob,
} from "../utils/api";
import {
  Notice,
  Segmented,
  EmptyState,
  IntegrityVerdict,
} from "../components/ui";
import TxExplainPanel from "../components/viz/TxExplainPanel";
import { CaseStatusChip } from "../components/CaseReview";
import { LEVEL_COLORS } from "../components/viz/riskBands";
import { TimeBreakdown } from "../components/JobTime";
import { formatDuration, getJobTiming } from "../utils/duration";
import { formatDistanceToNow } from "date-fns";
import toast from "react-hot-toast";
import {
  Search,
  Filter,
  Download,
  GitBranch,
  ChevronLeft,
  Loader2,
  AlertTriangle,
  CheckCircle,
  BarChart3,
  X,
  FileDown,
  ShieldCheck,
  Activity,
  Flame,
  Gauge as GaugeIcon,
  Network,
  Timer,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  SearchX,
} from "lucide-react";

const RISK_COLORS = {
  Critical: "#ef4444",
  High: "#f59e0b",
  Medium: "#3b82f6",
  Low: "#22c55e",
};

function StatTile({
  icon: Icon,
  label,
  value,
  sub,
  color,
  bar,
  onClick,
  active,
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      type={onClick ? "button" : undefined}
      onClick={onClick}
      aria-expanded={onClick ? !!active : undefined}
      className={`rounded-xl border bg-slate-800/40 px-4 py-3 min-w-0 fade-up text-left ${
        onClick ? "cursor-pointer hover:border-slate-500 " : ""
      }${active ? "border-emerald-500/50" : "border-slate-700/60"}`}
    >
      <div className="flex items-center gap-2 mb-1">
        <Icon className="w-3.5 h-3.5" style={{ color }} />
        <span className="eyebrow">{label}</span>
      </div>
      <p className="text-xl font-bold text-white tabular-nums leading-tight">
        {value}
      </p>
      {bar != null ? (
        <div className="h-1 rounded-full bg-slate-700 mt-2 overflow-hidden">
          <div
            className="h-full rounded-full grow-right"
            style={{ width: `${Math.min(100, bar)}%`, background: color }}
          />
        </div>
      ) : (
        sub && (
          <p className="text-[11px] text-slate-500 mt-0.5 truncate">{sub}</p>
        )
      )}
    </Tag>
  );
}

export default function AnalysisPage() {
  const role = useSelector((s) => s.auth.role);
  const canGenerate = can(role, "report:generate"); // FR-17
  const canExport = can(role, "data:export"); // analysts are view-only
  const { jobId } = useParams();
  const navigate = useNavigate();
  const [job, setJob] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [filter, setFilter] = useState("all");
  // ?q=ACCOUNT (e.g. from the dashboard's "Accounts to investigate") opens the table already searched
  const [params] = useSearchParams();
  const initialQ = (params.get("q") || "").trim();
  const [search, setSearch] = useState(initialQ); // applied (debounced) search
  const [searchInput, setSearchInput] = useState(initialQ); // what is typed
  const [loadError, setLoadError] = useState(null); // a real server error (not "offline")
  const [loading, setLoading] = useState(true);
  const [selectedTx, setSelectedTx] = useState(null);
  const [showTime, setShowTime] = useState(false); // "where did the time go" panel
  const [generatingReport, setGeneratingReport] = useState(false);
  const [threshold, setThreshold] = useState(null); // alert threshold (0-1) from the AI engine — for the gauge marker
  const [demoData, setDemoData] = useState(false); // true when the API was unreachable and sample data is shown

  const LIMIT = 50;

  useEffect(() => {
    // opening another analysis: forget the previous one's header, selection and errors
    setJob(null);
    setSelectedTx(null);
    setVerifyResult(null);
    setLoadError(null);
    loadJob();
  }, [jobId]);
  useEffect(() => {
    dashboardAPI
      .getPerformance()
      .then((r) => setThreshold(r.data?.ensembleThreshold ?? null))
      .catch(() => {});
  }, []);
  useEffect(() => {
    loadTransactions();
  }, [jobId, page, filter, search]);

  const loadJob = async () => {
    try {
      const res = await uploadAPI.getJobStatus(jobId);
      setJob(res.data);
    } catch (err) {
      // Sample data only when the server can't be reached at all — a real error (404, 403 …) is shown as such.
      if (err.isNetworkError) {
        setJob(MOCK_JOB);
        setDemoData(true);
      } else {
        setLoadError(err.message);
        setJob((j) => j || { originalName: "Analysis not available" });
      }
    }
  };

  // Typing in the search box waits 350 ms before asking the server, instead of one request per key press.
  useEffect(() => {
    const t = setTimeout(() => {
      if (searchInput.trim() !== search) {
        setSearch(searchInput.trim());
        setPage(1);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only the newest request may update the table — a slow older response used to overwrite newer results.
  const reqId = useRef(0);
  const loadTransactions = async () => {
    const id = ++reqId.current;
    setLoading(true);
    try {
      const res = await analysisAPI.getJobTransactions(jobId, {
        page,
        limit: LIMIT,
        filter: filter !== "all" ? filter : undefined,
        search: search || undefined,
      });
      if (id !== reqId.current) return;
      setTransactions(res.data.transactions || []);
      setTotal(res.data.total || 0);
    } catch (err) {
      if (id !== reqId.current) return;
      if (err.isNetworkError) {
        setTransactions(MOCK_TRANSACTIONS);
        setTotal(MOCK_TRANSACTIONS.length);
        setDemoData(true);
      } else {
        setTransactions([]);
        setTotal(0);
        setLoadError(err.message);
      }
    } finally {
      if (id === reqId.current) setLoading(false);
    }
  };

  // ?q=<transaction id> (from Cases / account profile): open that transaction's explanation once it is loaded
  const autoOpened = useRef(false);
  useEffect(() => {
    if (autoOpened.current || !initialQ || selectedTx) return;
    const hit = transactions.find((t) => t.transactionId === initialQ);
    if (hit) {
      autoOpened.current = true;
      setSelectedTx(hit);
    }
  }, [transactions, initialQ, selectedTx]);

  // Keyboard: ↑ / ↓ move through the rows while the explanation panel is open.
  useEffect(() => {
    if (!selectedTx) return;
    const onKey = (e) => {
      const el = e.target;
      if (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const i = transactions.findIndex(
        (t) => t.transactionId === selectedTx.transactionId,
      );
      const next = transactions[i + (e.key === "ArrowDown" ? 1 : -1)];
      if (next) {
        e.preventDefault();
        setSelectedTx(next);
        document
          .getElementById(`tx-row-${next.transactionId}`)
          ?.scrollIntoView({ block: "nearest" });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedTx, transactions]);

  const handleDownloadReport = async () => {
    setGeneratingReport(true);
    try {
      const res = await reportAPI.generateReport(jobId);
      saveBlob(
        new Blob([res.data], { type: "application/pdf" }),
        `DeepGuard_Report_${jobId}.pdf`,
      );
      toast.success("Report downloaded!");
      await loadJob(); // refresh so job.reportHash is populated — enables the Verify button below
    } catch (err) {
      toast.error("Report generation failed: " + err.message);
    } finally {
      setGeneratingReport(false);
    }
  };

  // FR-11 — Evidence Integrity Hash verification
  const [verifying, setVerifying] = useState(false);
  const [verifyResult, setVerifyResult] = useState(null);
  const handleVerifyReport = async () => {
    setVerifying(true);
    try {
      const res = await reportAPI.verifyReport(jobId);
      setVerifyResult(res.data);
    } catch (err) {
      toast.error("Verification failed: " + err.message);
    } finally {
      setVerifying(false);
    }
  };

  const [exporting, setExporting] = useState(false);
  const handleExport = async (format) => {
    setExporting(true);
    try {
      const res = await analysisAPI.exportJob(
        jobId,
        format,
        filter !== "all" ? filter : undefined,
      );
      saveBlob(
        new Blob([res.data], {
          type: format === "csv" ? "text/csv" : "application/json",
        }),
        `deepguard_export_${jobId}.${format}`,
      );
      toast.success(`Exported as ${format.toUpperCase()}`);
    } catch (err) {
      toast.error("Export failed: " + err.message);
    } finally {
      setExporting(false);
    }
  };

  const riskLevelClass = (level) =>
    ({
      Critical: "badge-critical",
      High: "badge-high",
      Medium: "badge-medium",
      Low: "badge-low",
    })[level] || "badge-low";

  // Until the job has loaded, show placeholders — never the sample job (it used to flash "HI_Small_Trans.csv").
  const j = job || {};
  const jobLoading = !job;
  const pages = Math.max(1, Math.ceil(total / LIMIT));

  return (
    <div className="flex h-full">
      {/* ── Main Panel ── */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 border-b border-slate-800/80 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => navigate(-1)}
              className="icon-btn border border-slate-800"
              aria-label="Go back"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            {jobLoading ? (
              <div className="space-y-2">
                <div className="skeleton h-4 w-56" />
                <div className="skeleton h-3 w-40" />
              </div>
            ) : (
              <div className="min-w-0">
                <h1 className="font-bold text-white text-lg tracking-tight truncate">
                  {j.originalName}
                </h1>
                <p className="text-xs text-slate-400 flex items-center gap-2 flex-wrap">
                  <span>
                    {(j.totalTransactions || 0).toLocaleString()} transactions
                  </span>
                  <span className="text-slate-700">•</span>
                  <span className="badge-critical">
                    {(j.criticalCount || 0).toLocaleString()} Critical
                  </span>
                  <span className="badge-high">
                    {Math.max(
                      0,
                      (j.flaggedCount || 0) - (j.criticalCount || 0),
                    ).toLocaleString()}{" "}
                    High
                  </span>
                </p>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {canExport && (
            <div className="flex items-center rounded-xl border border-slate-700 bg-slate-800/60 p-0.5">
              <span className="text-[11px] text-slate-500 px-2.5 hidden sm:inline">
                Export{filter !== "all" ? ` (${filter})` : ""}
              </span>
              {["csv", "json"].map((f) => (
                <button
                  key={f}
                  onClick={() => handleExport(f)}
                  disabled={exporting || demoData}
                  className="text-xs font-semibold text-slate-200 px-3 py-1.5 rounded-lg hover:bg-slate-700 disabled:opacity-40 flex items-center gap-1.5 uppercase"
                  title={`Download ${filter !== "all" ? `the ${filter} rows` : "all rows"} as ${f.toUpperCase()}`}
                >
                  {exporting ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <FileDown className="w-3 h-3" />
                  )}
                  {f}
                </button>
              ))}
            </div>
            )}

            <button
              onClick={handleVerifyReport}
              disabled={verifying || !j.reportHash}
              title={
                !j.reportHash
                  ? "Generate a PDF report first"
                  : "Verify this job's evidence integrity hash"
              }
              className="btn-secondary text-xs !py-2"
            >
              {verifying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5" />
              )}
              Verify
            </button>

            {canGenerate && (
              <button
                onClick={handleDownloadReport}
                disabled={generatingReport || demoData}
                className="btn-primary text-xs !py-2"
              >
                {generatingReport ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Download className="w-3.5 h-3.5" />
                )}
                {generatingReport ? "Generating…" : "PDF report"}
              </button>
            )}
          </div>
        </div>

        {/* FR-11 — Evidence integrity verification result */}
        {verifyResult && (
          <div className="mx-4 sm:mx-6 mt-4 p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/25 flex items-start justify-between gap-3 fade-up">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-emerald-300 mb-1 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5" /> Evidence Integrity —
                SHA-256
              </p>
              <p className="text-[11px] font-mono text-slate-300 break-all">
                {verifyResult.evidenceHash}
              </p>
              <IntegrityVerdict v={verifyResult} />
              <p className="text-[11px] text-slate-500 mt-1">
                Generated{" "}
                {new Date(verifyResult.reportGeneratedAt).toLocaleString()} ·
                compare this against the hash printed in the footer of your PDF
                copy — a match confirms the findings haven't been altered.
              </p>
            </div>
            <button
              onClick={() => setVerifyResult(null)}
              className="text-slate-500 hover:text-slate-300 flex-shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {demoData && (
          <Notice tone="warn" className="mx-4 sm:mx-6 mt-4">
            Backend unreachable — showing randomly generated <b>sample data</b>,
            not real analysis results.
          </Notice>
        )}
        {loadError && !demoData && (
          <Notice
            tone="error"
            className="mx-4 sm:mx-6 mt-4"
            action={
              <button
                className="btn-ghost !py-1 !px-2 text-xs"
                onClick={() => {
                  setLoadError(null);
                  loadJob();
                  loadTransactions();
                }}
              >
                Retry
              </button>
            }
          >
            {loadError}
          </Notice>
        )}

        {/* Job summary */}
        <div
          className={`px-4 sm:px-6 pt-4 grid grid-cols-2 gap-3 md:grid-cols-3 ${selectedTx ? "" : "xl:grid-cols-6"} ${jobLoading ? "opacity-40" : ""}`}
        >
          <StatTile
            icon={Activity}
            label="Transactions"
            color="#38bdf8"
            value={(j.totalTransactions || 0).toLocaleString()}
            sub="rows analysed"
          />
          <StatTile
            icon={Timer}
            label="Time taken"
            color="#34d399"
            value={formatDuration(getJobTiming(j).tookMs)}
            sub={
              getJobTiming(j).parts
                ? `${(getJobTiming(j).rowsPerSec || 0).toLocaleString()} rows/s · details`
                : j.completedAt
                  ? `finished ${formatDistanceToNow(new Date(j.completedAt), { addSuffix: true })}`
                  : null
            }
            onClick={
              getJobTiming(j).parts ? () => setShowTime((v) => !v) : undefined
            }
            active={showTime}
          />
          <StatTile
            icon={Flame}
            label="Flagged"
            color="#f59e0b"
            value={(j.flaggedCount || 0).toLocaleString()}
            sub={`${(((j.flaggedCount || 0) / (j.totalTransactions || 1)) * 100).toFixed(2)}% of file`}
          />
          <StatTile
            icon={AlertTriangle}
            label="Critical"
            color="#ef4444"
            value={(j.criticalCount || 0).toLocaleString()}
            sub={
              j.flaggedCount
                ? `${(((j.criticalCount || 0) / j.flaggedCount) * 100).toFixed(0)}% of flagged`
                : "—"
            }
          />
          <StatTile
            icon={GaugeIcon}
            label="Average risk"
            color="#a78bfa"
            value={`${(j.averageRiskScore || 0).toFixed(1)}`}
            bar={j.averageRiskScore || 0}
          />
          <StatTile
            icon={Network}
            label="Graph model"
            color="#e879f9"
            value={j.usedGnn ? "On" : "Off"}
            sub={j.usedGnn ? "GNN scores included" : "not used for this file"}
          />
        </div>

        {showTime && getJobTiming(j).parts && (
          <div className="px-4 sm:px-6 pt-3 fade-up">
            <TimeBreakdown job={j} />
          </div>
        )}

        {/* Filters */}
        <div className="px-4 sm:px-6 py-3 mt-4 border-y border-slate-800/80 flex items-center gap-3 flex-wrap bg-slate-950/30">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search transaction ID, account, category…"
              className="input w-full pl-9 pr-8 text-xs h-9"
              aria-label="Search transactions"
            />
            {searchInput && (
              <button
                onClick={() => setSearchInput("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <Segmented
            value={filter}
            ariaLabel="Filter by risk"
            onChange={(f) => {
              setFilter(f);
              setPage(1);
            }}
            options={[
              { value: "all", label: "All" },
              { value: "fraud", label: "Flagged" },
              { value: "critical", label: "Critical" },
              { value: "high", label: "High" },
            ]}
          />
          <span className="text-xs text-slate-400 ml-auto tabular-nums flex items-center gap-2">
            {loading && (
              <Loader2 className="w-3 h-3 animate-spin text-sky-400" />
            )}
            {total.toLocaleString()} result{total === 1 ? "" : "s"}
          </span>
        </div>

        {/* Table — click a row to see WHY it was scored that way */}
        <div className="flex-1 overflow-auto">
          {loading && transactions.length === 0 ? (
            <div className="p-4 sm:p-6 space-y-2">
              {Array.from({ length: 8 }, (_, i) => (
                <div key={i} className="skeleton h-9" />
              ))}
            </div>
          ) : transactions.length === 0 ? (
            <EmptyState
              icon={SearchX}
              title="No transactions match"
              action={
                (search || filter !== "all") && (
                  <button
                    className="btn-secondary text-xs"
                    onClick={() => {
                      setSearchInput("");
                      setSearch("");
                      setFilter("all");
                      setPage(1);
                    }}
                  >
                    Clear filters
                  </button>
                )
              }
            >
              {search || filter !== "all"
                ? "Try a different search term or risk filter."
                : "This analysis has no saved transactions."}
            </EmptyState>
          ) : (
            <table
              className={`dg-table transition-opacity ${loading ? "opacity-50" : ""}`}
            >
              <thead className="sticky top-0 z-10">
                <tr>
                  {[
                    "Transaction ID",
                    "Account",
                    "To Account",
                    "Amount",
                    "Format",
                    "IF Score",
                    "AE Score",
                    "Risk Score",
                    "Level",
                    "Category",
                    "Action",
                  ].map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr
                    key={tx.transactionId}
                    id={`tx-row-${tx.transactionId}`}
                    onClick={() => setSelectedTx(tx)}
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && setSelectedTx(tx)}
                    aria-selected={
                      selectedTx?.transactionId === tx.transactionId
                    }
                    className={`cursor-pointer outline-none focus-visible:bg-slate-800/60
                      ${selectedTx?.transactionId === tx.transactionId ? "bg-sky-500/10 shadow-[inset_2px_0_0_#38bdf8]" : "hover:bg-slate-800/40"}
                      ${tx.riskLevel === "Critical" && selectedTx?.transactionId !== tx.transactionId ? "shadow-[inset_2px_0_0_#ef4444]" : ""}`}
                  >
                    <td className="px-4 py-2.5 font-mono text-slate-200">
                      <span className="flex items-center gap-2 whitespace-nowrap">
                        {tx.transactionId}
                        {tx.reviewStatus && (
                          <CaseStatusChip
                            status={tx.reviewStatus}
                            verdict={tx.reviewVerdict}
                            className="font-sans"
                          />
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-400">
                      {tx.account || "—"}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-400">
                      {tx.toAccount || "—"}
                    </td>
                    <td className="px-4 py-2.5 text-white font-medium">
                      ${(tx.amountPaid || 0).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {tx.paymentFormat || "—"}
                    </td>
                    <td className="px-4 py-2.5 text-sky-300">
                      {tx.isolationForestScore?.toFixed(1)}
                    </td>
                    <td className="px-4 py-2.5 text-purple-300">
                      {tx.autoencoderScore?.toFixed(1)}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-1.5">
                        <div className="h-1.5 w-16 bg-slate-800 rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.min(100, Math.max(0, tx.riskScore || 0))}%`,
                              backgroundColor:
                                RISK_COLORS[tx.riskLevel] || "#64748b",
                            }}
                          />
                        </div>
                        <span className="font-bold text-white">
                          {tx.riskScore?.toFixed(1)}
                        </span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className="inline-flex items-center gap-1.5 text-[11px] font-semibold"
                        style={{ color: LEVEL_COLORS[tx.riskLevel] }}
                      >
                        <i
                          className="w-1.5 h-1.5 rounded-full"
                          style={{ background: LEVEL_COLORS[tx.riskLevel] }}
                        />
                        {tx.riskLevel}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-slate-300 max-w-36 truncate">
                      {tx.fraudCategory}
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/graph/${tx.transactionId}?jobId=${jobId}`);
                        }}
                        className="icon-btn hover:text-sky-300"
                        title="Trace this transaction in the account network"
                        aria-label={`Trace ${tx.transactionId} in the network graph`}
                      >
                        <GitBranch className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Pagination */}
        <div className="px-4 sm:px-6 py-3 border-t border-slate-800/80 flex items-center justify-between gap-3 bg-slate-950/30">
          <span className="text-xs text-slate-400 tabular-nums">
            {total > 0
              ? `Showing ${((page - 1) * LIMIT + 1).toLocaleString()}–${Math.min(page * LIMIT, total).toLocaleString()} of ${total.toLocaleString()}`
              : "No results"}
            <span className="hidden md:inline text-slate-600">
              {" "}
              · click a row to see why it was flagged
            </span>
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage(1)}
              disabled={page === 1}
              className="icon-btn"
              aria-label="First page"
            >
              <ChevronsLeft className="w-4 h-4" />
            </button>
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page === 1}
              className="icon-btn"
              aria-label="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-xs text-slate-300 px-2 tabular-nums">
              Page <b className="text-white">{page}</b> of{" "}
              {pages.toLocaleString()}
            </span>
            <button
              onClick={() => setPage((p) => p + 1)}
              disabled={page >= pages}
              className="icon-btn"
              aria-label="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              onClick={() => setPage(pages)}
              disabled={page >= pages}
              className="icon-btn"
              aria-label="Last page"
            >
              <ChevronsRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* ── Explainability panel ── */}
      {selectedTx && (
        <TxExplainPanel
          tx={selectedTx}
          threshold={threshold}
          onClose={() => setSelectedTx(null)}
          onTrace={() =>
            navigate(`/graph/${selectedTx.transactionId}?jobId=${jobId}`)
          }
          jobId={jobId}
          demo={demoData}
          onCaseChange={(c) => {
            const patch = { reviewStatus: c.status, reviewVerdict: c.verdict };
            setTransactions((list) =>
              list.map((t) =>
                t.transactionId === c.transactionId ? { ...t, ...patch } : t,
              ),
            );
            setSelectedTx((t) =>
              t && t.transactionId === c.transactionId ? { ...t, ...patch } : t,
            );
          }}
        />
      )}
    </div>
  );
}

// Demo data
const MOCK_JOB = {
  jobId: "demo-1",
  originalName: "HI_Small_Trans.csv",
  totalTransactions: 52000,
  flaggedCount: 1842,
  criticalCount: 289,
  averageRiskScore: 18.4,
};
const MOCK_TRANSACTIONS = Array.from({ length: 20 }, (_, i) => ({
  transactionId: `TX-${String(i + 1).padStart(5, "0")}`,
  account: `ACC${Math.floor(Math.random() * 9000) + 1000}`,
  toAccount: `ACC${Math.floor(Math.random() * 9000) + 1000}`,
  amountPaid: Math.round(Math.random() * 500000),
  amountReceived: Math.round(Math.random() * 500000),
  paymentFormat: ["Wire", "ACH", "Bitcoin", "Cheque"][
    Math.floor(Math.random() * 4)
  ],
  paymentCurrency: "USD",
  receivingCurrency: ["USD", "EUR", "BTC"][Math.floor(Math.random() * 3)],
  riskScore: Math.round(Math.random() * 100 * 10) / 10,
  riskLevel: ["Critical", "High", "Medium", "Low"][
    Math.floor(Math.random() * 4)
  ],
  isFraud: Math.random() > 0.5,
  isolationForestScore: Math.round(Math.random() * 100 * 10) / 10,
  autoencoderScore: Math.round(Math.random() * 100 * 10) / 10,
  fraudCategory: [
    "High-Risk AML Typology",
    "Circular Transaction",
    "Suspicious Layering",
    "Clean",
  ][Math.floor(Math.random() * 4)],
  shapValues: {
    S_out_cnt_24h: 0.38,
    Log_Amount_Paid: 0.22,
    S_passthru: 0.16,
    Payment_Format_enc: 0.12,
    Hour: 0.07,
    DayOfWeek: 0.05,
  },
  shapSigned: {
    S_out_cnt_24h: 1.4,
    Log_Amount_Paid: 0.8,
    S_passthru: 0.5,
    Payment_Format_enc: 0.3,
    Hour: -0.3,
    DayOfWeek: -0.1,
  },
}));
