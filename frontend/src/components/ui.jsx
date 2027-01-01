// Small shared building blocks so every page looks and behaves the same way.
import { useEffect, useRef } from "react";
import { useSelector } from "react-redux";
import { formatDistanceToNow } from "date-fns";
import {
  AlertTriangle,
  Info,
  CheckCircle2,
  XCircle,
  Loader2,
  RefreshCw,
  UserRound,
  WifiOff,
} from "lucide-react";

/** Page title row: title, one-line description and actions on the right.
 *  (`icon` is accepted for compatibility but no longer drawn — a plain heading reads cleaner.) */
// eslint-disable-next-line no-unused-vars
export function PageHeader({ icon, title, sub, actions, eyebrow }) {
  return (
    <div className="flex items-end justify-between gap-4 flex-wrap pb-5 border-b border-slate-700">
      <div className="flex items-start gap-3.5 min-w-0">
        <div className="min-w-0">
          {eyebrow && <p className="eyebrow mb-1">{eyebrow}</p>}
          <h1 className="page-title">{title}</h1>
          {sub && <p className="page-sub max-w-2xl">{sub}</p>}
        </div>
      </div>
      {actions && (
        <div className="flex items-center gap-2 flex-wrap">{actions}</div>
      )}
    </div>
  );
}

const NOTICE_TONES = {
  info: { cls: "bg-sky-500/10 border-sky-500/25 text-sky-200", Icon: Info },
  warn: {
    cls: "bg-amber-500/10 border-amber-500/25 text-amber-200",
    Icon: AlertTriangle,
  },
  error: { cls: "bg-red-500/10 border-red-500/25 text-red-200", Icon: XCircle },
  success: {
    cls: "bg-emerald-500/10 border-emerald-500/25 text-emerald-200",
    Icon: CheckCircle2,
  },
  loading: {
    cls: "bg-sky-500/10 border-sky-500/25 text-sky-200",
    Icon: Loader2,
  },
};

/** Shown in place of a page's data when it could not be loaded. Never fill the gap with made-up numbers.
 *  Loads again by itself once the backend is back (Layout fires "dg:backend-up"). */
export function LoadError({ error, onRetry, className = "" }) {
  const offline = !!error?.isNetworkError;
  const retry = useRef(onRetry);
  retry.current = onRetry;
  useEffect(() => {
    const again = () => retry.current?.();
    window.addEventListener("dg:backend-up", again);
    return () => window.removeEventListener("dg:backend-up", again);
  }, []);
  return (
    <div className={`card ${className}`} role="alert">
      <EmptyState
        icon={offline ? WifiOff : AlertTriangle}
        title={offline ? "Can't reach the server" : "This couldn't be loaded"}
        action={
          onRetry && (
            <button className="btn-primary" onClick={onRetry}>
              <RefreshCw className="w-4 h-4" /> Retry
            </button>
          )
        }
      >
        {offline
          ? "The DeepGuard backend is not responding, so there is nothing to show yet. Your saved analyses are not affected."
          : error?.message}
      </EmptyState>
    </div>
  );
}

/** Who uploaded a file: "name@bank.com · auditor". Nothing for the user's own files. */
export function UploadedBy({ job, className = "" }) {
  const me = useSelector((s) => s.auth.user?.id);
  if (!job?.userId || job.userId === me) return null;
  const { email, role } = job.uploadedBy || {};
  return (
    <span className={`inline-flex items-center gap-1 min-w-0 ${className}`} title={`Uploaded by ${email || "a removed account"}`}>
      <UserRound className="w-3 h-3 flex-shrink-0" />
      <span className="truncate">{email || "removed account"}</span>
      {role && <span className="flex-shrink-0 capitalize">· {role}</span>}
    </span>
  );
}

/** Inline banner for status messages (background work, errors …). */
export function Notice({ tone = "info", children, action, className = "" }) {
  const { cls, Icon } = NOTICE_TONES[tone] || NOTICE_TONES.info;
  return (
    <div
      role={tone === "error" || tone === "warn" ? "alert" : "status"}
      className={`flex items-center gap-3 px-4 py-2.5 rounded-lg border text-[13px] ${cls} ${className}`}
    >
      <Icon
        className={`w-4 h-4 flex-shrink-0 ${tone === "loading" ? "animate-spin" : ""}`}
      />
      <div className="flex-1 min-w-0 leading-relaxed">{children}</div>
      {action}
    </div>
  );
}

/** Warning for a file that differs strongly from the training data (job.drift, set by the drift check). */
export function DriftWarning({ job, className = "" }) {
  if (job?.drift?.status !== "large") return null;
  const big = job.drift.checks.filter((c) => c.level === "large");
  return (
    <Notice tone="warn" className={className}>
      <strong className="font-semibold">Results may be less reliable for this file.</strong> It differs strongly from the
      data the AI model was trained on.
      <ul className="mt-1 list-disc pl-4">
        {big.map((c) => (
          <li key={c.key}>
            {c.label}: {c.top} is {c.share}% of this file ({c.training_share}% in the training data)
          </li>
        ))}
      </ul>
    </Notice>
  );
}

/**
 * What happened to the file's currencies (job.currency, set during the analysis): the ones the AI model was not
 * trained with are scored at their US Dollar value, and a currency without a rate is left out of the amount rules.
 */
export function CurrencyNotice({ job, className = "" }) {
  const c = job?.currency;
  if (!c) return null;
  const conv = Object.entries(c.convertedForModel || {});
  const unknown = Object.entries(c.unknown || {});
  if (!conv.length && !unknown.length) return null;
  const n = (x) => Number(x || 0).toLocaleString();
  return (
    <Notice tone={unknown.length ? "warn" : "info"} className={className}>
      {conv.length > 0 && (
        <p>
          <strong className="font-semibold">Converted for scoring:</strong>{" "}
          {conv.map(([k, rows]) => `${k} (${n(rows)} row${rows === 1 ? "" : "s"}, 1 ${k} = ${c.rates?.[k] ?? "?"} USD)`).join(", ")}. The AI model
          was trained with 15 currencies, so these amounts were scored as their US Dollar value. The results keep the
          original amounts.
        </p>
      )}
      {unknown.length > 0 && (
        <p className={conv.length ? "mt-1" : ""}>
          <strong className="font-semibold">Unknown currency:</strong>{" "}
          {unknown.map(([k, rows]) => `${k} (${n(rows)} row${rows === 1 ? "" : "s"})`).join(", ")}. No conversion rate is known, so these amounts
          are not in US Dollar totals or amount rules. An admin can add the currency under Admin panel → Currencies.
        </p>
      )}
    </Notice>
  );
}

/** Friendly empty state with an optional call to action. */
export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className = "",
}) {
  return (
    <div
      className={`flex flex-col items-center justify-center text-center px-6 py-12 ${className}`}
    >
      {Icon && (
        <Icon className="w-8 h-8 text-slate-500 mb-3" strokeWidth={1.4} />
      )}
      {title && <p className="text-sm font-semibold text-slate-200">{title}</p>}
      {children && (
        <p className="text-xs text-slate-500 mt-1 max-w-sm leading-relaxed">
          {children}
        </p>
      )}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

/** Pill toggle group. options: [{ value, label, count? }] */
export function Segmented({
  value,
  onChange,
  options,
  className = "",
  ariaLabel,
}) {
  return (
    <div
      className={`segmented ${className}`}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
          {o.count != null && (
            <span className="ml-1.5 text-[10px] text-slate-500 tabular-nums">
              {o.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

/** Small "label / value" stat used on job cards. */
export function MiniStat({ label, value, tone = "text-white" }) {
  return (
    <div className="rounded-lg bg-slate-800 px-3 py-2 min-w-0">
      <p className={`text-sm font-bold tabular-nums truncate ${tone}`}>
        {value}
      </p>
      <p className="text-[10px] uppercase tracking-wider text-slate-500 mt-0.5">
        {label}
      </p>
    </div>
  );
}

/** "3 minutes ago" that never throws on a missing or invalid date (a bad date used to crash the whole page). */
export function timeAgo(value) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return formatDistanceToNow(d, { addSuffix: true });
}

export const nf = (n) => Number(n || 0).toLocaleString();

/* ─────────────── Skeletons: the shape of the content that is loading ─────────────── */

/** One line of placeholder text. */
export function SkeletonLine({ w = "w-full", h = "h-3", className = "" }) {
  return <div className={`skeleton ${h} ${w} ${className}`} />;
}

/** A stat card as it will look: label, big number, small caption. */
export function SkeletonStat() {
  return (
    <div className="card" aria-hidden="true">
      <div className="flex items-center gap-2">
        <div className="skeleton w-4 h-4 rounded" />
        <SkeletonLine w="w-24" />
      </div>
      <SkeletonLine w="w-28" h="h-7" className="mt-3" />
      <SkeletonLine w="w-20" h="h-2.5" className="mt-2.5" />
    </div>
  );
}

/** A row of stat cards. */
export function SkeletonStats({ n = 4, className = "grid grid-cols-2 lg:grid-cols-4 gap-4" }) {
  return (
    <div className={className}>
      {Array.from({ length: n }, (_, i) => (
        <SkeletonStat key={i} />
      ))}
    </div>
  );
}

/** A chart card: title, caption, then the plot area with faint bars. */
export function SkeletonChart({ h = 220, className = "" }) {
  const bars = [46, 70, 38, 88, 60, 74, 30, 52, 66, 42];
  return (
    <div className={`card ${className}`} aria-hidden="true">
      <SkeletonLine w="w-40" h="h-3.5" />
      <SkeletonLine w="w-64 max-w-full" h="h-2.5" className="mt-2" />
      <div className="flex items-end gap-2 mt-5" style={{ height: h }}>
        {bars.map((v, i) => (
          <div key={i} className="skeleton flex-1 rounded-sm" style={{ height: `${v}%` }} />
        ))}
      </div>
    </div>
  );
}

/** A table card: header row + n rows of cells. */
export function SkeletonTable({ rows = 6, cols = 5, title = true, className = "" }) {
  const widths = ["w-24", "w-32", "w-16", "w-20", "w-28", "w-12", "w-20"];
  return (
    <div className={`card ${className}`} aria-hidden="true">
      {title && <SkeletonLine w="w-36" h="h-3.5" className="mb-4" />}
      <div className="flex gap-6 pb-3 border-b border-slate-700">
        {Array.from({ length: cols }, (_, c) => (
          <SkeletonLine key={c} w={widths[c % widths.length]} h="h-2.5" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex gap-6 py-3 border-b border-slate-800 last:border-0">
          {Array.from({ length: cols }, (_, c) => (
            <SkeletonLine key={c} w={widths[(c + r) % widths.length]} />
          ))}
        </div>
      ))}
    </div>
  );
}

/** A list card: n rows with a leading mark, two lines and a trailing chip. */
export function SkeletonList({ rows = 4, className = "" }) {
  return (
    <div className={`card ${className}`} aria-hidden="true">
      <SkeletonLine w="w-40" h="h-3.5" className="mb-4" />
      <div className="space-y-2">
        {Array.from({ length: rows }, (_, i) => (
          <div key={i} className="flex items-center gap-3 p-3 rounded-lg border border-slate-700">
            <div className="skeleton w-9 h-9 rounded-full flex-shrink-0" />
            <div className="flex-1 space-y-2">
              <SkeletonLine w="w-1/2" />
              <SkeletonLine w="w-1/3" h="h-2.5" />
            </div>
            <SkeletonLine w="w-14" h="h-5" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Shown while a page's code (or the session) is loading: the outline of a page, not a spinner. */
export function PageLoader({ full = false }) {
  // Same outline index.html shows before React starts, so nothing jumps in between (static markup, no user data).
  if (full)
    return (
      <div dangerouslySetInnerHTML={{ __html: window.__bootSkeleton?.() || "" }} />
    );
  return (
    <div className="page" role="status" aria-live="polite" aria-label="Loading">
      <div className="pb-5 border-b border-slate-700">
        <SkeletonLine w="w-56" h="h-7" />
        <SkeletonLine w="w-96 max-w-full" className="mt-3" />
      </div>
      <SkeletonStats />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <SkeletonChart className="lg:col-span-2" />
        <SkeletonChart />
      </div>
    </div>
  );
}

/** Plain-language result of the server's integrity check (FR-11). */
export function IntegrityVerdict({ v }) {
  if (v?.dataUnchangedSinceReport == null) return null;
  const ok = v.dataUnchangedSinceReport && v.serverSignatureValid !== false;
  return (
    <p
      className={`text-[11px] font-medium mt-1.5 ${ok ? "text-emerald-300" : "text-red-300"}`}
    >
      {ok
        ? "✓ Findings unchanged since the report was generated"
        : !v.dataUnchangedSinceReport
          ? "⚠ Stored findings have changed since this report was generated"
          : "⚠ Server signature does not match the recorded hash"}
    </p>
  );
}
