const Job = require("../models/Job.model");
const { can } = require("../config/permissions");

/**
 * Which analyses a user may see. The ONE place that decides it: every route that returns data from an uploaded file
 * goes through here.
 *
 *   admin    every analysis
 *   analyst  every analysis (read-only: what they may DO is limited by config/permissions.js)
 *   auditor  only the files they uploaded themselves, never an admin's or another auditor's
 */
const seesAllJobs = (role) => can(role, "jobs:viewAll");

/** Mongo filter on the Job collection for the signed-in user. */
const jobFilter = (req) => (seesAllJobs(req.userRole) ? {} : { userId: req.userId });

/** null (no restriction) or the list of jobIds the user may see. */
async function visibleJobIds(req) {
  if (seesAllJobs(req.userRole)) return null;
  const jobs = await Job.find(jobFilter(req), { jobId: 1 }).lean();
  return jobs.map((j) => j.jobId);
}

const jobScope = (ids) => (ids ? { jobId: { $in: ids } } : {});

async function canSeeJob(req, jobId) {
  if (typeof jobId !== "string" || !jobId) return false;
  if (seesAllJobs(req.userRole)) return true;
  return !!(await Job.exists({ ...jobFilter(req), jobId }));
}

/** Express middleware: 404 (not 403, so the file's existence isn't revealed) unless the user may see the job. */
const requireJobAccess = (getJobId) => async (req, res, next) => {
  try {
    if (await canSeeJob(req, getJobId(req))) return next();
    res.status(404).json({ error: "Analysis not found" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = { seesAllJobs, jobFilter, visibleJobIds, jobScope, canSeeJob, requireJobAccess };
