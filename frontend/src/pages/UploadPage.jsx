import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate } from "react-router-dom";
import { useDropzone } from "react-dropzone";
import { io } from "socket.io-client";
import { uploadAPI, adminAPI, supabase } from "../utils/api";
import toast from "react-hot-toast";
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
  Clock,
  TrendingUp,
  Activity,
  ChevronDown,
  UploadCloud,
  Network,
  Info,
  ArrowRight,
  Inbox,
} from "lucide-react";
import { IconSheet, IconTrail } from "../components/icons";
import {
  PageHeader,
  Segmented,
  MiniStat,
  EmptyState,
  timeAgo,
  nf,
  LoadError,
  UploadedBy,
  DriftWarning,
  CurrencyNotice,
  SkeletonLine,
} from "../components/ui";
import { useCan } from "../utils/permissions";
import JobTime, { TimeBreakdown, useNow } from "../components/JobTime";
import { formatDuration, getJobTiming, isActive } from "../utils/duration";

const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || "http://localhost:4000";

const STATUS_STYLE = {
  queued: "text-slate-300 bg-slate-500/10 border-slate-500/25",
  parsing: "text-sky-300 bg-sky-500/10 border-sky-500/25",
  analyzing: "text-amber-300 bg-amber-500/10 border-amber-500/25",
  saving: "text-purple-300 bg-purple-500/10 border-purple-500/25",
  completed: "text-emerald-300 bg-emerald-500/10 border-emerald-500/25",
  failed: "text-red-300 bg-red-500/10 border-red-500/25",
};
const STATUS_TEXT = {
  queued: "Queued",
  parsing: "Reading file",
  analyzing: "AI scoring",
  saving: "Saving results",
  completed: "Completed",
  failed: "Failed",
};

function StatusBadge({ status }) {
  const running = ["parsing", "analyzing", "saving"].includes(status);
  return (
    <span className={`chip ${STATUS_STYLE[status] || STATUS_STYLE.queued}`}>
      {running ? (
        <Loader2 className="w-3 h-3 animate-spin" />
      ) : status === "completed" ? (
        <CheckCircle2 className="w-3 h-3" />
      ) : status === "failed" ? (
        <XCircle className="w-3 h-3" />
      ) : (
        <Clock className="w-3 h-3" />
      )}
      {STATUS_TEXT[status] || status}
    </span>
  );
}

function ProgressBar({ value, status }) {
  const color =
    status === "failed"
      ? "bg-red-500"
      : status === "completed"
        ? "bg-green-500"
        : "bg-sky-500";
  return (
    <div className="h-1.5 bg-slate-800 rounded-full overflow-hidden">
      <div
        className={`h-full ${color} transition-all duration-500 ease-out`}
        style={{ width: `${value}%` }}
      />
    </div>
  );
}

/** The same file was analysed before: open that result, or run it again on purpose. */
function DuplicateDialog({ earlier, onClose, onRunAgain }) {
  useEffect(() => {
    const k = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  const done = earlier.status === "completed";
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="This file was already uploaded"
        className="card w-full max-w-md p-5 scale-in"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-base font-semibold text-white flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0" />
          This file was already uploaded
        </h2>
        <p className="text-sm text-slate-300 mt-3 leading-relaxed">
          The same data was uploaded {timeAgo(earlier.createdAt)} as{" "}
          <span className="font-semibold text-slate-100 break-all">
            {earlier.originalName}
          </span>
          {earlier.uploadedBy?.email ? ` by ${earlier.uploadedBy.email}` : ""}
          {done ? "." : " and is still being analysed."}
        </p>
        <p className="text-xs text-slate-500 mt-2 leading-relaxed">
          Run it again only if you need a new result, for example after changing
          the model settings. Its alerts will then be listed twice in Cases.
        </p>
        <div className="flex items-center justify-end gap-2 mt-5 flex-wrap">
          <button type="button" className="btn-ghost text-xs" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={onRunAgain}
          >
            Run again anyway
          </button>
          {done && (
            <Link
              to={`/analysis/${earlier.jobId}`}
              className="btn-primary text-xs"
              autoFocus
            >
              Open earlier result
            </Link>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default function UploadPage() {
  const navigate = useNavigate();
  const [jobFilter, setJobFilter] = useState("all");
  const [jobsLoaded, setJobsLoaded] = useState(false);
  const [jobsError, setJobsError] = useState(null);
  const seesAll = useCan("jobs:viewAll"); // admins also get the auditors' files in this list
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [localJobs, setLocalJobs] = useState([]);
  const [socket, setSocket] = useState(null);
  const [useGnn, setUseGnn] = useState(false);
  const [gnnAvailable, setGnnAvailable] = useState(null); // null = still checking
  const [gnnReason, setGnnReason] = useState(null); // 'engine_offline' | 'not_installed' | null

  useEffect(() => {
    // Uses the upload-scoped endpoint so auditors (not just admins) get the real answer.
    uploadAPI
      .getGnnStatus()
      .then((r) => {
        setGnnAvailable(!!r.data.available);
        setGnnReason(r.data.reason || null);
      })
      .catch(() => {
        setGnnAvailable(false);
        setGnnReason("engine_offline");
      });
  }, []);

  // Live updates for EVERY running job — including ones started earlier or in another tab. Before, the page only
  // listened for the job uploaded during this visit, so after navigating away and back a running card froze and
  // you never saw it finish. Now: one set of listeners for all jobs, and every active job's room is (re)joined after
  // a page load and after any reconnect (a backend restart forgets the rooms).
  const socketRef = useRef(null);
  const jobsRef = useRef([]);
  const joinedRef = useRef(new Set());
  useEffect(() => {
    jobsRef.current = localJobs;
  }, [localJobs]);

  const joinJob = (s, jobId) => {
    if (!s || joinedRef.current.has(jobId)) return;
    joinedRef.current.add(jobId);
    s.emit("join_job", jobId);
  };

  useEffect(() => {
    // The backend only accepts authenticated sockets; the token is re-read on every (re)connect.
    const s = io(SOCKET_URL, {
      auth: async (cb) => {
        const { data } = await supabase.auth.getSession();
        cb({ token: data.session?.access_token });
      },
    });
    socketRef.current = s;
    setSocket(s);
    const patch = (jobId, fn) =>
      setLocalJobs((prev) => prev.map((j) => (j.jobId === jobId ? fn(j) : j)));

    // A crash/restart drops the connection and socket.io reconnects by itself; but if the SERVER ends the session
    // ('io server disconnect') the client never retries unless asked to.
    s.on("disconnect", (reason) => {
      if (reason === "io server disconnect") s.connect();
    });
    s.on("connect", () => {
      joinedRef.current.clear();
      jobsRef.current.filter(isActive).forEach((j) => joinJob(s, j.jobId));
    });
    s.on("progress", (data) => patch(data.jobId, (j) => ({ ...j, ...data })));
    s.on("completed", (data) => {
      patch(data.jobId, (j) => ({
        ...j,
        status: "completed",
        progress: 100,
        ...data.summary,
      }));
      const took = data.summary?.processingTimeMs;
      toast.success(
        `Analysis complete${took ? ` in ${formatDuration(took)}` : ""} — ${(data.summary?.flagged || 0).toLocaleString()} transactions flagged.`,
      );
    });
    s.on("error", (data) => {
      patch(data.jobId, (j) => ({
        ...j,
        status: "failed",
        errorMessage: data.error || j.errorMessage,
        processingTimeMs: data.processingTimeMs ?? j.processingTimeMs,
      }));
      toast.error(
        `Job failed${data.processingTimeMs ? ` after ${formatDuration(data.processingTimeMs)}` : ""}: ${data.error}`,
      );
    });

    loadJobs();
    return () => s.disconnect();
  }, []);

  const loadJobs = async () => {
    try {
      const res = await uploadAPI.getJobs();
      const list = res.data || [];
      setLocalJobs(list);
      setJobsError(null);
      list.filter(isActive).forEach((j) => joinJob(socketRef.current, j.jobId));
    } catch (err) {
      setLocalJobs([]);
      setJobsError(err);
    } finally {
      setJobsLoaded(true);
    }
  };

  const subscribeToJob = (jobId, s) => joinJob(s || socketRef.current, jobId);

  // one clock for the whole list, ticking only while something is running
  const now = useNow(localJobs.some(isActive));
  const [openTimes, setOpenTimes] = useState({}); // jobId -> "where did the time go" panel open?

  const [duplicate, setDuplicate] = useState(null); // { file, earlier }: waiting for the user's decision
  const closeDuplicate = useCallback(() => setDuplicate(null), []);

  const sendFile = useCallback(
    async (file, allowDuplicate = false) => {
      if (!file) return;

      const maxSize = 100 * 1024 * 1024;
      if (file.size > maxSize) return toast.error("File too large. Max 100MB.");

      const ext = file.name.split(".").pop().toLowerCase();
      if (!["csv", "xlsx", "xls"].includes(ext))
        return toast.error("Only CSV, XLSX, XLS files allowed");

      setUploading(true);
      setUploadProgress(0);

      const formData = new FormData();
      formData.append("file", file);
      formData.append("useGnn", String(useGnn && gnnAvailable));
      if (allowDuplicate) formData.append("allowDuplicate", "true");

      try {
        const res = await uploadAPI.uploadFile(formData, setUploadProgress);
        const { jobId, position, queue } = res.data;

        const newJob = {
          jobId,
          originalName: file.name,
          fileSize: file.size,
          status: "queued",
          progress: 5,
          createdAt: new Date().toISOString(),
        };
        setLocalJobs((prev) => [newJob, ...prev]);
        subscribeToJob(jobId, socket);
        toast.success(
          position > 1
            ? `File uploaded! ${position - 1} job${position - 1 === 1 ? "" : "s"} ahead in the ${queue === "redis" ? "Redis" : ""} queue…`
            : "File uploaded! Processing started…",
        );
      } catch (err) {
        const answer = err.response?.data;
        if (answer?.code === "DUPLICATE_FILE")
          setDuplicate({ file, earlier: answer.earlier });
        else toast.error(err.message || "Upload failed");
      } finally {
        setUploading(false);
        setUploadProgress(0);
      }
    },
    [socket, useGnn, gnnAvailable],
  );
  const onDrop = useCallback((files) => sendFile(files[0]), [sendFile]);

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: {
      "text/csv": [".csv"],
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
      "application/vnd.ms-excel": [".xls"],
    },
    multiple: false,
    disabled: uploading,
    // Files the picker refuses (wrong type, several at once) never reach onDrop — say why instead of doing nothing.
    onDropRejected: (rejections) => {
      const code = rejections[0]?.errors?.[0]?.code;
      toast.error(
        code === "too-many-files"
          ? "Please upload one file at a time."
          : code === "file-invalid-type"
            ? "That file type isn't supported — use CSV, XLSX or XLS."
            : rejections[0]?.errors?.[0]?.message ||
              "That file can't be uploaded.",
      );
    },
  });

  const counts = {
    all: localJobs.length,
    running: localJobs.filter(isActive).length,
    completed: localJobs.filter((j) => j.status === "completed").length,
    failed: localJobs.filter((j) => j.status === "failed").length,
  };
  const shownJobs = localJobs.filter((j) =>
    jobFilter === "all"
      ? true
      : jobFilter === "running"
        ? isActive(j)
        : j.status === jobFilter,
  );

  return (
    <div className="page max-w-6xl">
      {duplicate && (
        <DuplicateDialog
          earlier={duplicate.earlier}
          onClose={closeDuplicate}
          onRunAgain={() => {
            closeDuplicate();
            sendFile(duplicate.file, true);
          }}
        />
      )}
      <PageHeader
        icon={UploadCloud}
        title="Analyze a dataset"
        sub="Upload a transaction file — every row is scored by the AI models, explained with SHAP, and ready to investigate in minutes."
      />

      {/* How it works */}
      <ol className="grid grid-cols-1 sm:grid-cols-3 gap-3 fade-up">
        {[
          ["Upload", "CSV / Excel in IBM AML format"],
          ["AI analysis", "Runs in the background — you can leave this page"],
          ["Review results", "Open the job to investigate & export"],
        ].map(([t, d], i) => (
          <li
            key={t}
            className="flex items-center gap-3 rounded-lg border border-slate-700 bg-slate-900 px-4 py-3"
          >
            <span className="w-7 h-7 flex-shrink-0 rounded-full border border-slate-600 text-slate-300 text-xs font-semibold flex items-center justify-center">
              {i + 1}
            </span>
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-slate-100">
                {t}
              </span>
              <span className="block text-[11px] text-slate-500 truncate">
                {d}
              </span>
            </span>
          </li>
        ))}
      </ol>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
        <div className="lg:col-span-3 space-y-4">
          {/* Drop Zone */}
          <div
            {...getRootProps()}
            className={`group relative overflow-hidden rounded-xl border-2 border-dashed p-10 sm:p-12 text-center transition-all cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50
              ${isDragActive ? "border-sky-500 bg-sky-500/5" : "border-slate-600 hover:border-slate-500 bg-slate-900"}
              ${uploading ? "pointer-events-none" : ""}`}
          >
            <input {...getInputProps()} />

            {uploading ? (
              <div className="relative space-y-4">
                <Loader2 className="w-12 h-12 text-sky-400 animate-spin mx-auto" />
                <p className="text-white font-semibold">Uploading file…</p>
                <div className="max-w-xs mx-auto">
                  <ProgressBar value={uploadProgress} status="analyzing" />
                  <p className="text-xs text-slate-400 mt-1.5 tabular-nums">
                    {uploadProgress}%
                  </p>
                </div>
              </div>
            ) : isDragActive ? (
              <div className="relative space-y-3">
                <Upload className="w-12 h-12 text-sky-400 mx-auto animate-bounce" />
                <p className="text-sky-300 font-semibold">
                  Drop to start the analysis
                </p>
              </div>
            ) : (
              <div className="relative space-y-4">
                <IconSheet
                  className="w-10 h-10 mx-auto text-slate-500"
                  strokeWidth={1.3}
                />
                <div>
                  <p className="text-white font-semibold text-base">
                    Drag & drop your transaction file
                  </p>
                  <p className="text-slate-400 text-sm mt-1">
                    or{" "}
                    <span className="text-sky-400 font-medium underline underline-offset-4">
                      browse your computer
                    </span>
                  </p>
                </div>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {["CSV", "XLSX", "XLS"].map((t) => (
                    <span
                      key={t}
                      className="text-[11px] font-semibold border border-slate-600 text-slate-400 px-2 py-0.5 rounded"
                    >
                      {t}
                    </span>
                  ))}
                  <span className="text-xs text-slate-500">· up to 100 MB</span>
                </div>
              </div>
            )}
          </div>

          {/* GNN option */}
          <label
            htmlFor="useGnn"
            className={`flex items-start gap-3 p-4 rounded-xl border transition-colors
            ${gnnAvailable ? "border-slate-700 bg-slate-900 cursor-pointer hover:border-slate-600" : "border-slate-700 bg-slate-900"} ${uploading ? "pointer-events-none opacity-60" : ""}`}
          >
            <IconTrail className="w-5 h-5 flex-shrink-0 mt-0.5 text-slate-400" />
            <span className="flex-1 min-w-0">
              <span
                className={`block text-sm font-semibold ${gnnAvailable ? "text-slate-100" : "text-slate-400"}`}
              >
                Also score with the Graph Neural Network
                <span className="ml-2 chip border-slate-600 text-slate-400 align-middle">
                  Optional
                </span>
              </span>
              <span className="block text-xs text-slate-500 mt-1 leading-relaxed">
                {gnnAvailable === null
                  ? "Checking availability…"
                  : gnnAvailable
                    ? "Builds a transaction graph from this file and adds a GNN fraud probability per transaction, alongside the Autoencoder / XGBoost / Isolation Forest scores. Takes longer."
                    : gnnReason === "engine_offline"
                      ? "The AI Engine is offline or unreachable — start it (cd ai-engine, uvicorn main:app --port 8000) and refresh this page."
                      : "Not installed on the AI Engine — see Admin → AI Models → GNN, or SETUP_GUIDE.md, to enable it."}
              </span>
            </span>
            {/* switch */}
            <span className="relative flex-shrink-0 mt-1">
              <input
                type="checkbox"
                id="useGnn"
                checked={!!(useGnn && gnnAvailable)}
                disabled={!gnnAvailable || uploading}
                onChange={(e) => setUseGnn(e.target.checked)}
                className="peer sr-only"
              />
              <span className="block w-10 h-6 rounded-full bg-slate-600 peer-checked:bg-[var(--accent)] peer-disabled:opacity-40 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-purple-400/60" />
              <span className="absolute top-1 left-1 w-4 h-4 rounded-full bg-fixed-white shadow transition-transform peer-checked:translate-x-4" />
            </span>
          </label>
        </div>

        {/* IBM AML Format Hint */}
        <aside className="lg:col-span-2 card-glass h-fit">
          <div className="flex items-center gap-2 mb-3">
            <Info className="w-4 h-4 text-sky-400" />
            <p className="section-title">Expected file format</p>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed mb-3">
            IBM AML transaction format. Column names must match:
          </p>
          <div className="flex flex-wrap gap-1.5">
            {[
              "Timestamp",
              "From Bank",
              "Account",
              "To Bank",
              "Account.1",
              "Amount Received",
              "Receiving Currency",
              "Amount Paid",
              "Payment Currency",
              "Payment Format",
              "Is Laundering",
            ].map((c) => (
              <code
                key={c}
                className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-800 border border-slate-700 text-slate-300"
              >
                {c}
              </code>
            ))}
          </div>
          <div className="mt-4 pt-4 border-t border-slate-800 space-y-2 text-xs text-slate-500">
            <p>
              <span className="text-slate-300 font-medium">Is Laundering</span>{" "}
              is optional — when present, it is used to measure accuracy.
            </p>
            <p>
              Sample data: Kaggle{" "}
              <span className="text-sky-400 font-mono text-[11px] break-all">
                ealtman2019/ibm-transactions-for-anti-money-laundering-aml
              </span>
            </p>
          </div>
        </aside>
      </div>

      {/* Jobs List */}
      <div className="card-glass">
        <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
          <div>
            <h3 className="section-title">
              {seesAll ? "All analyses" : "Your analyses"}
            </h3>
            <p className="section-sub">
              Live progress — jobs keep running if you leave this page.
            </p>
          </div>
          {localJobs.length > 0 && (
            <Segmented
              value={jobFilter}
              onChange={setJobFilter}
              ariaLabel="Filter analyses"
              options={[
                { value: "all", label: "All", count: counts.all },
                { value: "running", label: "Running", count: counts.running },
                { value: "completed", label: "Done", count: counts.completed },
                { value: "failed", label: "Failed", count: counts.failed },
              ]}
            />
          )}
        </div>
        {!jobsLoaded ? (
          <div className="space-y-3">
            {[0, 1].map((i) => (
              <div key={i} className="p-4 rounded-xl border border-slate-700" aria-hidden="true">
                <div className="flex items-center justify-between">
                  <SkeletonLine w="w-48" h="h-3.5" />
                  <SkeletonLine w="w-24" h="h-7" />
                </div>
                <SkeletonLine w="w-64 max-w-full" h="h-2.5" className="mt-2.5" />
                <div className="grid grid-cols-4 gap-2 mt-4">
                  {[0, 1, 2, 3].map((k) => (
                    <SkeletonLine key={k} h="h-11" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : jobsError ? (
          <LoadError
            error={jobsError}
            onRetry={loadJobs}
            className="!border-0 !shadow-none"
          />
        ) : shownJobs.length === 0 ? (
          <EmptyState
            icon={Inbox}
            title={localJobs.length ? "Nothing here" : "No analyses yet"}
          >
            {localJobs.length
              ? "No analyses match this filter."
              : "Upload your first file above — it will appear here with live progress."}
          </EmptyState>
        ) : (
          <div className="space-y-3">
            {shownJobs.map((job) => (
              <div
                key={job.jobId}
                className={`rounded-xl p-4 border transition-colors ${job.status === "completed" ? "bg-slate-900 border-slate-700 hover:border-slate-600" : job.status === "failed" ? "bg-red-500/[0.03] border-red-500/20" : "bg-sky-500/[0.03] border-sky-500/20"}`}
              >
                <div className="flex items-start justify-between gap-3 mb-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-slate-100 truncate flex items-center gap-2">
                      <FileSpreadsheet className="w-4 h-4 text-slate-500 flex-shrink-0" />
                      {job.originalName}
                    </p>
                    <div className="flex items-center gap-x-3 gap-y-1 mt-1 flex-wrap">
                      <StatusBadge status={job.status} />
                      <JobTime job={job} now={now} />
                      <span className="text-xs text-slate-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {timeAgo(job.createdAt)}
                      </span>
                      <UploadedBy job={job} className="text-xs text-slate-500" />
                    </div>
                  </div>

                  {job.status === "completed" && (
                    <button
                      onClick={() => navigate(`/analysis/${job.jobId}`)}
                      className="btn-primary text-xs !py-1.5 flex-shrink-0"
                    >
                      View results <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {job.status !== "completed" && (
                  <ProgressBar value={job.progress || 0} status={job.status} />
                )}

                {job.status === "completed" && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <MiniStat
                      label="Transactions"
                      value={nf(job.totalTransactions)}
                    />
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
                    <MiniStat
                      label="Time taken"
                      value={formatDuration(getJobTiming(job).tookMs)}
                      tone="text-emerald-300"
                    />
                  </div>
                )}

                {job.status === "completed" && <DriftWarning job={job} className="mt-3" />}
                {job.status === "completed" && <CurrencyNotice job={job} className="mt-3" />}

                {job.status === "completed" && getJobTiming(job).parts && (
                  <div className="mt-3">
                    <button
                      type="button"
                      onClick={() =>
                        setOpenTimes((o) => ({
                          ...o,
                          [job.jobId]: !o[job.jobId],
                        }))
                      }
                      aria-expanded={!!openTimes[job.jobId]}
                      className="text-xs text-sky-400 hover:text-sky-300 flex items-center gap-1"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${openTimes[job.jobId] ? "rotate-180" : ""}`}
                      />
                      Where did the time go?
                    </button>
                    {openTimes[job.jobId] && (
                      <div className="mt-2 fade-up">
                        <TimeBreakdown job={job} />
                      </div>
                    )}
                  </div>
                )}

                {job.status === "failed" && (
                  <p className="text-xs text-red-300 mt-3 flex items-start gap-1.5 rounded-lg bg-red-500/10 border border-red-500/20 px-3 py-2">
                    <XCircle className="w-3.5 h-3.5 mt-px flex-shrink-0" />
                    {job.errorMessage || "Processing failed"}
                  </p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
