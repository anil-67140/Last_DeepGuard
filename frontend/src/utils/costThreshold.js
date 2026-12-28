// Which alert threshold costs least? Uses the AI engine's cost_curve: for each threshold, how many alerts it raised and how
// many frauds it missed on the test period. Every alert is checked by a person; every missed fraud is a loss.
//   total cost = alerts × cost per alert + missed frauds × loss per missed fraud

/** Slider positions: evenly spread on a 1-2-5 scale, so both small and large amounts are easy to reach. */
export const COST_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000];

/** Position of the step closest to a value (by ratio). */
export const stepIndex = (value) =>
  COST_STEPS.reduce(
    (best, s, i) => (Math.abs(Math.log(s / value)) < Math.abs(Math.log(COST_STEPS[best] / value)) ? i : best),
    0,
  );

export const totalCost = (point, costs) => point.alerts * costs.alert + point.missed * costs.missed;

/** The cheapest point of the curve; on a tie the higher threshold (fewer alerts). Null without a curve. */
export function cheapest(curve, costs) {
  let best = null;
  for (const p of curve || []) if (!best || totalCost(p, costs) < totalCost(best, costs)) best = p; // curve: high → low
  return best;
}

/** The measured point nearest to a threshold (by ratio), to show what the current setting costs. */
export function nearestPoint(curve, threshold) {
  const t = Math.max(Number(threshold) || 0, 1e-6);
  let best = null;
  for (const p of curve || [])
    if (!best || Math.abs(Math.log(p.threshold / t)) < Math.abs(Math.log(best.threshold / t))) best = p;
  return best;
}

/** Threshold (0-1) as shown on the 0-100 risk scale. Low thresholds keep their decimals instead of becoming "0". */
export function scoreText(score100) {
  const s = Number(score100);
  if (!Number.isFinite(s)) return "—";
  return s === 0 || s >= 10 ? s.toFixed(0) : s >= 1 ? s.toFixed(1) : s.toFixed(2);
}
