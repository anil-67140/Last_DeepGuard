import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { can } from "../utils/permissions";
import { dashboardAPI, uploadAPI, caseAPI } from "../utils/api";
import {
  AreaChart,
  Area,
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import {
  AlertTriangle,
  Loader2,
  TrendingUp,
  Activity,
  FileUp,
  ChevronRight,
  Clock,
  Flame,
  Gauge,
  Layers,
  Briefcase,
  RefreshCw,
} from "lucide-react";
import {
  IconTransfers,
  IconFlag,
  IconAlert,
  IconCases,
  IconMeter,
  IconIntake,
  IconTrail,
} from "../components/icons";
import {
  Notice,
  timeAgo,
  SkeletonLine,
  SkeletonStats,
  SkeletonChart,
  SkeletonList,
} from "../components/ui";
import {
  buildFindings,
  KeyFindings,
  DetectionFunnel,
  PaymentRisk,
  HourStrip,
  AccountsToInvestigate,
} from "../components/FraudInsights";
import ChartTooltip from "../components/viz/ChartTooltip";
import { LEVEL_COLORS } from "../components/viz/riskBands";
import { formatDuration, getJobTiming } from "../utils/duration";
import { breakdownText } from "../components/JobTime";

const AXIS = { fill: "var(--chart-axis)", fontSize: 11 };
const nf = (n) => Number(n || 0).toLocaleString();
const money = (n) => {
  const v = Number(n || 0);
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${v.toFixed(0)}`;
};
const short = (s, n = 14) =>
  s && s.length > n ? s.slice(0, n - 1) + "…" : s || "";

/* ───────────────────────── building blocks ───────────────────────── */

function Sparkline({ data, color }) {
  if (!data || data.length < 2) return <div className="h-10" />;
  const id = `sp-${color.replace("#", "")}`;
  return (
    <ResponsiveContainer width="100%" height={40}>
      <AreaChart data={data} margin={{ top: 4, right: 0, left: 0, bottom: 0 }}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.18} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area
          type="monotone"
          dataKey="v"
          stroke={color}
          strokeWidth={1.5}
          fill={`url(#${id})`}
          isAnimationActive={false}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

function KpiCard({ icon: Icon, label, value, sub, color, spark }) {
  return (
    <div className="card !p-4 flex flex-col">
      <div className="flex items-center gap-2 text-slate-400">
        <Icon className="w-4 h-4" style={{ color }} />
        <p className="text-xs font-medium">{label}</p>
      </div>
      <p className="text-[26px] leading-tight font-semibold text-white mt-2 tabular-nums">
        {value}
      </p>
      {sub && <p className="text-xs text-slate-500 mt-0.5">{sub}</p>}
      <div className="mt-auto pt-2 -mx-1">
        <Sparkline data={spark} color={color} />
      </div>
    </div>
  );
}

function CardHeader({ title, sub, right }) {
  return (
    <div className="flex items-start justify-between mb-4 gap-3">
      <div>
        <h3 className="section-title">{title}</h3>
        {sub && <p className="section-sub">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

function Empty({ children, h = "h-48" }) {
  return (
    <div
      className={`${h} flex items-center justify-center text-slate-500 text-sm text-center px-6`}
    >
      {children}
    </div>
  );
}

function Skeleton() {
  return (
    <div className="page" role="status" aria-label="Loading dashboard">
      <div>
        <SkeletonLine w="w-40" h="h-2.5" />
        <SkeletonLine w="w-72 max-w-full" h="h-8" className="mt-3" />
        <SkeletonLine w="w-96 max-w-full" className="mt-3" />
      </div>
      <SkeletonStats n={5} className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4" />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <SkeletonList rows={4} />
        <SkeletonChart h={170} />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <SkeletonChart className="lg:col-span-2" />
        <SkeletonChart />
      </div>
    </div>
  );
}

function RiskChip({ level }) {
  const c = LEVEL_COLORS[level] || "#64748b";
  return (
    <span
      className="chip"
      style={{ color: c, borderColor: `${c}55`, background: `${c}1a` }}
    >
      <i className="w-1.5 h-1.5 rounded-full" style={{ background: c }} />
      {level}
    </span>
  );
}

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
};

/** First-run guide: what to do and what happens next. */
function GettingStarted({ canUpload, onStart }) {
  const steps = [
    [
      "Upload transactions",
      "CSV or Excel in the IBM AML format — up to 100 MB.",
    ],
    [
      "Every payment is scored",
      "Autoencoder → XGBoost risk score, an anomaly signal and the reasons (SHAP).",
    ],
    [
      "Investigate and report",
      "Trace suspicious money through the account graph and export a sealed PDF.",
    ],
  ];
  return (
    <div className="card">
      <div className="flex items-start justify-between gap-6 flex-wrap">
        <div>
          <h2 className="section-title">Run your first analysis</h2>
          <p className="section-sub">
            Nothing has been analysed yet. Here is how it works.
          </p>
        </div>
        {canUpload && (
          <button onClick={onStart} className="btn-primary">
            <IconIntake className="w-4 h-4" /> Upload a dataset
          </button>
        )}
      </div>
      <ol className="grid sm:grid-cols-3 gap-6 mt-5 pt-5 border-t border-slate-700">
        {steps.map(([title, text], i) => (
          <li key={title} className="flex gap-3">
            <span className="font-serif text-2xl leading-none text-slate-500 tabular-nums">
              {i + 1}
            </span>
            <span>
              <span className="block text-sm font-semibold text-white">
                {title}
              </span>
              <span className="block text-xs text-slate-400 mt-1 leading-relaxed">
                {text}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {!canUpload && (
        <p className="text-xs text-slate-500 mt-4">
          Your account is view-only — ask an auditor or admin to upload a
          dataset.
        </p>
      )}
    </div>
  );
}

/* ───────────────────────── page ───────────────────────── */

export default function DashboardPage() {
  const { user, role } = useSelector((s) => s.auth);
  const canUpload = can(role, "analysis:upload"); // FR-17: analysts are view-only
  const navigate = useNavigate();
  const [overview, setOverview] = useState(null);
  const [jobs, setJobs] = useState([]);
  const [threshold, setThreshold] = useState(null); // alert threshold 0-1 (from the AI engine)
  const [loading, setLoading] = useState(true);
  const [demo, setDemo] = useState(false);
  const [queue, setQueue] = useState(null); // review queue counts from /cases/summary
  useEffect(() => {
    caseAPI
      .summary()
      .then((r) => setQueue(r.data))
      .catch(() => setQueue(null));
  }, []);

  useEffect(() => {
    loadData();
  }, []);

  // Earlier analyses get their dashboard summary built once, in the background. While that is happening the charts
  // are partial, so say so and re-check every few seconds (max 10 times) instead of leaving stale numbers.
  const [pending, setPending] = useState(0);
  const retries = useRef(0);
  useEffect(() => {
    if (!pending || retries.current >= 10) return;
    const t = setTimeout(() => {
      retries.current += 1;
      dashboardAPI
        .getOverview()
        .then((r) => {
          setOverview(r.data);
          if (Array.isArray(r.data?.recentJobs)) setJobs(r.data.recentJobs);
          setPending(r.data?.summaryPending || 0);
        })
        .catch(() => {});
    }, 6000);
    return () => clearTimeout(t);
  }, [pending, overview]);

  const loadData = async () => {
    setLoading(true);
    // optional: only used to colour the alerting buckets of the histogram — fetched in parallel, not after
    dashboardAPI
      .getPerformance()
      .then((r) => {
        if (r.data?.ensembleThreshold != null)
          setThreshold(r.data.ensembleThreshold);
      })
      .catch(() => {});
    try {
      const ovRes = await dashboardAPI.getOverview();
      setOverview(ovRes.data);
      setPending(ovRes.data?.summaryPending || 0);
      // recentJobs now covers every analysis done so far (not only this account's uploads).
      // Older backends don't send it, so fall back to the user's own job list.
      let list = ovRes.data?.recentJobs;
      if (!Array.isArray(list)) list = (await uploadAPI.getJobs()).data || [];
      setJobs(list);
      setDemo(false);
    } catch (e) {
      setOverview(MOCK_OVERVIEW);
      setJobs(MOCK_JOBS);
      setThreshold(0.481);
      setDemo(
        e.response?.status === 429
          ? "limit"
          : e.response
            ? { error: e.message }
            : "offline",
      );
    } finally {
      setLoading(false);
    }
  };

  const totals = overview?.totals || {};
  const alerts = overview?.recentAlerts || [];

  const completed = useMemo(
    () =>
      jobs
        .filter((j) => j.status === "completed")
        .slice(0, 8)
        .reverse(),
    [jobs],
  );
  const spark = (key) => completed.map((j) => ({ v: j[key] || 0 }));

  // donut: where the risk is (Low is ~99% of any real file, so it would hide everything else)
  const byLevel = useMemo(() => {
    const m = Object.fromEntries(
      (overview?.riskBreakdown || []).map((r) => [r._id, r.count]),
    );
    return {
      Critical: m.Critical || 0,
      High: m.High || 0,
      Medium: m.Medium || 0,
      Low: m.Low || 0,
    };
  }, [overview]);
  const donutData = ["Critical", "High", "Medium"]
    .map((k) => ({ name: k, value: byLevel[k], color: LEVEL_COLORS[k] }))
    .filter((d) => d.value > 0);
  const attention = byLevel.Critical + byLevel.High + byLevel.Medium;
  const allTx = attention + byLevel.Low;

  const trendData = completed.map((j) => ({
    name: short(j.originalName?.replace(/\.[^.]+$/, ""), 12),
    file: j.originalName,
    flagged: j.flaggedCount || 0,
    critical: j.criticalCount || 0,
  }));

  const categories = (overview?.categoryBreakdown || []).map((c) => ({
    name: c._id || "Unknown",
    count: c.count,
  }));
  const maxCat = Math.max(1, ...categories.map((c) => c.count));

  const hist = useMemo(() => {
    const rows = overview?.scoreDistribution || [];
    if (!rows.length) return [];
    const by = Object.fromEntries(rows.map((b) => [b._id, b.count]));
    return [0, 10, 20, 30, 40, 50, 60, 70, 80, 90].map((s) => ({
      bucket: s,
      label: `${s}–${s + 10}`,
      count: by[s] || 0,
    }));
  }, [overview]);
  // bucket colour: below the alert threshold = blue, the bucket that CONTAINS it = amber, fully above = red
  const histColor = (s) => {
    if (threshold == null) return "#38bdf8";
    const t = threshold * 100;
    return s >= t ? "#ef4444" : s + 10 > t ? "#f59e0b" : "#38bdf8";
  };

  const insights = overview?.insights || null;
  const findings = buildFindings({ totals, byLevel, insights });

  if (loading) return <Skeleton />;

  const jobCount = totals.jobCount ?? jobs.length; // all-time number of analyses
  const flaggedPct =
    ((totals.totalFlagged || 0) / (totals.totalTransactions || 1)) * 100;
  const avgRisk = completed.length
    ? completed.reduce((a, j) => a + (j.averageRiskScore || 0), 0) /
      completed.length
    : 0;

  return (
    <div className="page">
      {/* Header */}
      <div className="flex items-end justify-between flex-wrap gap-4 fade-up">
        <div>
          <p className="eyebrow mb-1.5">
            {new Date().toLocaleDateString("en-US", {
              weekday: "long",
              month: "long",
              day: "numeric",
              year: "numeric",
            })}
          </p>
          <h1 className="page-title text-[28px]">
            {greeting()},{" "}
            <span className="text-sky-300 capitalize">
              {user?.email?.split("@")[0] || "Auditor"}
            </span>
          </h1>
          <p className="page-sub">
            Here’s what the models found across every analysis run so far.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadData}
            className="btn-secondary"
            title="Refresh numbers"
          >
            <RefreshCw className="w-4 h-4" /> Refresh
          </button>
          {canUpload && (
            <button onClick={() => navigate("/upload")} className="btn-primary">
              <FileUp className="w-4 h-4" /> Analyze new file
            </button>
          )}
        </div>
      </div>

      {demo && (
        <Notice
          tone={demo === "offline" ? "warn" : "error"}
          action={
            <button
              onClick={loadData}
              className="btn-ghost !py-1 !px-2 text-xs"
            >
              Retry
            </button>
          }
        >
          {demo === "limit"
            ? "The API rate limit was hit"
            : demo === "offline"
              ? "Backend unreachable"
              : `The server returned an error (${demo.error})`}{" "}
          — these numbers are <b>sample demo data</b>, not your real results.
        </Notice>
      )}

      {!demo && pending > 0 && (
        <Notice tone="loading">
          Indexing {pending} earlier analysis{pending === 1 ? "" : "es"} in the
          background (one-time) — the charts will include{" "}
          {pending === 1 ? "it" : "them"} in a few seconds.
        </Notice>
      )}

      {!demo && queue && queue.untriaged + queue.escalated > 0 && (
        <div className="card px-4 py-3 flex items-center gap-3 flex-wrap fade-in">
          <span className="w-2 h-2 rounded-full bg-amber-400 flex-shrink-0" />
          <p className="text-[13px] text-slate-300 flex-1 min-w-0">
            <b className="text-white tabular-nums">{queue.untriaged.toLocaleString()}</b> flagged transaction
            {queue.untriaged === 1 ? " is" : "s are"} waiting for review
            {queue.escalated > 0 && (
              <>
                {" "}· <b className="text-amber-300 tabular-nums">{queue.escalated.toLocaleString()}</b> escalated
              </>
            )}
            {queue.mine > 0 && <> · {queue.mine.toLocaleString()} assigned to you</>}
          </p>
          <button className="btn-primary text-xs" onClick={() => navigate(queue.mine > 0 ? "/cases?queue=mine" : "/cases")}>
            Open cases
          </button>
        </div>
      )}

      {!demo && jobs.length === 0 && (
        <GettingStarted
          canUpload={canUpload}
          onStart={() => navigate("/upload")}
        />
      )}

      {/* KPI row */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <KpiCard
          icon={IconTransfers}
          label="Total transactions"
          color="#3b82f6"
          value={nf(totals.totalTransactions)}
          sub="analysed so far"
          spark={spark("totalTransactions")}
        />
        <KpiCard
          icon={IconFlag}
          label="Flagged as fraud"
          color="#f59e0b"
          value={nf(totals.totalFlagged)}
          delay={50}
          sub={`${flaggedPct.toFixed(2)}% of all transactions`}
          spark={spark("flaggedCount")}
        />
        <KpiCard
          icon={IconAlert}
          label="Critical risk"
          color="#ef4444"
          value={nf(totals.totalCritical)}
          delay={100}
          sub={
            totals.totalFlagged
              ? `${(((totals.totalCritical || 0) / totals.totalFlagged) * 100).toFixed(0)}% of flagged`
              : "none flagged yet"
          }
          spark={spark("criticalCount")}
        />
        <KpiCard
          icon={IconCases}
          label="Jobs processed"
          color="#64748b"
          value={nf(jobCount)}
          delay={150}
          sub="All time"
          spark={spark("totalTransactions")}
        />
        {insights?.flaggedAmount ? (
          <KpiCard
            icon={IconMeter}
            label="Money in flagged transfers"
            color="#64748b"
            value={money(insights.flaggedAmount)}
            delay={200}
            sub={`avg risk score ${avgRisk.toFixed(1)} / 100`}
            spark={spark("averageRiskScore")}
          />
        ) : (
          <KpiCard
            icon={IconMeter}
            label="Avg risk score"
            color="#64748b"
            value={avgRisk.toFixed(1)}
            delay={200}
            sub="mean of recent jobs · 0–100"
            spark={spark("averageRiskScore")}
          />
        )}
      </div>

      {/* What was found: plain words first, then where / when / who */}
      {allTx > 0 && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {findings.length > 0 && <KeyFindings findings={findings} />}
          <DetectionFunnel
            total={totals.totalTransactions || allTx}
            byLevel={byLevel}
            flagged={totals.totalFlagged || 0}
          />
        </div>
      )}
      {insights && (
        <>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <PaymentRisk
              byFormat={insights.byFormat}
              avgRate={
                (totals.totalFlagged || 0) /
                Math.max(totals.totalTransactions || 0, 1)
              }
            />
            <HourStrip byHour={insights.byHour} />
          </div>
          <AccountsToInvestigate accounts={insights.topAccounts} />
        </>
      )}

      {/* Trend + donut */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="card lg:col-span-2">
          <CardHeader
            title="Flagged Transactions — Recent Jobs"
            sub="Flagged transactions (bars) and how many were Critical (line) in the latest analyses"
          />
          {trendData.length ? (
            <ResponsiveContainer width="100%" height={240}>
              <ComposedChart
                data={trendData}
                margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
              >
                <defs>
                  <linearGradient id="gBar" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.95} />
                    <stop offset="100%" stopColor="#b45309" stopOpacity={0.5} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                <XAxis
                  dataKey="name"
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  interval={0}
                />
                <YAxis
                  tick={AXIS}
                  axisLine={false}
                  tickLine={false}
                  allowDecimals={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--chart-cursor)" }}
                  content={
                    <ChartTooltip
                      labelFormat={(_, p) => p?.[0]?.payload?.file}
                      valueFormat={(v) => nf(v)}
                    />
                  }
                />
                <Bar
                  dataKey="flagged"
                  name="Flagged"
                  fill="url(#gBar)"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={44}
                  isAnimationActive={false}
                />
                <Line
                  dataKey="critical"
                  name="Critical"
                  type="monotone"
                  stroke="#ef4444"
                  strokeWidth={2.5}
                  isAnimationActive={false}
                  dot={{
                    r: 4,
                    fill: "var(--surface)",
                    stroke: "#ef4444",
                    strokeWidth: 2,
                  }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          ) : (
            <Empty>Upload a dataset to see detections over time</Empty>
          )}
        </div>

        <div className="card">
          <CardHeader
            title="Risk Distribution"
            sub="Transactions needing attention, by level"
          />
          {allTx > 0 ? (
            <>
              <div className="relative">
                <ResponsiveContainer width="100%" height={180}>
                  <PieChart>
                    <Pie
                      data={
                        donutData.length
                          ? donutData
                          : [
                              {
                                name: "None",
                                value: 1,
                                color: "var(--chart-track)",
                              },
                            ]
                      }
                      dataKey="value"
                      innerRadius={58}
                      outerRadius={82}
                      paddingAngle={donutData.length > 1 ? 3 : 0}
                      stroke="none"
                      cornerRadius={4}
                      isAnimationActive={false}
                    >
                      {(donutData.length
                        ? donutData
                        : [{ color: "var(--chart-track)" }]
                      ).map((d, i) => (
                        <Cell key={i} fill={d.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={<ChartTooltip valueFormat={(v) => nf(v)} />}
                    />
                  </PieChart>
                </ResponsiveContainer>
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <span className="text-2xl font-bold text-white tabular-nums">
                    {nf(attention)}
                  </span>
                  <span className="text-[10px] text-slate-500 uppercase tracking-wider">
                    need attention
                  </span>
                </div>
              </div>
              <div className="space-y-1.5 mt-2">
                {["Critical", "High", "Medium", "Low"].map((k) => (
                  <div
                    key={k}
                    className="flex items-center justify-between text-xs"
                  >
                    <span className="flex items-center gap-2 text-slate-300">
                      <i
                        className="w-2 h-2 rounded-full"
                        style={{ background: LEVEL_COLORS[k] }}
                      />
                      {k}
                    </span>
                    <span className="tabular-nums text-slate-400">
                      <b className="text-white font-semibold">
                        {nf(byLevel[k])}
                      </b>
                      <span className="ml-2 text-slate-600">
                        {allTx ? ((byLevel[k] / allTx) * 100).toFixed(2) : 0}%
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <Empty>No data yet</Empty>
          )}
        </div>
      </div>

      {/* Typologies + histogram */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card">
          <CardHeader
            title="What kind of fraud?"
            sub="Flagged transactions by detected typology"
            right={<Layers className="w-4 h-4 text-slate-600" />}
          />
          {categories.length ? (
            <div className="space-y-3">
              {categories.map((c, i) => (
                <div key={c.name}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300">{c.name}</span>
                    <span className="text-white font-semibold tabular-nums">
                      {nf(c.count)}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full grow-right"
                      style={{
                        width: `${(c.count / maxCat) * 100}%`,
                        animationDelay: `${i * 60}ms`,
                        background: "var(--accent)",
                      }}
                    />
                  </div>
                </div>
              ))}
              <p className="text-[10px] text-slate-600 pt-1">
                Typology is a rule-of-thumb label derived from risk, payment
                type and amounts — not a separate model.
              </p>
            </div>
          ) : (
            <Empty>No flagged transactions to categorise yet</Empty>
          )}
        </div>

        <div className="card">
          <CardHeader
            title="Risk-score distribution"
            sub={
              threshold != null
                ? `How scores are spread — alerts start at ${(threshold * 100).toFixed(0)}`
                : "How risk scores are spread across all your transactions"
            }
            right={<TrendingUp className="w-4 h-4 text-slate-600" />}
          />
          {hist.length ? (
            <>
              <ResponsiveContainer width="100%" height={200}>
                <ComposedChart
                  data={hist}
                  margin={{ top: 8, right: 8, left: -8, bottom: 0 }}
                >
                  <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    tick={{ ...AXIS, fontSize: 10 }}
                    axisLine={false}
                    tickLine={false}
                    interval={0}
                  />
                  <YAxis
                    tick={AXIS}
                    axisLine={false}
                    tickLine={false}
                    scale="sqrt"
                    domain={[0, "auto"]}
                    allowDecimals={false}
                    tickFormatter={(v) =>
                      v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v
                    }
                  />
                  <Tooltip
                    cursor={{ fill: "var(--chart-cursor)" }}
                    content={
                      <ChartTooltip
                        labelFormat={(l) => `Risk score ${l}`}
                        valueFormat={(v) => `${nf(v)} transactions`}
                      />
                    }
                  />
                  <Bar
                    dataKey="count"
                    name="Transactions"
                    radius={[5, 5, 0, 0]}
                    isAnimationActive={false}
                  >
                    {hist.map((h, i) => (
                      <Cell
                        key={i}
                        fill={histColor(h.bucket)}
                        fillOpacity={0.88}
                      />
                    ))}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
              {threshold != null && (
                <div className="flex items-center gap-4 mt-2 text-[10px] text-slate-500">
                  <span className="flex items-center gap-1.5">
                    <i className="w-2 h-2 rounded-sm bg-sky-400" />
                    below alert threshold
                  </span>
                  <span className="flex items-center gap-1.5">
                    <i className="w-2 h-2 rounded-sm bg-amber-500" />
                    contains the threshold
                  </span>
                  <span className="flex items-center gap-1.5">
                    <i className="w-2 h-2 rounded-sm bg-red-500" />
                    alerting
                  </span>
                </div>
              )}
              <p className="text-[10px] text-slate-600 mt-1">
                Square-root scale, so the few high-risk buckets stay visible
                next to the huge low-risk one.
              </p>
            </>
          ) : (
            <Empty>No score data yet</Empty>
          )}
        </div>
      </div>

      {/* Alerts + jobs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="card">
          <CardHeader
            title="Recent High-Risk Alerts"
            sub="Click to trace the account network"
            right={
              <span className="chip border-red-500/30 text-red-400 bg-red-500/10">
                {alerts.filter((a) => a.riskLevel === "Critical").length}{" "}
                critical
              </span>
            }
          />
          <div className="space-y-2">
            {alerts.length === 0 ? (
              <Empty h="h-32">No alerts yet — upload a dataset.</Empty>
            ) : (
              alerts.slice(0, 6).map((a, i) => {
                const c = LEVEL_COLORS[a.riskLevel] || "#64748b";
                return (
                  <div
                    key={`${a.jobId}-${a.transactionId}-${i}`}
                    onClick={() =>
                      navigate(
                        `/graph/${a.transactionId}${a.jobId ? `?jobId=${a.jobId}` : ""}`,
                      )
                    }
                    className="group flex items-center gap-3 p-3 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-700 cursor-pointer transition-all"
                  >
                    <div className="relative w-10 h-10 flex-shrink-0">
                      <svg viewBox="0 0 36 36" className="w-10 h-10 -rotate-90">
                        <circle
                          cx="18"
                          cy="18"
                          r="15"
                          fill="none"
                          stroke="var(--chart-grid)"
                          strokeWidth="4"
                        />
                        <circle
                          cx="18"
                          cy="18"
                          r="15"
                          fill="none"
                          stroke={c}
                          strokeWidth="4"
                          strokeLinecap="round"
                          strokeDasharray={`${(Math.min(a.riskScore || 0, 100) / 100) * 94.2} 94.2`}
                        />
                      </svg>
                      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold text-white">
                        {(a.riskScore || 0).toFixed(0)}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-mono text-slate-200 truncate">
                        {a.transactionId}
                      </p>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {a.fraudCategory}
                      </p>
                    </div>
                    <RiskChip level={a.riskLevel} />
                    <ChevronRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-slate-300 transition-colors" />
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="card">
          <CardHeader
            title="Recent Analysis Jobs"
            sub="Every analysis done so far — click a completed one to explore it"
            right={
              <button
                onClick={() => navigate(canUpload ? "/upload" : "/reports")}
                className="text-xs text-sky-400 hover:text-sky-300 font-medium"
              >
                View all →
              </button>
            }
          />
          <div className="space-y-2">
            {jobs.length === 0 ? (
              <Empty h="h-32">No jobs yet.</Empty>
            ) : (
              jobs.slice(0, 6).map((job) => {
                const done = job.status === "completed",
                  failed = job.status === "failed";
                const rate = job.totalTransactions
                  ? (job.flaggedCount / job.totalTransactions) * 100
                  : 0;
                const tone = done ? "#22c55e" : failed ? "#ef4444" : "#f59e0b";
                return (
                  <div
                    key={job.jobId}
                    onClick={() => done && navigate(`/analysis/${job.jobId}`)}
                    className={`flex items-center gap-3 p-3 rounded-lg bg-slate-950 border border-slate-700 transition-all ${done ? "hover:bg-slate-800 cursor-pointer" : ""}`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-medium text-slate-200 truncate">
                        {job.originalName}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                        <Clock className="w-3 h-3" />
                        {timeAgo(job.createdAt)}
                        {done && (
                          <span className="text-slate-600">
                            · {nf(job.totalTransactions)} tx
                          </span>
                        )}
                        {(done || failed) &&
                          getJobTiming(job).tookMs !== null && (
                            <span
                              className={
                                failed ? "text-red-300" : "text-emerald-300"
                              }
                              title={breakdownText(job) || undefined}
                            >
                              · {failed ? "failed after" : "took"}{" "}
                              {formatDuration(getJobTiming(job).tookMs)}
                            </span>
                          )}
                      </p>
                      {!done && !failed && (
                        <div className="h-1 rounded-full bg-slate-700 mt-2 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-amber-400 transition-all"
                            style={{ width: `${job.progress || 5}%` }}
                          />
                        </div>
                      )}
                    </div>
                    <div className="text-right flex-shrink-0">
                      <span
                        className="chip capitalize"
                        style={{
                          color: tone,
                          borderColor: `${tone}55`,
                          background: `${tone}1a`,
                        }}
                      >
                        {job.status}
                      </span>
                      {done && (
                        <p className="text-[11px] text-slate-400 mt-1 tabular-nums">
                          {nf(job.flaggedCount)} flagged{" "}
                          <span className="text-slate-600">
                            ({rate.toFixed(2)}%)
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────── demo data (shown only when the backend is unreachable) ───────────────────────── */
const MOCK_OVERVIEW = {
  totals: { totalTransactions: 125430, totalFlagged: 3842, totalCritical: 289 },
  recentAlerts: [
    {
      transactionId: "TX-00142",
      riskScore: 96.4,
      riskLevel: "Critical",
      fraudCategory: "High-Risk AML Typology",
    },
    {
      transactionId: "TX-00891",
      riskScore: 88.2,
      riskLevel: "Critical",
      fraudCategory: "Circular Transaction",
    },
    {
      transactionId: "TX-02341",
      riskScore: 82.1,
      riskLevel: "High",
      fraudCategory: "Suspicious Layering",
    },
    {
      transactionId: "TX-05621",
      riskScore: 76.3,
      riskLevel: "High",
      fraudCategory: "Unusual Transfer Volume",
    },
    {
      transactionId: "TX-09210",
      riskScore: 71.8,
      riskLevel: "High",
      fraudCategory: "Cryptocurrency Laundering",
    },
  ],
  riskBreakdown: [
    { _id: "Critical", count: 289 },
    { _id: "High", count: 1204 },
    { _id: "Medium", count: 2349 },
    { _id: "Low", count: 121588 },
  ],
  categoryBreakdown: [
    { _id: "High-Risk AML Typology", count: 1210 },
    { _id: "Suspicious Layering", count: 940 },
    { _id: "Circular Transaction", count: 780 },
    { _id: "Unusual Transfer Volume", count: 610 },
    { _id: "Cryptocurrency Laundering", count: 302 },
  ],
  scoreDistribution: [
    { _id: 0, count: 98200 },
    { _id: 10, count: 15400 },
    { _id: 20, count: 5200 },
    { _id: 30, count: 2600 },
    { _id: 40, count: 1500 },
    { _id: 50, count: 980 },
    { _id: 60, count: 640 },
    { _id: 70, count: 520 },
    { _id: 80, count: 260 },
    { _id: 90, count: 130 },
  ],
  insights: {
    jobs: 3,
    flaggedAmount: 48250000,
    byFormat: [
      { format: "Bitcoin", total: 3100, flagged: 410, rate: 0.1323 },
      { format: "ACH", total: 21000, flagged: 1460, rate: 0.0695 },
      { format: "Cash", total: 18000, flagged: 610, rate: 0.0339 },
      { format: "Wire", total: 20100, flagged: 520, rate: 0.0259 },
      { format: "Cheque", total: 30200, flagged: 512, rate: 0.017 },
      { format: "Credit Card", total: 27000, flagged: 300, rate: 0.0111 },
      { format: "Reinvestment", total: 6030, flagged: 30, rate: 0.005 },
    ],
    byHour: [
      { hour: 0, total: 5200, flagged: 180 },
      { hour: 1, total: 5200, flagged: 196 },
      { hour: 2, total: 5200, flagged: 200 },
      { hour: 3, total: 5200, flagged: 190 },
      { hour: 4, total: 5200, flagged: 160 },
      { hour: 5, total: 5200, flagged: 120 },
      { hour: 6, total: 5200, flagged: 90 },
      { hour: 7, total: 5200, flagged: 70 },
      { hour: 8, total: 5200, flagged: 62 },
      { hour: 9, total: 5200, flagged: 60 },
      { hour: 10, total: 5200, flagged: 60 },
      { hour: 11, total: 5200, flagged: 61 },
      { hour: 12, total: 5200, flagged: 60 },
      { hour: 13, total: 5200, flagged: 60 },
      { hour: 14, total: 5200, flagged: 61 },
      { hour: 15, total: 5200, flagged: 60 },
      { hour: 16, total: 5200, flagged: 60 },
      { hour: 17, total: 5200, flagged: 62 },
      { hour: 18, total: 5200, flagged: 64 },
      { hour: 19, total: 5200, flagged: 68 },
      { hour: 20, total: 5200, flagged: 76 },
      { hour: 21, total: 5200, flagged: 92 },
      { hour: 22, total: 5200, flagged: 120 },
      { hour: 23, total: 5200, flagged: 152 }
    ],
    topAccounts: [
      { account: "8001A2C40", flagged: 41, amount: 2310000, maxScore: 96.4 },
      { account: "80E1F4410", flagged: 33, amount: 1820000, maxScore: 91.2 },
      { account: "8009D4F20", flagged: 27, amount: 940000, maxScore: 88.2 },
      { account: "800A61B90", flagged: 19, amount: 512000, maxScore: 82.1 },
    ],
  },
};
const MOCK_JOBS = [
  {
    jobId: "demo-1",
    originalName: "HI_Small_Trans.csv",
    status: "completed",
    flaggedCount: 1842,
    criticalCount: 120,
    totalTransactions: 52000,
    averageRiskScore: 18.4,
    createdAt: new Date(Date.now() - 3600000).toISOString(),
  },
  {
    jobId: "demo-2",
    originalName: "LI_Small_Trans.csv",
    status: "completed",
    flaggedCount: 2000,
    criticalCount: 169,
    totalTransactions: 73430,
    averageRiskScore: 21.1,
    createdAt: new Date(Date.now() - 86400000).toISOString(),
  },
];
