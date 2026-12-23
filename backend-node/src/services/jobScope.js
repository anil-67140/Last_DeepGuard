const Job = require("../models/Job.model");
const { can } = require("../config/permissions");

/**
 * Which analyses a user may see — the same rule as the dashboard, uploads and reports:
 * with SHARED_HISTORY (default on) everyone sees every job; with SHARED_HISTORY=false a user sees only the jobs they
 * uploaded, and admins (jobs:viewAll) still see everything.
 *
 * visibleJobIds(req) → null (no restriction) or the list of jobIds the user may see.
 */
async function visibleJobIds(req) {
  if (process.env.SHARED_HISTORY !== "false" || can(req.userRole, "jobs:viewAll")) return null;
  const jobs = await Job.find({ userId: req.userId }, { jobId: 1 }).lean();
  return jobs.map((j) => j.jobId);
}

const jobScope = (ids) => (ids ? { jobId: { $in: ids } } : {});

async function canSeeJob(req, jobId) {
  const ids = await visibleJobIds(req);
  return !ids || ids.includes(jobId);
}

module.exports = { visibleJobIds, jobScope, canSeeJob };
