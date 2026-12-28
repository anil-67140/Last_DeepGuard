// Investigation controls for one flagged transaction: who is on it, where it stands, the verdict, notes,
// and the Suspicious Activity Report draft. Used in the transaction explanation panel and on the Cases page.
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useSelector } from "react-redux";
import toast from "react-hot-toast";
import { Loader2, X, Copy, Download } from "lucide-react";
import { caseAPI } from "../utils/api";
import { can } from "../utils/permissions";
import { timeAgo } from "./ui";
import { IconCases, IconReport } from "./icons";

export const STATUS_META = {
  untriaged: { label: "Not reviewed", color: "#94a3b8" },
  open: { label: "Open", color: "#38bdf8" },
  in_review: { label: "In review", color: "#a78bfa" },
  escalated: { label: "Escalated", color: "#f59e0b" },
  closed: { label: "Closed", color: "#64748b" },
};
export const VERDICT_META = {
  confirmed_fraud: { label: "Confirmed fraud", color: "#ef4444" },
  false_positive: { label: "False alarm", color: "#22c55e" },
};

/** Small coloured status chip; shows the verdict instead once a case is closed. */
export function CaseStatusChip({ status, verdict, className = "" }) {
  const m =
    status === "closed" && verdict
      ? VERDICT_META[verdict]
      : STATUS_META[status || "untriaged"] || STATUS_META.untriaged;
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap ${className}`}
      style={{ color: m.color, borderColor: `${m.color}55`, background: `${m.color}14` }}
    >
      <i className="w-1.5 h-1.5 rounded-full" style={{ background: m.color }} />
      {m.label}
    </span>
  );
}

const errText = (e) => e?.response?.data?.error || e?.message || "Request failed";

/** Modal with the SAR draft text: copy / download. */
export function SarModal({ jobId, transactionId, onClose }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    caseAPI
      .sar(jobId, transactionId)
      .then((r) => setData(r.data))
      .catch((e) => setError(errText(e)));
  }, [jobId, transactionId]);
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(data.text);
      toast.success("SAR draft copied");
    } catch {
      toast.error("Copy is blocked by the browser — use Download");
    }
  };
  const download = () => {
    const url = URL.createObjectURL(new Blob([data.text], { type: "text/plain" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `SAR-draft-${transactionId}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Portal to <body>: the side panels animate with a transform, which would otherwise trap a fixed overlay inside them.
  return createPortal(
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm fade-in"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div role="dialog" aria-modal="true" aria-label="Suspicious Activity Report draft" className="card w-full max-w-3xl max-h-[88vh] flex flex-col scale-in">
        <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-700">
          <div className="min-w-0">
            <p className="eyebrow">Suspicious Activity Report</p>
            <p className="text-sm font-semibold text-slate-100 truncate">Draft for {transactionId}</p>
          </div>
          <div className="flex items-center gap-2">
            <button className="btn-secondary text-xs" onClick={copy} disabled={!data}>
              <Copy className="w-3.5 h-3.5" /> Copy
            </button>
            <button className="btn-primary text-xs" onClick={download} disabled={!data}>
              <Download className="w-3.5 h-3.5" /> Download .txt
            </button>
            <button className="icon-btn" onClick={onClose} aria-label="Close">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="overflow-auto p-5">
          {error ? (
            <p className="text-sm text-red-300">{error}</p>
          ) : !data ? (
            <div className="space-y-2">
              {Array.from({ length: 12 }).map((_, i) => (
                <div key={i} className="skeleton h-3 rounded" style={{ width: `${55 + ((i * 37) % 45)}%` }} />
              ))}
            </div>
          ) : (
            <>
              <p className="text-[11.5px] text-amber-300/90 mb-3">
                A draft built from the stored evidence. Check every fact before it is filed with a regulator.
              </p>
              <pre className="text-[12px] leading-relaxed text-slate-200 whitespace-pre-wrap font-mono bg-slate-950/40 border border-slate-800 rounded-lg p-4">
                {data.text}
              </pre>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * The review block. `tx` needs jobId, transactionId (and optionally reviewStatus / reviewVerdict for the first paint).
 * onChange(caseDoc) is called after every saved change so the parent can update its row.
 */
export default function CaseReview({ tx, jobId, onChange, compact = false }) {
  const me = useSelector((s) => s.auth.user);
  const role = useSelector((s) => s.auth.role);
  const canWork = can(role, "cases:work"); // analysts see the case read-only
  const canAssign = canWork;
  const job = jobId || tx.jobId;
  const [c, setC] = useState(undefined); // undefined = loading, null = no case yet
  const [busy, setBusy] = useState(null);
  const [note, setNote] = useState("");
  const [people, setPeople] = useState([]);
  const [sar, setSar] = useState(false);

  useEffect(() => {
    let live = true;
    setC(undefined);
    caseAPI
      .get(job, tx.transactionId)
      .then((r) => live && setC(r.data.case))
      .catch(() => live && setC(null));
    return () => {
      live = false;
    };
  }, [job, tx.transactionId]);

  useEffect(() => {
    if (!canAssign) return;
    caseAPI
      .assignees(job)
      .then((r) => setPeople(r.data || []))
      .catch(() => setPeople([]));
  }, [canAssign, job]);

  const save = async (change, label) => {
    setBusy(label);
    try {
      const r = await caseAPI.update(job, tx.transactionId, change);
      setC(r.data.case);
      onChange?.(r.data.case);
      return true;
    } catch (e) {
      toast.error(errText(e));
      return false;
    } finally {
      setBusy(null);
    }
  };

  const status = c?.status || "untriaged";
  const mine = c?.assignee?.id && c.assignee.id === me?.id;
  const closed = status === "closed";

  if (c === undefined)
    return (
      <div className="rounded-xl border border-slate-800 p-3.5 space-y-2.5" aria-busy="true">
        <div className="skeleton h-3 w-1/3 rounded" />
        <div className="skeleton h-8 w-full rounded-lg" />
        <div className="skeleton h-8 w-full rounded-lg" />
      </div>
    );

  const Btn = ({ id, children, cls = "btn-secondary", ...p }) => (
    <button className={`${cls} text-xs justify-center`} disabled={!!busy} {...p}>
      {busy === id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
      {children}
    </button>
  );

  return (
    <div className="rounded-xl border border-slate-800 divide-y divide-slate-800">
      {/* status row */}
      <div className="p-3.5 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <CaseStatusChip status={status} verdict={c?.verdict} />
            {c?.assignee?.email && (
              <span className="text-[11px] text-slate-400 truncate">
                {mine ? "You are on it" : `Assigned to ${c.assignee.email}`}
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-500 mt-1.5">
            {!c
              ? "Nobody has reviewed this alert yet."
              : closed
                ? `Closed ${timeAgo(c.closedAt)}${c.closedBy?.email ? ` by ${c.closedBy.email}` : ""}`
                : `Case opened ${timeAgo(c.createdAt)}`}
          </p>
        </div>
        {canWork && (
          <button className="btn-ghost text-xs flex-shrink-0" onClick={() => setSar(true)} title="Draft a Suspicious Activity Report">
            <IconReport className="w-3.5 h-3.5" /> SAR draft
          </button>
        )}
      </div>

      {/* actions */}
      {!canWork ? (
        <p className="p-3.5 text-[11.5px] text-slate-500">
          Your role can follow cases but not change them. An auditor or admin takes, escalates and closes cases.
        </p>
      ) : (
      <div className="p-3.5 space-y-2.5">
        {!closed ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              {!mine ? (
                <Btn id="take" onClick={() => save({ assignee: "me" }, "take")}>
                  <IconCases className="w-3.5 h-3.5" /> {c?.assignee ? "Take over" : "Take this case"}
                </Btn>
              ) : (
                <Btn id="release" onClick={() => save({ assignee: "none" }, "release")}>Release</Btn>
              )}
              {status !== "escalated" ? (
                <Btn id="esc" onClick={() => save({ status: "escalated" }, "esc")}>Escalate</Btn>
              ) : (
                <Btn id="deesc" onClick={() => save({ status: "in_review" }, "deesc")}>Back to review</Btn>
              )}
            </div>
            <p className="text-[10.5px] uppercase tracking-wider text-slate-500 pt-1">Close with a verdict</p>
            <div className="grid grid-cols-2 gap-2">
              <Btn id="fraud" cls="btn-danger" onClick={() => save({ verdict: "confirmed_fraud" }, "fraud")}>
                Confirmed fraud
              </Btn>
              <Btn
                id="fp"
                cls="btn-secondary !text-emerald-300 !border-emerald-500/30"
                onClick={() => save({ verdict: "false_positive" }, "fp")}
              >
                False alarm
              </Btn>
            </div>
          </>
        ) : (
          <Btn id="reopen" onClick={() => save({ status: "open" }, "reopen")}>Reopen case</Btn>
        )}
        {canAssign && !closed && people.length > 0 && (
          <label className="flex items-center gap-2 text-[11px] text-slate-500">
            <span className="flex-shrink-0">Assign to</span>
            <select
              className="input !py-1 text-xs"
              value={c?.assignee?.id || ""}
              disabled={!!busy}
              onChange={(e) => {
                const p = people.find((x) => x.id === e.target.value);
                save({ assignee: p ? { id: p.id, email: p.email } : "none" }, "assign");
              }}
            >
              <option value="">Nobody</option>
              {people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.email} ({p.role})
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      )}

      {/* notes */}
      <div className="p-3.5">
        <p className="text-[10.5px] uppercase tracking-wider text-slate-500 mb-2">
          Notes {c?.notes?.length ? `(${c.notes.length})` : ""}
        </p>
        {c?.notes?.length > 0 && (
          <ul className={`space-y-2 mb-2.5 ${compact ? "max-h-40" : "max-h-56"} overflow-y-auto pr-1`}>
            {[...c.notes].reverse().map((n, i) => (
              <li key={i} className="rounded-lg bg-slate-800/50 px-2.5 py-2">
                <p className="text-[12px] text-slate-200 whitespace-pre-wrap break-words">{n.text}</p>
                <p className="text-[10px] text-slate-500 mt-1">
                  {n.email || "user"} · {timeAgo(n.at)}
                </p>
              </li>
            ))}
          </ul>
        )}
        {!c?.notes?.length && !canWork && <p className="text-[11.5px] text-slate-500">No notes yet.</p>}
        {canWork && (
        <form
          className="flex gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!note.trim()) return;
            if (await save({ note }, "note")) setNote("");
          }}
        >
          <input
            className="input text-xs flex-1"
            placeholder="What did you find?"
            value={note}
            maxLength={4000}
            onChange={(e) => setNote(e.target.value)}
            aria-label="Add a note"
          />
          <Btn id="note" cls="btn-primary" type="submit" disabled={!!busy || !note.trim()}>
            Add
          </Btn>
        </form>
        )}
      </div>

      {sar && <SarModal jobId={job} transactionId={tx.transactionId} onClose={() => setSar(false)} />}
    </div>
  );
}
