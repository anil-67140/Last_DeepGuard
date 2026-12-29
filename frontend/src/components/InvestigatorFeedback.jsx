// "How does the model do on real work?" — precision measured from investigators' verdicts (Cases page),
// next to the precision measured on the held-out test set during training.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { caseAPI } from "../utils/api";
import { nf } from "./ui";
import { PRIORITY, RULE_LABELS } from "../utils/triage";

const pct = (v) => (v == null ? "—" : `${Math.round(v * 100)}%`);

export default function InvestigatorFeedback({ testPrecision }) {
  const [s, setS] = useState(undefined);
  useEffect(() => {
    caseAPI
      .summary()
      .then((r) => setS(r.data))
      .catch(() => setS(null));
  }, []);

  if (s === undefined)
    return (
      <div className="card-glass space-y-3" aria-busy="true">
        <div className="skeleton h-4 w-1/3 rounded" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton h-16 rounded-lg" />
          ))}
        </div>
      </div>
    );
  if (s === null) return null; // backend offline: the rest of the page still shows the saved metrics

  const fb = s.feedback;
  const gap = fb.precision != null && typeof testPrecision === "number" ? fb.precision - testPrecision : null;
  return (
    <div className="card-glass fade-up">
      <div className="flex items-center justify-between flex-wrap gap-2 mb-1">
        <h3 className="text-sm font-semibold text-white">Investigator feedback — precision on real work</h3>
        <Link to="/cases?queue=closed" className="text-xs text-sky-300 hover:underline">
          Open closed cases
        </Link>
      </div>
      <p className="text-xs text-slate-400 mb-4">
        Every case closed on the Cases page is a human label. They show how often an alert really was fraud, and can be exported to retrain the model.
      </p>
      {fb.reviewed === 0 ? (
        <p className="text-xs text-slate-500 py-3">
          No verdicts yet. {nf(s.untriaged)} flagged transaction(s) are waiting in <Link to="/cases" className="text-sky-300 hover:underline">Cases</Link>.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-center">
            {[
              ["Alerts reviewed", nf(fb.reviewed)],
              ["Confirmed fraud", nf(fb.confirmed)],
              ["False alarms", nf(fb.falsePositive)],
              ["Precision (people)", pct(fb.precision)],
            ].map(([k, v]) => (
              <div key={k} className="p-3 rounded-lg bg-slate-700/40">
                <p className="text-xs text-slate-400">{k}</p>
                <p className="text-xl font-bold text-white mt-1 tabular-nums">{v}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-3">
            Test-set precision was <b className="text-slate-200">{pct(testPrecision)}</b>
            {gap != null && (
              <>
                ; on the alerts reviewed so far it is <b className="text-slate-200">{pct(fb.precision)}</b>
                {fb.reviewed < 30
                  ? " (too few verdicts to compare yet)."
                  : Math.abs(gap) < 0.1
                    ? " — in line with training."
                    : gap < 0
                      ? " — lower than in training: the data may have drifted, consider retraining with the exported verdicts."
                      : " — higher than in training."}
              </>
            )}
            {fb.avgHoursToClose != null && <> Average time to close a case: {fb.avgHoursToClose < 1 ? `${Math.round(fb.avgHoursToClose * 60)} min` : `${fb.avgHoursToClose.toFixed(1)} h`}.</>}
          </p>
          {fb.byScore?.length > 0 && (
            <div className="mt-4">
              <p className="text-[11px] uppercase tracking-wider text-slate-500 mb-2">Confirmed share by risk score</p>
              <div className="space-y-1.5">
                {fb.byScore.map((b) => {
                  const n = b.confirmed + b.falsePositive;
                  return (
                    <div key={b.band} className="flex items-center gap-3 text-xs">
                      <span className="w-14 text-slate-400 tabular-nums">{b.band}</span>
                      <div className="flex-1 h-2.5 rounded-sm bg-emerald-500/25 overflow-hidden flex" title={`${b.confirmed} confirmed, ${b.falsePositive} false alarms`}>
                        <div className="h-full bg-red-500/80" style={{ width: `${(b.confirmed / Math.max(n, 1)) * 100}%` }} />
                      </div>
                      <span className="w-24 text-right text-slate-400 tabular-nums">
                        {pct(b.precision)} of {nf(n)}
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[10.5px] text-slate-500 mt-2">
                <i className="inline-block w-2 h-2 rounded-sm bg-red-500/80 mr-1" /> confirmed fraud
                <i className="inline-block w-2 h-2 rounded-sm bg-emerald-500/40 ml-3 mr-1" /> false alarm
              </p>
            </div>
          )}
          {(fb.byPriority?.length > 0 || fb.byRule?.length > 0) && (
            <div className="mt-4 grid md:grid-cols-2 gap-4">
              <Breakdown
                title="Confirmed share by triage priority"
                rows={(fb.byPriority || []).map((b) => ({ ...b, key: b.priority, label: PRIORITY[b.priority]?.label || "none" }))}
              />
              <Breakdown
                title="Confirmed share by AML rule"
                rows={(fb.byRule || []).map((b) => ({ ...b, key: b.rule, label: RULE_LABELS[b.rule]?.label || b.rule }))}
                empty="No reviewed alert matched a rule yet."
              />
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** Precision of each group from the verdicts: tells whether P1 really is more urgent, and which rules earn their alerts. */
function Breakdown({ title, rows, empty }) {
  return (
    <div>
      <p className="text-[11px] uppercase tracking-wider text-slate-500 mb-2">{title}</p>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-500">{empty}</p>
      ) : (
        <div className="space-y-1.5">
          {rows.map((b) => {
            const n = b.confirmed + b.falsePositive;
            return (
              <div key={b.key} className="flex items-center gap-3 text-xs">
                <span className="w-24 text-slate-400 truncate">{b.label}</span>
                <div className="flex-1 h-2.5 rounded-sm bg-emerald-500/25 overflow-hidden flex" title={`${b.confirmed} confirmed, ${b.falsePositive} false alarms`}>
                  <div className="h-full bg-red-500/80" style={{ width: `${(b.confirmed / Math.max(n, 1)) * 100}%` }} />
                </div>
                <span className="w-24 text-right text-slate-400 tabular-nums">
                  {pct(b.precision)} of {nf(n)}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
