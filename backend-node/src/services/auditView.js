/** Turns one organization's audit rows into what people read: which file, which transaction, who, and the new value. */
const Job = require("../models/Job.model");
const { listMembers } = require("./org.service");

async function describeActions(orgId, rows, members) {
  const people = members || (await listMembers(orgId));
  const emails = new Map(people.map((m) => [m.id, m.email]));
  const jobIds = [...new Set(rows.map((a) => String(a.target || "").split("/")[0]))];
  const jobs = await Job.find({ orgId, jobId: { $in: jobIds } }, { jobId: 1, originalName: 1, fileName: 1 }).lean();
  const names = new Map(jobs.map((j) => [j.jobId, j.originalName || j.fileName]));
  return rows.map((a) => {
    const target = String(a.target || "");
    const [jobId, transactionId] = target.split("/");
    const change = a.details?.body || {};
    return {
      id: a._id,
      at: a.at,
      email: a.email,
      role: a.role,
      action: a.action,
      file: a.action === "file_upload" ? target : names.get(jobId) || null,
      transactionId: transactionId && names.has(jobId) ? transactionId : null,
      person: emails.get(target) || (/^user_/.test(a.action) && change.email) || null, // whose account was changed
      change: ["status", "verdict", "role"].filter((k) => typeof change[k] === "string").map((k) => change[k]).join(", ") || null,
      count: a.action === "case_bulk_updated" && Array.isArray(change.items) ? change.items.length : undefined,
      account: a.action === "suppression_added" ? change.account : undefined,
      reason: typeof change.reason === "string" ? change.reason : undefined,
      weights: a.action === "weights_changed" ? (change.use_platform ? "platform" : change.ensemble_weights) : undefined,
      threshold: a.action === "threshold_changed" ? (change.use_platform ? "platform" : change.ensemble_threshold) : undefined,
    };
  });
}

module.exports = { describeActions };
