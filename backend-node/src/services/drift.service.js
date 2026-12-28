/**
 * Drift check: is an uploaded file similar to the data the AI models were trained on? (ai-engine/drift.py)
 * The engine counts amounts, payment methods, currencies and hours per batch; they are added up here and compared once,
 * when the whole file has been analysed. Optional: any problem just means the job has no drift result.
 */
const COUNTS = ["amount", "format", "currency", "hour"];

/** Add one batch's profile to the running total (null in, null out: start with addProfile(null, first)). */
function addProfile(total, p) {
  if (!p) return total;
  if (!total) return { ...p, ...Object.fromEntries(COUNTS.map((k) => [k, { ...p[k] }])) };
  total.rows += p.rows;
  if (p.from < total.from) total.from = p.from;
  if (p.to > total.to) total.to = p.to;
  for (const k of COUNTS)
    for (const [label, n] of Object.entries(p[k] || {})) total[k][label] = (total[k][label] || 0) + n;
  return total;
}

async function checkDrift(client, profile) {
  if (!profile) return null;
  try {
    const { data } = await client.post("/drift/check", { profile }, { timeout: 15000 });
    return data;
  } catch (err) {
    console.warn("Drift check skipped:", err.response?.data?.detail || err.message);
    return null;
  }
}

/** ["Payment methods: Reinvestment is 72.4% of this file (30.1% in the training data)", ...] for the large changes. */
const describeDrift = (drift) =>
  drift?.status !== "large"
    ? []
    : drift.checks
        .filter((c) => c.level === "large")
        .map((c) => `${c.label}: ${c.top} is ${c.share}% of this file (${c.training_share}% in the training data)`);

module.exports = { addProfile, checkDrift, describeDrift };
