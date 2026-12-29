/**
 * How one organization uses the shared AI model: its alert threshold (by hand or by its own costs) and how much each
 * model counts in the risk score. Each organization's admin may set both; what is not set comes from the platform,
 * where the superadmin sets it. The trained models themselves are the same for everyone.
 */
const Organization = require("../models/Organization.model");

const MODELS = ["xgboost", "autoencoder", "isolation_forest", "gnn"];

/** { threshold, weights }: each { value, updatedAt, updatedBy, … }, or null when the platform's setting applies. */
async function getOwnModel(orgId) {
  const org = orgId ? await Organization.findOne({ orgId }, { alertThreshold: 1, modelWeights: 1 }).lean() : null;
  return own(org);
}
const own = (org) => ({
  threshold: org?.alertThreshold?.value != null ? org.alertThreshold : null,
  weights: org?.modelWeights?.value ? org.modelWeights : null,
});

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const num = (v) => typeof v === "number" && Number.isFinite(v);

// Both apply to files analysed from now on.
async function save(orgId, field, value) {
  const update = value ? { $set: { [field]: value } } : { $unset: { [field]: 1 } };
  const org = await Organization.findOneAndUpdate({ orgId }, update, { new: true, lean: true });
  if (!org) throw Object.assign(new Error("Organization not found"), { status: 404 });
  return own(org);
}

/** change: { ensemble_threshold, threshold_costs? } or { use_platform: true } */
async function setOwnThreshold(orgId, change, updatedBy) {
  if (change?.use_platform === true) return save(orgId, "alertThreshold", null);
  const value = change?.ensemble_threshold;
  if (!num(value) || value <= 0 || value > 1) throw bad("The threshold must be a number above 0 and at most 1");
  const c = change.threshold_costs;
  if (c != null && ![c.alert, c.missed].every((x) => num(x) && x > 0 && x <= 1e9)) throw bad("Both costs must be above 0");
  return save(orgId, "alertThreshold", {
    value,
    costs: c ? { alert: c.alert, missed: c.missed } : null, // a threshold set by hand was not chosen by cost
    updatedAt: new Date(),
    updatedBy,
  });
}

/** change: { ensemble_weights: { xgboost: 0.8, … } } (sum 1) or { use_platform: true } */
async function setOwnWeights(orgId, change, updatedBy) {
  if (change?.use_platform === true) return save(orgId, "modelWeights", null);
  const w = change?.ensemble_weights;
  if (!w || typeof w !== "object" || Array.isArray(w) || !Object.keys(w).length) throw bad("Give the weight of each model");
  const unknown = Object.keys(w).filter((k) => !MODELS.includes(k));
  if (unknown.length) throw bad(`Unknown model: ${unknown.join(", ")}`);
  const values = Object.values(w);
  if (!values.every((v) => num(v) && v >= 0)) throw bad("Every weight must be a number from 0 to 1");
  const sum = values.reduce((a, b) => a + b, 0);
  if (Math.abs(sum - 1) > 0.01) throw bad(`The weights must add up to 1 (now ${sum.toFixed(2)})`);
  // the GNN only scores files uploaded with it, so it cannot carry the score alone
  if (!MODELS.some((m) => m !== "gnn" && w[m] > 0)) throw bad("The GNN cannot be the only model");
  return save(orgId, "modelWeights", { value: { ...w }, updatedAt: new Date(), updatedBy });
}

/** The engine's settings as the organization sees them: its own in place of the platform's. */
function withOwnModel(config, { threshold, weights }) {
  return {
    ...config,
    scope: "organization",
    platform_threshold: config.ensemble_threshold,
    own_threshold: !!threshold,
    ensemble_threshold: threshold ? threshold.value : config.ensemble_threshold,
    threshold_costs: threshold ? threshold.costs : config.threshold_costs,
    threshold_updated_by: threshold?.updatedBy || null,
    own_weights: !!weights,
    ensemble_weights: weights ? weights.value : config.ensemble_weights,
    weights_updated_by: weights?.updatedBy || null,
  };
}

const sameWeights = (a, b) => !!a && !!b && MODELS.every((m) => (a[m] || 0) === (b[m] || 0));

module.exports = { getOwnModel, setOwnThreshold, setOwnWeights, withOwnModel, sameWeights };
