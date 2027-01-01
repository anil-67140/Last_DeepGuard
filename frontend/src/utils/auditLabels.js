import { scoreText } from "./costThreshold";

/** Readable names of the recorded actions (backend-node/src/middleware/audit.middleware.js). */
export const ACTIONS = {
  login: "Signed in",
  login_failed: "Failed sign-in",
  register: "Registered",
  file_upload: "Uploaded a file",
  report_generated: "Made a PDF report",
  report_verified: "Verified a report",
  data_exported: "Exported data",
  user_created: "Added a user",
  user_role_changed: "Changed a user's role",
  user_deleted: "Removed a user",
  case_updated: "Updated a case",
  case_bulk_updated: "Updated several cases",
  sar_drafted: "Drafted a SAR",
  labels_exported: "Exported case decisions",
  threshold_changed: "Changed the alert threshold",
  weights_changed: "Changed the model weights",
  model_config_changed: "Changed the platform's model settings",
  triage_settings_changed: "Changed the alert triage settings",
  currency_settings_changed: "Changed the currency settings",
  triage_reapplied: "Re-applied the alert triage",
  suppression_added: "Suppressed an account's alerts",
  suppression_removed: "Removed a suppression",
  backup_created: "Made a backup",
  backup_restored: "Restored a backup",
  backup_deleted: "Deleted a backup",
};
export const actionLabel = (a) => ACTIONS[a] || String(a || "").replace(/_/g, " ");

const weightsText = (w) =>
  w === "platform"
    ? "platform default"
    : w &&
      Object.entries(w)
        .filter(([, v]) => v > 0)
        .map(([k, v]) => `${k.replace(/_/g, " ")} ${Math.round(v * 100)}%`)
        .join(", ");

/** What exactly was done, from the backend's readable form of an audit row (services/auditView.js). */
export const actionDetails = (a) =>
  [
    a.file,
    a.transactionId && `transaction ${a.transactionId}`,
    a.count && `${a.count} ${a.count === 1 ? "alert" : "alerts"}`,
    a.account && `account ${a.account}`,
    a.person,
    a.change?.replace(/_/g, " "),
    a.threshold === "platform" ? "platform default" : a.threshold != null && `${scoreText(a.threshold * 100)} / 100`,
    weightsText(a.weights),
    a.reason && `“${a.reason}”`,
  ]
    .filter(Boolean)
    .join(" · ") || "—";
