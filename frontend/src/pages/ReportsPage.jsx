// ReportsPage.jsx
import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { uploadAPI, reportAPI, saveBlob } from "../utils/api";
import { can } from "../utils/permissions";
import {
  Download,
  FileText,
  Loader2,
  Clock,
  Search,
  ShieldCheck,
  ArrowRight,
  FileSearch,
  X,
} from "lucide-react";
import toast from "react-hot-toast";
import { IconReport } from "../components/icons";
import {
  PageHeader,
  Notice,
  EmptyState,
  MiniStat,
  Segmented,
  IntegrityVerdict,
  timeAgo,
  nf,
  SkeletonLine,
} from "../components/ui";

export default function ReportsPage() {
  const navigate = useNavigate();
  const role = useSelector((s) => s.auth.role);
  const canGenerate = can(role, "report:generate"); // FR-17: analysts are view-only
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [offline, setOffline] = useState(false);
  const [generating, setGenerating] = useState({});
  const [verifying, setVerifying] = useState({});
  const [verified, setVerified] = useState({}); // jobId -> { evidenceHash, reportGeneratedAt }
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("newest");

  const load = () => {
    setLoading(true);
    uploadAPI
      .getJobs()
      .then((r) => {
        setJobs(r.data || []);
        setOffline(false);
      })
      .catch((err) => {
        // Sample cards only when the server is unreachable — and say so, instead of silently showing fake jobs.
        if (err.isNetworkError) {
          setJobs(MOCK_JOBS);
          setOffline(true);
        } else {
          setJobs([]);
          toast.error(err.message);
        }
      })
      .finally(() => setLoading(false));
  };
  useEffect(load, []);

  const downloadReport = async (jobId) => {
    setGenerating((g) => ({ ...g, [jobId]: true }));
    try {
      const res = await reportAPI.generateReport(jobId);
      saveBlob(
        new Blob([res.data], { type: "application/pdf" }),
        `DeepGuard_Report_${jobId}.pdf`,
      );
      toast.success("PDF report downloaded!");
      // the report now has an evidence hash — let "Verify" work without a reload
      setJobs((list) =>
        list.map((j) =>
          j.jobId === jobId ? { ...j, reportHash: j.reportHash || true } : j,
        ),
      );
    } catch (err) {
      toast.error("Could not generate report: " + err.message);
    } finally {
      setGenerating((g) => ({ ...g, [jobId]: false }));
    }
  };

  // FR-11: show the stored evidence hash so it can be compared with the one printed in the PDF.
  const verify = async (jobId) => {
    setVerifying((v) => ({ ...v, [jobId]: true }));
    try {
      const res = await reportAPI.verifyReport(jobId);
      setVerified((v) => ({ ...v, [jobId]: res.data }));
    } catch (err) {
      toast.error("Verification failed: " + err.message);
    } finally {
      setVerifying((v) => ({ ...v, [jobId]: false }));
    }
  };

  const completedJobs = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = jobs
      .filter((j) => j.status === "completed")
      .filter((j) => !q || (j.originalName || "").toLowerCase().includes(q));
    const by = {
      newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
      risk: (a, b) => (b.criticalCount || 0) - (a.criticalCount || 0),
      size: (a, b) => (b.totalTransactions || 0) - (a.totalTransactions || 0),
    };
    return [...list].sort(by[sort]);
  }, [jobs, query, sort]);
  const totalCompleted = jobs.filter((j) => j.status === "completed").length;

  return (
    <div className="page">
      <PageHeader
        icon={FileText}
        title="Forensic reports"
        sub="Download a tamper-evident PDF for any completed analysis. Each report carries a SHA-256 evidence hash you can verify later."
      />

      {offline && (
        <Notice
          tone="warn"
          action={
            <button className="btn-ghost !py-1 !px-2 text-xs" onClick={load}>
              Retry
            </button>
          }
        >
          Backend unreachable — the cards below are <b>sample data</b>.
        </Notice>
      )}

      {totalCompleted > 0 && (
        <div className="flex items-center gap-3 flex-wrap fade-up">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by file name…"
              className="input w-full pl-9 h-9 text-xs"
              aria-label="Search reports"
            />
          </div>
          <Segmented
            value={sort}
            onChange={setSort}
            ariaLabel="Sort reports"
            options={[
              { value: "newest", label: "Newest" },
              { value: "risk", label: "Most critical" },
              { value: "size", label: "Largest" },
            ]}
          />
          <span className="text-xs text-slate-500 ml-auto">
            {completedJobs.length} of {totalCompleted} analyses
          </span>
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i} className="card" aria-hidden="true">
              <div className="flex items-start gap-3">
                <div className="skeleton w-8 h-8 rounded" />
                <div className="flex-1 space-y-2">
                  <SkeletonLine w="w-3/4" h="h-3.5" />
                  <SkeletonLine w="w-1/2" h="h-2.5" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 mt-5">
                {[0, 1, 2].map((k) => (
                  <SkeletonLine key={k} h="h-12" />
                ))}
              </div>
              <div className="flex gap-2 mt-5">
                <SkeletonLine h="h-9" />
                <SkeletonLine w="w-24" h="h-9" />
              </div>
            </div>
          ))}
        </div>
      ) : totalCompleted === 0 ? (
        <div className="card-glass">
          <EmptyState
            icon={FileText}
            title="No completed analyses yet"
            action={
              canGenerate && (
                <button
                  onClick={() => navigate("/upload")}
                  className="btn-primary"
                >
                  Upload a dataset <ArrowRight className="w-4 h-4" />
                </button>
              )
            }
          >
            Reports become available as soon as an analysis finishes.
          </EmptyState>
        </div>
      ) : completedJobs.length === 0 ? (
        <div className="card-glass">
          <EmptyState icon={FileSearch} title="No matches">
            No analysis file name contains “{query}”.
          </EmptyState>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {completedJobs.map((job, i) => {
            const rate = job.totalTransactions
              ? ((job.flaggedCount || 0) / job.totalTransactions) * 100
              : 0;
            const v = verified[job.jobId];
            return (
              <div
                key={job.jobId}
                className="card card-hover flex flex-col"
                style={{ animationDelay: `${Math.min(i, 8) * 40}ms` }}
              >
                <div className="flex items-start gap-3 mb-4">
                  <IconReport
                    className="w-6 h-6 flex-shrink-0 text-slate-500 mt-0.5"
                    strokeWidth={1.4}
                  />
                  <div className="flex-1 min-w-0">
                    <p
                      className="font-semibold text-slate-100 text-sm truncate"
                      title={job.originalName}
                    >
                      {job.originalName}
                    </p>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                      <Clock className="w-3 h-3" />
                      {timeAgo(job.createdAt)}
                      <span className="text-slate-700">·</span>
                      {rate.toFixed(2)}% flagged
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 mb-4">
                  <MiniStat label="Total" value={nf(job.totalTransactions)} />
                  <MiniStat
                    label="Flagged"
                    value={nf(job.flaggedCount)}
                    tone="text-amber-300"
                  />
                  <MiniStat
                    label="Critical"
                    value={nf(job.criticalCount)}
                    tone="text-red-300"
                  />
                </div>

                {v && (
                  <div className="mb-4 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-3 relative">
                    <button
                      onClick={() =>
                        setVerified((x) => ({ ...x, [job.jobId]: undefined }))
                      }
                      className="absolute top-2 right-2 text-slate-500 hover:text-slate-200"
                      aria-label="Hide hash"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                    <p className="text-[11px] font-semibold text-emerald-300 flex items-center gap-1.5 mb-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> Evidence hash
                      (SHA-256)
                    </p>
                    <p className="text-[10px] font-mono text-slate-300 break-all pr-4">
                      {v.evidenceHash}
                    </p>
                    <IntegrityVerdict v={v} />
                    <p className="text-[10px] text-slate-500 mt-1">
                      Must match the hash in your PDF's footer.
                    </p>
                  </div>
                )}

                <div className="flex gap-2 mt-auto">
                  <button
                    onClick={() => navigate(`/analysis/${job.jobId}`)}
                    className="btn-secondary flex-1 text-xs !px-3"
                  >
                    Open
                  </button>
                  <button
                    onClick={() => verify(job.jobId)}
                    disabled={
                      !job.reportHash || verifying[job.jobId] || offline
                    }
                    title={
                      job.reportHash
                        ? "Show the evidence hash of the generated report"
                        : "Generate the PDF first"
                    }
                    className="btn-secondary text-xs !px-3"
                    aria-label="Verify report integrity"
                  >
                    {verifying[job.jobId] ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3.5 h-3.5" />
                    )}
                  </button>
                  {canGenerate && (
                    <button
                      onClick={() => downloadReport(job.jobId)}
                      disabled={generating[job.jobId] || offline}
                      className="btn-primary flex-1 text-xs !px-3"
                    >
                      {generating[job.jobId] ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Download className="w-3.5 h-3.5" />
                      )}
                      {generating[job.jobId] ? "Generating…" : "PDF report"}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

const MOCK_JOBS = [
  {
    jobId: "demo-1",
    originalName: "HI_Small_Trans.csv",
    status: "completed",
    totalTransactions: 52000,
    flaggedCount: 1842,
    criticalCount: 289,
    createdAt: new Date(Date.now() - 3600000).toISOString(),
  },
  {
    jobId: "demo-2",
    originalName: "LI_Small_Trans.csv",
    status: "completed",
    totalTransactions: 73430,
    flaggedCount: 2000,
    criticalCount: 412,
    createdAt: new Date(Date.now() - 86400000).toISOString(),
  },
];
