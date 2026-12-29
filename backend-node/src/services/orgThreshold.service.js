/**
 * The alert threshold of one organization. Every organization may set its own (by hand or by its own costs); one that
 * has not uses the platform's, which the superadmin sets. The trained model and its weights are the same for everyone:
 * the threshold only decides from which risk score on a transaction is flagged.
 */
const Organization = require("../models/Organization.model");

/** { value, costs, updatedAt, updatedBy } or null when the organization uses the platform's threshold. */
async function getOwnThreshold(orgId) {
  if (!orgId) return null;
  const org = await Organization.findOne({ orgId }, { alertThreshold: 1 }).lean();
  return org?.alertThreshold?.value != null ? org.alertThreshold : null;
}

const bad = (message) => Object.assign(new Error(message), { status: 400 });
const num = (v) => typeof v === "number" && Number.isFinite(v);

/** change: { ensemble_threshold, threshold_costs? } or { use_platform: true }. Applies to files analysed from now on. */
async function setOwnThreshold(orgId, change, actor) {
  let update;
  if (change?.use_platform === true) {
    update = { $unset: { alertThreshold: 1 } };
  } else {
    const value = change?.ensemble_threshold;
    if (!num(value) || value <= 0 || value > 1) throw bad("The threshold must be a number above 0 and at most 1");
    const c = change.threshold_costs;
    if (c != null && ![c.alert, c.missed].every((x) => num(x) && x > 0 && x <= 1e9)) throw bad("Both costs must be above 0");
    update = {
      $set: {
        alertThreshold: {
          value,
          costs: c ? { alert: c.alert, missed: c.missed } : null, // a threshold set by hand was not chosen by cost
          updatedAt: new Date(),
          updatedBy: actor,
        },
      },
    };
  }
  const org = await Organization.findOneAndUpdate({ orgId }, update, { new: true, lean: true });
  if (!org) throw Object.assign(new Error("Organization not found"), { status: 404 });
  return org.alertThreshold?.value != null ? org.alertThreshold : null;
}

/** The engine's settings as the organization sees them: its own threshold and costs in place of the platform's. */
function withOwnThreshold(config, own) {
  return {
    ...config,
    threshold_scope: "organization",
    platform_threshold: config.ensemble_threshold,
    own_threshold: !!own,
    ensemble_threshold: own ? own.value : config.ensemble_threshold,
    threshold_costs: own ? own.costs : config.threshold_costs,
    threshold_updated_at: own?.updatedAt || null,
    threshold_updated_by: own?.updatedBy || null,
  };
}

module.exports = { getOwnThreshold, setOwnThreshold, withOwnThreshold };
