import { useSelector } from "react-redux";

/**
 * Mirror of backend-node/src/config/permissions.js — keep the two in sync.
 * This only decides which buttons/pages to SHOW; the backend enforces every rule.
 *
 * role is the account's role in its organization (admin | auditor | analyst), or null when it is in no organization.
 * "superadmin" in a list means the platform superadmin (a flag on the account, on top of any organization role).
 */
export const PERMISSIONS = {
  "results:view": ["admin", "auditor", "analyst"],
  "report:verify": ["admin", "auditor", "analyst"],
  "analysis:upload": ["admin", "auditor"],
  "report:generate": ["admin", "auditor", "superadmin"],
  "data:export": ["admin", "auditor"],
  "cases:view": ["admin", "auditor", "analyst"], // case queue, case details, account profiles
  "cases:work": ["admin", "auditor"], // take / assign / note / close cases, SAR drafts
  "jobs:viewAll": ["admin", "analyst"], // auditors see only their own uploads
  "admin:users": ["admin"],
  "currency:manage": ["admin"], // base currency and conversion rates of the organization
  "triage:manage": ["admin"], // triage settings and suppressions of the organization
  "admin:logs": ["admin"],
  "admin:queue": ["admin", "superadmin"],
  "org:model": ["admin"], // the organization's own alert threshold, costs and model weights
  "admin:models": ["admin", "superadmin"],
  "admin:modelsEdit": ["superadmin"],
  "admin:backups": ["superadmin"],
  "platform:orgs": ["superadmin"],
};

export const ROLE_LABELS = {
  admin: "Full access inside your organization: analyses, reports, exports and its administration.",
  auditor: "Can upload files and work on, report and export their own analyses.",
  analyst: "View-only access to every analysis of your organization: results, graphs, cases and report verification.",
  superadmin: "Manages organizations, their admins, the AI model settings and backups, and can view each organization's work (read-only).",
};

/** can(role, permission, superadmin?) */
export const can = (role, permission, superadmin = false) =>
  (PERMISSIONS[permission] || []).includes(role) ||
  (!!superadmin && (PERMISSIONS[permission] || []).includes("superadmin"));

/** can for the signed-in account (redux auth state) */
export const canAuth = (auth, permission) => can(auth?.role, permission, auth?.superadmin);

/** const canExport = useCan("data:export") */
export const useCan = (permission) => useSelector((s) => canAuth(s.auth, permission));
