/**
 * Role → permission matrix (FR-17). The ONE place that decides who may do what.
 *
 * Every account belongs to one organization with one role there, and only ever sees that organization's data:
 *
 *   admin    — everything inside the organization: analyses, reports, exports and the Admin panel
 *              (the organization's users & roles, its logs and audit trail, its queue).
 *   auditor  — sees only their OWN uploads and works their cases: uploads files for analysis, generates the sealed PDF
 *              report and exports raw data. No administration.
 *   analyst  — read-only, over every admin and auditor upload: dashboards, results, network graph, model performance,
 *              the case queue and account profiles, and can verify a report's integrity. Cannot upload, generate
 *              reports or download raw transaction data.
 *
 * On top of that an account can be a platform SUPERADMIN ("superadmin" below). The superadmin manages organizations
 * (create, rename, suspend, their members) and the things every organization shares: the AI model settings and the
 * whole-database backups. They can also open one organization at a time and look at its work with the analyst's
 * read-only permissions plus its PDF reports (auth.middleware.js, X-View-Org); every such visit is written to the platform audit trail.
 *
 * The frontend mirrors this table (frontend/src/utils/permissions.js) only to hide
 * buttons; the backend checks below are what actually enforce it.
 */
const PERMISSIONS = {
  "results:view": ["admin", "auditor", "analyst"], // dashboard, analysis, graph, performance
  "report:verify": ["admin", "auditor", "analyst"],
  "analysis:upload": ["admin", "auditor"],
  "report:generate": ["admin", "auditor", "superadmin"], // superadmin: of the organization they have opened
  "data:export": ["admin", "auditor"], // CSV/JSON of transactions, network edges, analytics
  "cases:view": ["admin", "auditor", "analyst"], // case queue, case details, account profiles
  "cases:work": ["admin", "auditor"], // take / assign / note / close cases, SAR drafts
  "jobs:viewAll": ["admin", "analyst"], // every upload of the organization; an auditor sees only their own (services/jobScope.js)
  "admin:users": ["admin"], // the organization's own users
  "currency:manage": ["admin"], // the organization's base currency and conversion rates
  "triage:manage": ["admin"], // the organization's alert triage settings and suppressions
  "admin:logs": ["admin"], // the organization's job log and audit trail
  "admin:queue": ["admin", "superadmin"], // admins see their organization's jobs in it, the superadmin all
  "org:model": ["admin"], // the organization's own alert threshold, costs and model weights
  "admin:models": ["admin", "superadmin"], // view the AI model settings
  "admin:modelsEdit": ["superadmin"], // the platform's threshold and weights, for organizations without their own
  "admin:backups": ["superadmin"], // backups hold every organization's data
  "platform:orgs": ["superadmin"], // organizations, their members, platform superadmins
};

// Unknown / missing role = least privilege.
const LEAST_PRIVILEGED_ROLE = "analyst";
const ORG_ROLES = ["admin", "auditor", "analyst"];

/** can(role, permission) — role is an organization role, or "superadmin" for the platform permissions. */
const can = (role, permission) =>
  (PERMISSIONS[permission] || []).includes(role);

/** What the signed-in request may do: its organization role plus, for a superadmin, the platform permissions. */
const canReq = (req, permission) =>
  can(req.userRole, permission) || (!!req.isSuperadmin && can("superadmin", permission));

const permissionsFor = (role, isSuperadmin = false) =>
  Object.keys(PERMISSIONS).filter((p) => can(role, p) || (isSuperadmin && can("superadmin", p)));

const ROLE_LABELS = {
  admin: "Full access inside the organization: analyses, reports, exports and its administration.",
  auditor: "Can upload files and work on, report and export their own analyses.",
  analyst: "View-only access to every analysis of the organization: results, graphs, cases and report verification.",
  superadmin: "Manages organizations, their admins, the AI model settings and backups, and can view each organization's work (read-only).",
};

/** Express middleware: 403 unless the request holds the permission. Use after authenticate. */
const requirePermission = (permission) => (req, res, next) => {
  if (!PERMISSIONS[permission]) {
    // a typo here must never silently allow access
    return res.status(500).json({ error: `Unknown permission "${permission}"` });
  }
  if (!canReq(req, permission)) {
    if (!req.orgId && !req.isSuperadmin) {
      return res.status(403).json({
        error: req.orgStatus === "suspended"
          ? "Your organization is suspended. Contact the platform administrator."
          : "Your account is not part of an organization yet. Ask your organization's admin to add you.",
        permission,
        code: req.orgStatus === "suspended" ? "ORG_SUSPENDED" : "NO_ORGANIZATION",
      });
    }
    return res.status(403).json({
      error: `Your role (${req.userRole || (req.isSuperadmin ? "superadmin" : "none")}) is not allowed to do this`,
      permission,
    });
  }
  next();
};

module.exports = {
  PERMISSIONS,
  LEAST_PRIVILEGED_ROLE,
  ORG_ROLES,
  ROLE_LABELS,
  can,
  canReq,
  permissionsFor,
  requirePermission,
};
