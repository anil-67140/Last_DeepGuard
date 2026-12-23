import { useSelector } from "react-redux";

/**
 * Mirror of backend-node/src/config/permissions.js — keep the two in sync.
 * This only decides which buttons/pages to SHOW; the backend enforces every rule.
 */
export const PERMISSIONS = {
  "results:view": ["admin", "auditor", "analyst"],
  "report:verify": ["admin", "auditor", "analyst"],
  "analysis:upload": ["admin", "auditor"],
  "report:generate": ["admin", "auditor"],
  "data:export": ["admin", "auditor"],
  "cases:view": ["admin", "auditor", "analyst"], // case queue, case details, account profiles
  "cases:work": ["admin", "auditor"], // take / assign / note / close cases, SAR drafts
  "jobs:viewAll": ["admin"],
  "admin:users": ["admin"],
  "admin:models": ["admin"],
  "admin:logs": ["admin"],
  "admin:backups": ["admin"],
};

export const ROLE_LABELS = {
  admin: "Full access: analyses, reports, exports and administration.",
  auditor: "Can upload files, work cases, generate reports and export data.",
  analyst: "View-only access to results, graphs, cases and report verification.",
};

export const can = (role, permission) =>
  (PERMISSIONS[permission] || []).includes(role);

/** const canExport = useCan("data:export") */
export const useCan = (permission) =>
  useSelector((s) => can(s.auth.role, permission));
