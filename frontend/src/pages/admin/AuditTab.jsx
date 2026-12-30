import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { adminAPI } from "../../utils/api";
import { EmptyState, LoadError, SkeletonTable, timeAgo, nf } from "../../components/ui";
import { IconSheet } from "../../components/icons";
import { actionDetails, actionLabel } from "../../utils/auditLabels";

/** Who did what in this organization, newest first. Read-only: nobody can change or delete an entry. */
const PAGE = 25;
const NO_FILTER = { email: "", action: "", from: "", to: "" };

export default function AuditTab() {
  const [filter, setFilter] = useState(NO_FILTER);
  const [page, setPage] = useState(1);
  const [options, setOptions] = useState({ emails: [], actions: [] });
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const req = useRef(0);

  useEffect(() => {
    adminAPI
      .getAuditFilters()
      .then((r) => setOptions(r.data))
      .catch(() => {});
  }, []);

  const load = () => {
    const id = ++req.current;
    setLoading(true);
    const params = Object.fromEntries(Object.entries(filter).filter(([, v]) => v));
    adminAPI
      .getAudit({ ...params, page, limit: PAGE })
      .then((r) => {
        if (id !== req.current) return;
        setData(r.data);
        setError(null);
      })
      .catch((e) => id === req.current && setError(e))
      .finally(() => id === req.current && setLoading(false));
  };
  useEffect(load, [filter, page]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = (k) => (e) => {
    setFilter((f) => ({ ...f, [k]: e.target.value }));
    setPage(1);
  };
  const filtered = Object.values(filter).some(Boolean);
  const pages = Math.max(1, Math.ceil((data?.total || 0) / PAGE));
  const box = "input !w-auto text-xs !py-1.5";

  return (
    <div className="card overflow-hidden">
      <div className="px-4 py-4 border-b border-slate-700 space-y-3">
        <div>
          <h3 className="text-sm font-semibold text-white">Audit log</h3>
          <p className="text-xs text-slate-400 mt-1">
            Uploads, reports, exports, case decisions and settings changes in your organization, kept for 90 days by default.
            Entries cannot be edited or deleted here. Ordinary sign-ins are recorded by the sign-in service, not in this list.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <select className={box} value={filter.email} onChange={set("email")} aria-label="Person">
            <option value="">Everyone</option>
            {options.emails.map((e) => (
              <option key={e}>{e}</option>
            ))}
          </select>
          <select className={box} value={filter.action} onChange={set("action")} aria-label="Action">
            <option value="">Every action</option>
            {options.actions.map((a) => (
              <option key={a} value={a}>
                {actionLabel(a)}
              </option>
            ))}
          </select>
          <label className="text-xs text-slate-400 flex items-center gap-1.5">
            From <input type="date" className={box} value={filter.from} max={filter.to || undefined} onChange={set("from")} />
          </label>
          <label className="text-xs text-slate-400 flex items-center gap-1.5">
            to <input type="date" className={box} value={filter.to} min={filter.from || undefined} onChange={set("to")} />
          </label>
          {filtered && (
            <button
              className="btn-ghost text-xs"
              onClick={() => {
                setFilter(NO_FILTER);
                setPage(1);
              }}
            >
              <X className="w-3.5 h-3.5" /> Clear filters
            </button>
          )}
        </div>
      </div>

      {error ? (
        <LoadError error={error} onRetry={load} className="m-4" />
      ) : !data ? (
        <SkeletonTable rows={8} cols={4} title={false} className="border-0 rounded-none" />
      ) : data.entries.length === 0 ? (
        <EmptyState icon={IconSheet} title="No recorded actions">
          {filtered ? "Nothing matches these filters." : "Actions appear here as soon as someone in your organization does something."}
        </EmptyState>
      ) : (
        <div className={`overflow-x-auto ${loading ? "opacity-60" : ""}`}>
          <table className="dg-table w-full text-xs">
            <thead>
              <tr>
                <th>When</th>
                <th>Who</th>
                <th>What</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => (
                <tr key={e._id}>
                  <td className="px-4 py-2.5 text-slate-300 whitespace-nowrap">
                    {new Date(e.at).toLocaleString()}
                    <span className="block text-[10.5px] text-slate-500">{timeAgo(e.at)}</span>
                  </td>
                  <td className="px-4 py-2.5 text-slate-200">
                    {e.email || "—"}
                    {e.role && <span className="block text-[10.5px] text-slate-500 capitalize">{e.role}</span>}
                  </td>
                  <td className="px-4 py-2.5 text-slate-200 whitespace-nowrap">{actionLabel(e.action)}</td>
                  <td className="px-4 py-2.5 text-slate-400 break-words min-w-[14rem]">{actionDetails(e.info || {})}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {data?.total > PAGE && (
        <Pager page={page} pages={pages} setPage={setPage} text={`${nf((page - 1) * PAGE + 1)}–${nf(Math.min(page * PAGE, data.total))} of ${nf(data.total)}`} />
      )}
    </div>
  );
}

export function Pager({ page, pages, setPage, text }) {
  return (
    <div className="px-4 py-2.5 border-t border-slate-700 flex items-center justify-between text-xs text-slate-500">
      <span>{text}</span>
      <div className="flex items-center gap-1">
        <button className="icon-btn" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="tabular-nums px-2">
          {page} / {nf(pages)}
        </span>
        <button className="icon-btn" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
