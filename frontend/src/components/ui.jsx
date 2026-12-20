// Small shared building blocks so every page looks and behaves the same way.
import { formatDistanceToNow } from "date-fns";
import {
  AlertTriangle,
  Info,
  CheckCircle2,
  XCircle,
  Loader2,
} from "lucide-react";

/** Page title row: optional icon, title, one-line description and actions on the right. */
export function PageHeader({ icon: Icon, title, sub, actions, eyebrow }) {
  return (
    <div className="flex items-start justify-between gap-4 flex-wrap fade-up">
      <div className="flex items-start gap-3.5 min-w-0">
        {Icon && (
          <div className="hidden sm:flex w-11 h-11 flex-shrink-0 rounded-2xl items-center justify-center bg-gradient-to-br from-sky-500/20 to-indigo-500/20 border border-sky-500/20 shadow-lg shadow-sky-500/5">
            <Icon className="w-5 h-5 text-sky-300" />
          </div>
        )}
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

/** Inline banner for status messages (offline, demo data, background work …). */
export function Notice({ tone = "info", children, action, className = "" }) {
  const { cls, Icon } = NOTICE_TONES[tone] || NOTICE_TONES.info;
  return (
    <div
      role={tone === "error" || tone === "warn" ? "alert" : "status"}
      className={`flex items-center gap-3 px-4 py-2.5 rounded-xl border text-xs fade-up ${cls} ${className}`}
    >
      <Icon
        className={`w-4 h-4 flex-shrink-0 ${tone === "loading" ? "animate-spin" : ""}`}
      />
      <div className="flex-1 min-w-0 leading-relaxed">{children}</div>
      {action}
    </div>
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
        <div className="w-14 h-14 rounded-2xl bg-slate-800/80 border border-slate-700 flex items-center justify-center mb-4">
          <Icon className="w-6 h-6 text-slate-400" />
        </div>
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
    <div className="rounded-xl bg-slate-800/50 border border-slate-800 px-3 py-2 min-w-0">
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

/** Shown while a page's code (or the session) is loading. */
export function PageLoader({ full = false }) {
  return (
    <div
      className={`flex items-center justify-center ${full ? "min-h-screen" : "min-h-[50vh]"}`}
      role="status"
      aria-live="polite"
    >
      <div className="flex flex-col items-center gap-3">
        <span className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-400 to-indigo-500 animate-pulse shadow-lg shadow-sky-500/30" />
        <span className="text-xs text-slate-500">Loading…</span>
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

