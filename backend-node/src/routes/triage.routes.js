const router = require("express").Router();
const { authenticate, requirePermission } = require("../middleware/auth.middleware");
const triage = require("../services/triage.service");
const Suppression = require("../models/Suppression.model");
const { RULES, TriageError } = require("../config/triage");

/**
 * Alert triage settings of the caller's organization.
 *
 *   GET    /api/triage/settings              current settings + rule descriptions          (every role)
 *   PUT    /api/triage/settings              change capacity / escalation cut-off / rules  (admin)
 *   POST   /api/triage/reapply               re-run rules + priorities on all analyses     (admin)
 *   GET    /api/triage/reapply               progress of that run                          (admin)
 *   GET    /api/triage/suppressions          active and expired suppressions               (every role)
 *   POST   /api/triage/suppressions          add one { account, toAccount?, reason, days } (admin)
 *   DELETE /api/triage/suppressions/:id      remove one                                    (admin)
 *
 * Every change is written to the organization's audit log (middleware/audit.middleware.js).
 */
const view = requirePermission("cases:view");
const manage = requirePermission("triage:manage");
const fail = (res, err) => res.status(err.status || 500).json({ error: err.status ? err.message : `Triage: ${err.message}` });
const str = (v, n = 64) => (typeof v === "string" ? v.trim().slice(0, n) : "");

router.get("/settings", authenticate, view, async (req, res) => {
  try {
    res.json({ settings: await triage.getSettings(req.orgId), rules: RULES });
  } catch (err) {
    fail(res, err);
  }
});

router.put("/settings", authenticate, manage, async (req, res) => {
  try {
    const { reason, ...update } = req.body || {};
    if (str(reason, 500).length < 5) throw new TriageError("Write why the settings change (at least 5 characters) — it goes to the audit log");
    res.json({ settings: await triage.saveSettings(req.orgId, update) });
  } catch (err) {
    fail(res, err);
  }
});

router.post("/reapply", authenticate, manage, async (req, res) => {
  try {
    res.status(202).json(await triage.reapply(req.orgId));
  } catch (err) {
    fail(res, err);
  }
});
router.get("/reapply", authenticate, manage, (req, res) => res.json(triage.reapplyStatus(req.orgId)));

router.get("/suppressions", authenticate, view, async (req, res) => {
  try {
    const rows = await Suppression.find({ orgId: req.orgId }).sort({ expiresAt: -1 }).limit(500).lean();
    const now = Date.now();
    res.json(rows.map((r) => ({ ...r, id: String(r._id), _id: undefined, active: new Date(r.expiresAt).getTime() > now })));
  } catch (err) {
    fail(res, err);
  }
});

router.post("/suppressions", authenticate, manage, async (req, res) => {
  try {
    const account = str(req.body?.account);
    const toAccount = str(req.body?.toAccount) || null;
    const reason = str(req.body?.reason, 500);
    const days = Number(req.body?.days ?? 30);
    if (!account) throw new TriageError("account is required");
    if (reason.length < 5) throw new TriageError("Write why these alerts are legitimate (at least 5 characters)");
    if (!Number.isInteger(days) || days < 1 || days > 180) throw new TriageError("days must be a whole number from 1 to 180");
    const s = await Suppression.create({
      orgId: req.orgId,
      account,
      toAccount,
      reason,
      expiresAt: new Date(Date.now() + days * 86400000),
      createdBy: { id: req.user.id, email: req.user.email },
    });
    res.status(201).json({ ...s.toObject(), id: String(s._id), active: true });
  } catch (err) {
    fail(res, err);
  }
});

router.delete("/suppressions/:id", authenticate, manage, async (req, res) => {
  try {
    if (!/^[a-f0-9]{24}$/.test(req.params.id)) return res.status(404).json({ error: "Suppression not found" });
    const r = await Suppression.deleteOne({ _id: req.params.id, orgId: req.orgId }); // only this organization's
    if (!r.deletedCount) return res.status(404).json({ error: "Suppression not found" });
    res.json({ removed: true });
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;
