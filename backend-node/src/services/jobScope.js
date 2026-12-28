const Job = require("../models/Job.model");
const { can } = require("../config/permissions");

/**
 * Which analyses a request may see. ALWAYS limited to the user's own organization: a user in no organization (or a
 * suspended one) sees nothing, and the platform superadmin sees no organization's data through this route.
 *
 * Inside the organization the earlier rule still applies: with SHARED_HISTORY (default on) everyone in the organization
 * sees all of its analyses; with SHARED_HISTORY=false a user sees only the files they uploaded, and the organization's
 * admins (jobs:viewAll) still see all of the organization's analyses.
 */
function jobFilter(req) {
  if (!req.orgId) return null; // nothing visible
  const f = { orgId: req.orgId };
  if (process.env.SHARED_HISTORY === "false" && !can(req.userRole, "jobs:viewAll")) f.userId = req.userId;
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
 * router.param("jobId", guardJobParam): every route with a :jobId in its path answers 404 for an analysis outside the
 * caller's organization — the same answer as for one that doesn't exist, so other organizations' job ids can't even be
 * confirmed. Param handlers run before the route's own middleware, so this signs the request in itself first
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
