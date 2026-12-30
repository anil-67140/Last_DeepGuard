const AuditLog = require("../models/AuditLog.model");
const router = require("express").Router();
const axios = require("axios");
const {
  authenticate,
  requireAdmin,
  supabase,
  upsertProfile,
  invalidateRoleCache,
  VALID_ROLES,
} = require("../middleware/auth.middleware");
const Job = require("../models/Job.model");
const Transaction = require("../models/Transaction.model");
const { engineGet } = require("../services/engineInfo");
const overviewCache = require("../services/overviewCache");
const { withUploaders } = require("../services/uploaders");
const { describeActions } = require("../services/auditView");

const AI_ENGINE_URL = process.env.AI_ENGINE_URL || "http://127.0.0.1:8000";

const orgs = require("../services/org.service");
const { requirePermission } = require("../config/permissions");
const { getOwnModel, setOwnThreshold, setOwnWeights, withOwnModel } = require("../services/orgModel.service");
const sendErr = (res, err) => res.status(err.status || 500).json({ error: err.message, code: err.code });

// Everything under /api/admin is about the admin's OWN organization (users, jobs, logs, audit trail, queue), except
// the parts every organization shares — AI model settings and whole-database backups — which the platform
// superadmin manages (see config/permissions.js).

// The organization's jobs
router.get("/jobs", authenticate, requireAdmin, async (req, res) => {
  try {
    // -summary: the pre-computed dashboard roll-up is not needed in this list
    const jobs = await Job.find({ orgId: req.orgId })
      .select("-summary")
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    res.json(await withUploaders(jobs));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Organization stats
router.get("/stats", authenticate, requireAdmin, async (req, res) => {
  try {
    // Summed from the Job collection (one small document per file) instead of scanning transactions; cached 30 s.
    const key = `admin:stats:${req.orgId}`;
    const cached = overviewCache.get(key);
    if (cached) return res.json(cached);
    const [totalJobs, sums] = await Promise.all([
      Job.countDocuments({ orgId: req.orgId }),
      Job.aggregate([
        { $match: { orgId: req.orgId, status: "completed" } },
        {
          $group: {
            _id: null,
            tx: { $sum: "$totalTransactions" },
            fraud: { $sum: "$flaggedCount" },
          },
        },
      ]),
    ]);
    const payload = {
      totalJobs,
      totalTransactions: sums[0]?.tx || 0,
      totalFraud: sums[0]?.fraud || 0,
      organization: req.orgName,
    };
    overviewCache.set(key, payload);
    res.json(payload);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FR-13: Manage Users (the organization's own) ──
// Accounts sign in through Supabase Auth; organization and role live in MongoDB (services/org.service.js) and the role
// is mirrored into Supabase's profiles table. Requires SUPABASE_SERVICE_KEY to be a *service_role* key.
router.get("/users", authenticate, requirePermission("admin:users"), async (req, res) => {
  try {
    res.json(await orgs.listMembers(req.orgId));
  } catch (err) {
    sendErr(res, err);
  }
});

// Add a user to the organization: creates the account, or attaches an existing account that is in no organization.
router.post("/users", authenticate, requirePermission("admin:users"), async (req, res) => {
  try {
    const { email, password, role = "auditor" } = req.body || {};
    const user = await orgs.addMember(req.orgId, { email, password, role }, { asOrgAdmin: !req.isSuperadmin });
    res.status(201).json(user);
  } catch (err) {
    sendErr(res, err);
  }
});

// Change a member's role (admin | auditor | analyst)
router.patch("/users/:userId/role", authenticate, requirePermission("admin:users"), async (req, res) => {
  try {
    res.json(await orgs.setMemberRole(req.orgId, req.params.userId, req.body?.role, req.userId, { asOrgAdmin: !req.isSuperadmin }));
  } catch (err) {
    sendErr(res, err);
  }
});

// Remove a member's account (only members of the admin's own organization)
router.delete("/users/:userId", authenticate, requirePermission("admin:users"), async (req, res) => {
  try {
    if (req.params.userId === req.userId) return res.status(400).json({ error: "Cannot delete your own account" });
    const r = await orgs.removeMember(req.orgId, req.params.userId, { deleteAccount: true, actorId: req.userId, asOrgAdmin: !req.isSuperadmin });
    res.json({ message: r.accountDeleted ? "User removed" : "User removed from the organization", ...r });
  } catch (err) {
    sendErr(res, err);
  }
});

// ── FR-15: View System Logs (Admin) — full audit trail of jobs/uploads ──
router.get("/logs", authenticate, requirePermission("admin:logs"), async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 50, 1),
      200,
    );
    const status =
      typeof req.query.status === "string" ? req.query.status : undefined;
    const query = { orgId: req.orgId };
    if (status) query.status = status;

    const [logs, total] = await Promise.all([
      Job.find(query)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(parseInt(limit))
        .select(
          "jobId userId originalName status progress totalTransactions flaggedCount errorMessage processingTimeMs timings createdAt completedAt",
        )
        .lean(),
      Job.countDocuments(query),
    ]);

    res.json({ logs, total, page: parseInt(page), limit: parseInt(limit) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FR-15: security audit trail (logins, uploads, reports, admin actions) — read-only ──
router.get("/audit", authenticate, requirePermission("admin:logs"), async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.min(
      Math.max(parseInt(req.query.limit, 10) || 50, 1),
      200,
    );
    const query = { orgId: req.orgId };
    if (typeof req.query.action === "string" && req.query.action)
      query.action = req.query.action;
    if (typeof req.query.userId === "string" && req.query.userId)
      query.userId = req.query.userId;
    if (typeof req.query.email === "string" && req.query.email) query.email = req.query.email;
    // from / to: whole days, both included
    const day = (v, add = 0) => (/^\d{4}-\d{2}-\d{2}$/.test(v || "") ? new Date(Date.parse(`${v}T00:00:00.000Z`) + add) : null);
    const [from, to] = [day(req.query.from), day(req.query.to, 86400000)];
    if (from && !Number.isNaN(+from)) query.at = { $gte: from };
    if (to && !Number.isNaN(+to)) query.at = { ...query.at, $lt: to };
    const [entries, total] = await Promise.all([
      AuditLog.find(query)
        .sort({ at: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      AuditLog.countDocuments(query),
    ]);
    const info = await describeActions(req.orgId, entries); // file, transaction, person and change in readable form
    res.json({ entries: entries.map((e, i) => ({ ...e, info: info[i] })), total, page, limit });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// what the audit log can be filtered by: the people and actions that occur in it
router.get("/audit/filters", authenticate, requirePermission("admin:logs"), async (req, res) => {
  try {
    const [emails, actions] = await Promise.all(["email", "action"].map((k) => AuditLog.distinct(k, { orgId: req.orgId })));
    res.json({ emails: emails.filter(Boolean).sort(), actions: actions.filter(Boolean).sort() });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FR-14: Manage AI Models (Admin) ──
// The AI Engine itself has no auth (matching the rest of that service), so
// requireAdmin here is what actually protects these routes end-to-end.
router.get("/model-config", authenticate, requirePermission("admin:models"), async (req, res) => {
  try {
    const { data } = await axios.get(`${AI_ENGINE_URL}/models/config`, {
      timeout: 10000,
    });
    // members (and a superadmin viewing an organization) see that organization's settings, a superadmin the platform's
    if (req.orgId) return res.json(withOwnModel(data, await getOwnModel(req.orgId)));
    res.json({ ...data, scope: "platform" });
  } catch (err) {
    res.status(502).json({ error: "AI Engine unreachable: " + err.message });
  }
});

// The organization's own settings; { use_platform: true } goes back to the platform's.
const saveOwn = (save) => async (req, res) => {
  try {
    const own = await save(req.orgId, req.body, req.user?.email);
    const { data } = await axios.get(`${AI_ENGINE_URL}/models/config`, { timeout: 10000 });
    res.json(withOwnModel(data, own));
  } catch (err) {
    if (err.status && !err.isAxiosError) return sendErr(res, err);
    res.status(502).json({ error: "Saved, but the AI Engine is unreachable: " + err.message });
  }
};
router.patch("/threshold", authenticate, requirePermission("org:model"), saveOwn(setOwnThreshold)); // { ensemble_threshold, threshold_costs? }
router.patch("/weights", authenticate, requirePermission("org:model"), saveOwn(setOwnWeights)); // { ensemble_weights }

// The platform's threshold and weights: they apply to organizations that have not set their own
// Model-risk governance: the threshold and weights are used by many organizations, so a change needs a
// written reason. Reason, old and new values go to the audit log; GET /model-config/history lists them.
router.patch("/model-config", authenticate, requirePermission("admin:modelsEdit"), async (req, res) => {
  try {
    const { reason, ...change } = req.body || {};
    if (typeof reason !== "string" || reason.trim().length < 10)
      return res.status(400).json({ error: "Write why the model settings change (at least 10 characters) — it is kept in the change history" });
    const before = await axios.get(`${AI_ENGINE_URL}/models/config`, { timeout: 10000 }).then((r) => r.data).catch(() => null);
    const { data } = await axios.patch(
      `${AI_ENGINE_URL}/models/config`,
      change,
      { timeout: 10000 },
    );
    res.locals.auditDetails = {
      reason: reason.trim().slice(0, 1000),
      before: before && { ensemble_threshold: before.ensemble_threshold, ensemble_weights: before.ensemble_weights },
      after: { ensemble_threshold: data.ensemble_threshold, ensemble_weights: data.ensemble_weights },
    };
    res.json(data);
  } catch (err) {
    const status = err.response?.status || 502;
    res
      .status(status)
      .json({ error: err.response?.data?.detail || err.message });
  }
});

router.get("/model-config/history", authenticate, requirePermission("admin:models"), async (req, res) => {
  try {
    const rows = await AuditLog.find({ action: "model_config_changed", statusCode: { $lt: 400 } })
      .sort({ at: -1 })
      .limit(50)
      .lean();
    res.json(
      rows.map((r) => ({
        at: r.at,
        by: r.email,
        reason: r.details?.change?.reason || r.details?.body?.reason || null,
        before: r.details?.change?.before || null,
        after: r.details?.change?.after || null,
      })),
    );
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FR-18: Queue status (Admin) ──
router.get("/queue/status", authenticate, requirePermission("admin:queue"), async (req, res) => {
  try {
    const { getQueueStatus } = require("../controllers/upload.controller");
    // the superadmin without an organization sees the whole queue; everyone else their organization's jobs
    res.json(await getQueueStatus(req.orgId && !(req.isSuperadmin && req.query.all === "true") ? req.orgId : null));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FR-20: Data Backup & Recovery (Admin) ──
router.get("/backups", authenticate, requirePermission("admin:backups"), (req, res) => {
  try {
    res.json(req.app.get("backupService").listBackups());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Live progress of the current / last backup or restore (the UI polls this while one runs).
router.get("/backups/status", authenticate, requirePermission("admin:backups"), (req, res) => {
  res.json(req.app.get("backupService").getState());
});

// Backups and restores run in the BACKGROUND: a large database takes longer than any sensible HTTP timeout, so the
// request returns 202 at once and the UI follows /backups/status. Pass ?wait=true to block until it finishes (scripts).
function startInBackground(req, res, fn, label) {
  const svc = req.app.get("backupService");
  if (svc.isRunning()) {
    const st = svc.getState();
    return res.status(409).json({ error: st.op === "restore" ? "A restore is already running" : "A backup is already running", state: st });
  }
  const p = fn(svc);
  if (req.query.wait === "true") {
    return p.then((r) => res.status(201).json(r)).catch((err) => res.status(err.status || 500).json({ error: err.message }));
  }
  // validation errors (bad name, missing file) surface synchronously-ish: give them a moment before answering 202
  let answered = false;
  p.catch((err) => {
    console.error(`❌ ${label} failed: ${err.message}`);
    if (!answered) { answered = true; res.status(err.status || 500).json({ error: err.message }); }
  });
  setImmediate(() => {
    if (answered) return;
    answered = true;
    res.status(202).json({ started: true, state: svc.getState() });
  });
}

router.post("/backups/run", authenticate, requirePermission("admin:backups"), (req, res) =>
  startInBackground(req, res, (svc) => svc.runBackup(), "Backup"),
);

router.get(
  "/backups/:name/download",
  authenticate,
  requirePermission("admin:backups"),
  (req, res) => {
    try {
      const svc = req.app.get("backupService");
      svc
        .verifyBackup(req.params.name)
        .then(() =>
          res.download(svc.getBackupPath(req.params.name), req.params.name),
        )
        .catch((err) =>
          res.status(err.status || 500).json({ error: err.message }),
        );
    } catch (err) {
      res.status(err.status || 500).json({ error: err.message });
    }
  },
);

router.post(
  "/backups/:name/restore",
  authenticate,
  requirePermission("admin:backups"),
  (req, res) =>
    startInBackground(req, res, (svc) => svc.restoreBackup(req.params.name), "Restore"),
);

router.delete("/backups/:name", authenticate, requirePermission("admin:backups"), (req, res) => {
  try {
    req.app.get("backupService").deleteBackup(req.params.name);
    res.json({ message: "Backup deleted" });
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

// ── GNN status (Admin) — proxies the AI Engine's own diagnostic endpoint ──
router.get("/gnn/status", authenticate, requirePermission("admin:models"), async (req, res) => {
  try {
    // cached + stale-on-error: stays answerable while the engine is busy scoring a file
    const data = await engineGet("/models/gnn/status", { timeoutMs: 10000 });
    res.json(data);
  } catch (err) {
    res.status(502).json({ error: "AI Engine unreachable: " + err.message });
  }
});

module.exports = router;
