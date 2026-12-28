import { useState } from "react";
import { Loader2, Check } from "lucide-react";
import { Notice } from "./ui";
import { COST_STEPS, stepIndex, totalCost, cheapest, nearestPoint, scoreText } from "../utils/costThreshold";

const nf = (n) => Math.round(n).toLocaleString();
const pct = (x) => `${(x * 100).toFixed(1)}%`;

function CostSlider({ id, label, hint, value, onChange }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-medium text-slate-200">{label}</label>
        <output htmlFor={id} className="text-sm font-semibold text-white tabular-nums">{nf(value)}</output>
      </div>
      <input
        id={id}
        type="range"
        min="0"
        max={COST_STEPS.length - 1}
        step="1"
        value={stepIndex(value)}
        aria-valuetext={nf(value)}
        onChange={(e) => onChange(COST_STEPS[Number(e.target.value)])}
        className="w-full mt-2"
      />
      <p className="text-xs text-slate-500 mt-1">{hint}</p>
    </div>
  );
}

/**
 * Pick the alert threshold by cost: two sliders, the cheapest threshold on the saved test results, and what it means
 * compared with the current one. Nothing changes until "Use this threshold" is pressed.
 */
export default function CostThreshold({ config, canEdit, saving, onApply }) {
  const [costs, setCosts] = useState(config.threshold_costs || { alert: 10, missed: 1000 });
  const curve = config.cost_curve || [];
  const best = cheapest(curve, costs);
  const now = nearestPoint(curve, config.ensemble_threshold);
  if (!best || !now) return null;

  const w = config.ensemble_weights || {};
  const mixed = Object.entries(w).some(([k, v]) => k !== "xgboost" && Number(v) > 0);
  const inUse = Math.abs(best.threshold - config.ensemble_threshold) < 1e-9;
  const saved = totalCost(now, costs) - totalCost(best, costs);
  const rows = [
    ["Alert threshold (0–100)", scoreText(config.ensemble_threshold * 100), scoreText(best.threshold * 100)],
    ["Fraud caught", pct(now.recall), pct(best.recall)],
    ["Frauds missed", nf(now.missed), nf(best.missed)],
    ["Alerts to check", nf(now.alerts), nf(best.alerts)],
    ["Alerts that are really fraud", pct(now.precision), pct(best.precision)],
    ["Total cost", nf(totalCost(now, costs)), nf(totalCost(best, costs))],
  ];

  return (
    <div className="card-glass">
      <h3 className="text-sm font-semibold text-white mb-1">Threshold by cost</h3>
      <p className="text-xs text-slate-400 mb-5 max-w-2xl">
        Say what an alert and a missed fraud cost you, in any currency. The system finds the threshold with the lowest total
        cost.
      </p>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-6">
          <CostSlider
            id="cost-alert"
            label="Cost of checking one alert"
            hint="Mostly the investigator's time."
            value={costs.alert}
            onChange={(alert) => setCosts((c) => ({ ...c, alert }))}
          />
          <CostSlider
            id="cost-missed"
            label="Loss when one fraud is missed"
            hint="Money lost, fines and follow-up work."
            value={costs.missed}
            onChange={(missed) => setCosts((c) => ({ ...c, missed }))}
          />
        </div>
        <div>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-slate-500">
                <th className="text-left font-medium pb-2"><span className="sr-only">Measure</span></th>
                <th className="text-right font-medium pb-2">Now</th>
                <th className="text-right font-medium pb-2">Suggested</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(([label, a, b]) => (
                <tr key={label} className="border-t border-slate-700">
                  <th scope="row" className="text-left font-normal text-slate-400 py-1.5 pr-3">{label}</th>
                  <td className="text-right tabular-nums text-slate-300 py-1.5">{a}</td>
                  <td className="text-right tabular-nums font-semibold text-white py-1.5 pl-4">{b}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center gap-3 mt-4 flex-wrap">
            {canEdit && !mixed && (
              <button
                type="button"
                className="btn-primary text-xs flex items-center gap-1.5"
                disabled={saving || inUse}
                onClick={() => onApply(best.threshold, costs)}
              >
                {saving ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                {inUse ? "In use" : "Use this threshold"}
              </button>
            )}
            {!inUse && saved > 0 && (
              <span className="text-xs text-slate-400">
                {pct(saved / totalCost(now, costs))} lower cost than now
              </span>
            )}
          </div>
        </div>
      </div>
      {mixed && (
        <Notice tone="warn" className="mt-4">
          These figures hold for 100% XGBoost only. Set the ensemble weights back to use the suggestion.
        </Notice>
      )}
      <p className="text-xs text-slate-500 mt-4">
        Estimate from the test period of the training data ({nf(config.test_rows || 0)} transactions, {nf(config.test_fraud || 0)}{" "}
        frauds). Your own files can differ. A new threshold applies to files analysed from then on.
      </p>
    </div>
  );
}
