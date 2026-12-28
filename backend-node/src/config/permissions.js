/**
 * Role → permission matrix (FR-17). The ONE place that decides who may do what.
 *
 *   admin    — everything: analyses, reports, exports and the whole Admin panel
 *              (users & roles, model settings, logs, audit trail, backups, queue).
 *   auditor  — sees only their OWN uploads and works their cases: uploads files for analysis, generates the sealed PDF
 *              report and exports raw data. No administration.
 *   analyst  — read-only, over every admin and auditor upload: dashboards, results, network graph, model performance,
 *              the case queue and account profiles, and can verify a report's integrity. Cannot upload, generate
 *              reports or download raw transaction data.
 *
 * The frontend mirrors this table (frontend/src/utils/permissions.js) only to hide
 * buttons; the backend checks below are what actually enforce it.
 */
const PERMISSIONS = {
  "results:view": ["admin", "auditor", "analyst"], // dashboard, analysis, graph, performance
  "report:verify": ["admin", "auditor", "analyst"],
  "analysis:upload": ["admin", "auditor"],
  "report:generate": ["admin", "auditor"],
  "data:export": ["admin", "auditor"], // CSV/JSON of transactions, network edges, analytics
  "cases:view": ["admin", "auditor", "analyst"], // case queue, case details, account profiles
  "cases:work": ["admin", "auditor"], // take / assign / note / close cases, SAR drafts
  "jobs:viewAll": ["admin", "analyst"], // every upload; everyone else sees only their own (services/jobScope.js)
  "admin:users": ["admin"],
  "admin:models": ["admin"],
  "admin:logs": ["admin"],
  "admin:backups": ["admin"],
};

// Unknown / missing role = least privilege.
const LEAST_PRIVILEGED_ROLE = "analyst";

const can = (role, permission) =>
  (PERMISSIONS[permission] || []).includes(role);

const permissionsFor = (role) =>
  Object.keys(PERMISSIONS).filter((p) => can(role, p));

const ROLE_LABELS = {
  admin: "Full access: analyses, reports, exports and administration.",
  auditor: "Can upload files and work on, report and export their own analyses.",
  analyst: "View-only access to every analysis: results, graphs, cases and report verification.",
};

/** Express middleware: 403 unless req.userRole holds the permission. Use after authenticate. */
const requirePermission = (permission) => (req, res, next) => {
  if (!PERMISSIONS[permission]) {
    // a typo here must never silently allow access
    return res.status(500).json({ error: `Unknown permission "${permission}"` });
  }
  if (!can(req.userRole, permission)) {
    return res.status(403).json({
      error: `Your role (${req.userRole || "none"}) is not allowed to do this`,
      permission,
    });
  }
  next();
};

module.exports = {
  PERMISSIONS,
  LEAST_PRIVILEGED_ROLE,
  ROLE_LABELS,
  can,
  permissionsFor,
  requirePermission,
};
