const Job = require("../models/Job.model");
const { can } = require("../config/permissions");

/**
 * Which analyses a request may see. The ONE place that decides it: every route that returns data from an uploaded file
 * goes through here. ALWAYS limited to the user's own organization: a user in no organization (or a suspended one) sees
 * nothing. A platform superadmin sees nothing either until they open ONE organization (header X-View-Org, see
 * auth.middleware.js); the request then has that organization's id and the read-only analyst role, so two
 * organizations' data can never end up in one answer. Inside the organization:
 *
 *   admin    every analysis
 *   analyst  every analysis (read-only: what they may DO is limited by config/permissions.js)
 *   auditor  only the files they uploaded themselves, never an admin's or another auditor's
 */
function jobFilter(req) {
  if (!req.orgId) return null; // nothing visible
  const f = { orgId: req.orgId };
  if (!can(req.userRole, "jobs:viewAll")) f.userId = req.userId;
  return f;
}

/** visibleJobIds(req) → the jobIds the request may see (an empty list when none). Never null. */
async function visibleJobIds(req) {
  const f = jobFilter(req);
  if (!f) return [];
  return Job.distinct("jobId", f);
}

const jobScope = (ids) => ({ jobId: { $in: ids || [] } });

async function canSeeJob(req, jobId) {
  const f = jobFilter(req);
  if (!f || typeof jobId !== "string" || !jobId) return false;
  return !!(await Job.exists({ ...f, jobId }));
}

/**
 * router.param("jobId", guardJobParam): every route with a :jobId in its path answers 404 for an analysis the caller
 * may not see — the same answer as for one that doesn't exist, so other people's job ids can't even be confirmed. Param handlers run before the route's own middleware, so this signs the request in itself first
 * (authenticate skips the second call).
 */
function guardJobParam(req, res, next, jobId) {
  const { authenticate } = require("../middleware/auth.middleware"); // lazy: avoids a require cycle
  authenticate(req, res, async () => {
    try {
      if (await canSeeJob(req, String(jobId))) return next();
      return res.status(404).json({ error: "Job not found" });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  });
}

module.exports = { visibleJobIds, jobScope, canSeeJob, jobFilter, guardJobParam };
