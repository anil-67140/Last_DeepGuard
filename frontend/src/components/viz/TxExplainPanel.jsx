import { GitBranch, X, Lightbulb, ArrowRight, Info } from "lucide-react";
import RiskGauge from "./RiskGauge";
import ShapDiverging from "./ShapDiverging";
import ModelScoreBars from "./ModelScoreBars";
import { LEVEL_COLORS } from "./riskBands";
import { buildNarrative, NEXT_STEP } from "../../utils/featureLabels";
import { Link } from "react-router-dom";
import CaseReview from "../CaseReview";

function Section({ title, children, hint }) {
  return (
    <section className="fade-up">
      <div className="flex items-center gap-1.5 mb-2.5">
        <h4 className="eyebrow">{title}</h4>
        {hint && (
          <span title={hint}>
            <Info className="w-3 h-3 text-slate-600" />
          </span>
        )}
      </div>
      {children}
    </section>
  );
}

/** "Why was this transaction flagged?" — gauge, plain-English story, signed SHAP, model agreement. */
export default function TxExplainPanel({
  tx,
  threshold,
  onClose,
  onTrace,
  jobId,
  onCaseChange,
  demo = false,
}) {
  const color = LEVEL_COLORS[tx.riskLevel] || "#94a3b8";
  const hasSigned = tx.shapSigned && Object.keys(tx.shapSigned).length > 0;
  const hasAnyShap =
    hasSigned || (tx.shapValues && Object.keys(tx.shapValues).length > 0);
  const story = buildNarrative({
    shapSigned: tx.shapSigned,
    shapUnsigned: tx.shapValues,
    riskScore: tx.riskScore,
    riskLevel: tx.riskLevel,
    threshold,
  });
  const facts = [
    ["From", tx.account || "—", true, tx.account],
    ["To", tx.toAccount || "—", true, tx.toAccount],
    ["Amount", `$${(tx.amountPaid || 0).toLocaleString()}`],
    ["Method", tx.paymentFormat || "—"],
    [
      "Currency",
      `${tx.paymentCurrency || "?"} → ${tx.receivingCurrency || "?"}`,
    ],
  ];

  return (
    // On small screens the panel slides over the table (it used to squeeze into 45% of a phone's width);
    // from lg up it sits beside the table as before.
    <aside
      aria-label="Transaction explanation"
      className="fixed inset-y-0 right-0 z-40 w-full sm:w-[27rem] shadow-2xl shadow-black/30 lg:shadow-none lg:static lg:z-auto lg:max-w-[45vw] flex-shrink-0 border-l border-slate-700 bg-slate-900 overflow-y-auto fade-in"
    >
      <div className="sticky top-0 z-10 px-5 py-3 border-b border-slate-800 bg-slate-900 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Explain this transaction</p>
          <p className="text-sm font-mono text-slate-100 truncate">
            {tx.transactionId}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="hidden lg:flex items-center gap-1 text-[10px] text-slate-500">
            <span className="kbd">↑</span>
            <span className="kbd">↓</span>
          </span>
          <button onClick={onClose} className="icon-btn" aria-label="Close">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-5 space-y-6">
        {/* verdict */}
        <div
          className="rounded-xl border p-4 text-center fade-up"
          style={{ borderColor: `${color}55`, background: `${color}0d` }}
        >
          <RiskGauge
            score={tx.riskScore}
            level={tx.riskLevel}
            threshold={threshold}
          />
          <div className="mt-1 flex items-center justify-center gap-2">
            <span
              className="chip"
              style={{
                color,
                borderColor: `${color}66`,
                background: `${color}1f`,
              }}
            >
              {tx.riskLevel} risk
            </span>
            {tx.fraudCategory && tx.fraudCategory !== "Clean" && (
              <span className="chip border-slate-600 text-slate-300">
                {tx.fraudCategory}
              </span>
            )}
          </div>
        </div>

        {/* story */}
        {(story || !hasAnyShap) && (
          <Section title="Why was it flagged?">
            <div className="rounded-xl bg-slate-800/50 border border-slate-700/60 p-3.5">
              <div className="flex gap-2.5">
                <Lightbulb
                  className="w-4 h-4 mt-0.5 flex-shrink-0"
                  style={{ color }}
                />
                <p className="text-[13px] text-slate-200 leading-relaxed">
                  {story ||
                    (tx.riskLevel === "Low"
                      ? "This transaction scored low, so no detailed explanation was generated (explanations are produced for medium risk and above)."
                      : "No factor-level explanation is stored for this transaction.")}
                </p>
              </div>
              <p className="text-[12px] text-slate-400 mt-2.5 pl-6 flex gap-1.5">
                <ArrowRight className="w-3 h-3 mt-0.5 flex-shrink-0" />
                {NEXT_STEP[tx.riskLevel] || ""}
              </p>
            </div>
          </Section>
        )}

        {/* investigation */}
        {!demo && jobId && (
          <Section
            title="Investigation"
            hint="Take the case, write what you found and close it with a verdict. Verdicts measure how precise the model is on real work."
          >
            <CaseReview tx={tx} jobId={jobId} onChange={onCaseChange} compact />
          </Section>
        )}

        {/* shap */}
        {hasAnyShap && (
          <Section
            title="What drove the score"
            hint="SHAP shows how much each factor moved this transaction’s score up or down."
          >
            <ShapDiverging signed={tx.shapSigned} unsigned={tx.shapValues} />
          </Section>
        )}

        {/* models */}
        <Section
          title="What each model says"
          hint="Only the final score triggers alerts."
        >
          <ModelScoreBars tx={tx} threshold={threshold} />
        </Section>

        {/* facts */}
        <Section title="Transaction facts">
          <dl className="rounded-xl border border-slate-800 divide-y divide-slate-800">
            {facts.map(([k, v, mono, acct]) => (
              <div key={k} className="flex justify-between gap-3 px-3 py-1.5">
                <dt className="text-xs text-slate-500">{k}</dt>
                <dd
                  className={`text-xs text-slate-200 text-right truncate ${mono ? "font-mono" : ""}`}
                >
                  {acct && !demo ? (
                    <Link
                      to={`/accounts/${encodeURIComponent(acct)}${jobId ? `?jobId=${encodeURIComponent(jobId)}` : ""}`}
                      className="text-sky-300 hover:underline"
                      title="Open this account's profile"
                    >
                      {v}
                    </Link>
                  ) : (
                    v
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </Section>

        <button onClick={onTrace} className="btn-primary w-full text-xs">
          <GitBranch className="w-3.5 h-3.5" /> Trace network graph
        </button>
      </div>
    </aside>
  );
}
