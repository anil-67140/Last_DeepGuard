/**
 * Platform console (superadmin only): organizations, their members, accounts waiting for an organization, and the
 * list of platform superadmins.
 *
 *   GET    /api/platform/organizations                         every organization with member / analysis counts
 *   POST   /api/platform/organizations                         { name, admin: { email, password? } }
 *   PATCH  /api/platform/organizations/:orgId                  { name?, status?: active | suspended }
 *   DELETE /api/platform/organizations/:orgId                  only when it has no analyses
 *   GET    /api/platform/organizations/:orgId/members
 *   POST   /api/platform/organizations/:orgId/members          { email, password?, role }
 *   PATCH  /api/platform/organizations/:orgId/members/:userId  { role }
 *   DELETE /api/platform/organizations/:orgId/members/:userId  takes the account out of the organization (kept)
 *   GET    /api/platform/organizations/:orgId/activity         who did what there: people, files with results, actions
 *   GET    /api/platform/unassigned                            accounts in no organization
 *   GET    /api/platform/superadmins
 *   POST   /api/platform/superadmins                           { email }
 *   DELETE /api/platform/superadmins/:email
 *   GET    /api/platform/audit                                 platform actions (organization changes, …)
 *
 * Each answer about files or people is about ONE organization. To open its results the superadmin's browser sends the
 * header X-View-Org: <orgId> to the normal routes (middleware/auth.middleware.js), which makes them read-only.
 */
const router = require("express").Router();
const { authenticate } = require("../middleware/auth.middleware");
const { requirePermission } = require("../config/permissions");
const orgs = require("../services/org.service");
const { orgActivity } = require("../services/orgActivity.service");
const AuditLog = require("../models/AuditLog.model");

const guard = [authenticate, requirePermission("platform:orgs")];
const sendErr = (res, err) => res.status(err.status || 500).json({ error: err.message, code: err.code });
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (err) {
    sendErr(res, err);
  }
};
const actor = (req) => ({ id: req.userId, email: req.user?.email });

router.get("/organizations", guard, wrap(async (req, res) => res.json(await orgs.listOrganizations())));

router.post(
  "/organizations",
  guard,
  wrap(async (req, res) => {
    const { name, admin } = req.body || {};
    if (!admin?.email) return res.status(400).json({ error: "Give the email of the organization's first admin" });
    res.status(201).json(await orgs.createOrganization({ name, admin }, actor(req)));
  }),
);

router.patch(
  "/organizations/:orgId",
  guard,
  wrap(async (req, res) => {
    const { name, status } = req.body || {};
    res.json(await orgs.updateOrganization(String(req.params.orgId), { name, status }));
  }),
);

router.delete("/organizations/:orgId", guard, wrap(async (req, res) => res.json(await orgs.deleteOrganization(String(req.params.orgId)))));

router.get(
  "/organizations/:orgId/members",
  guard,
  wrap(async (req, res) => res.json(await orgs.listMembers(String(req.params.orgId)))),
);

router.post(
  "/organizations/:orgId/members",
  guard,
  wrap(async (req, res) => {
    const { email, password, role } = req.body || {};
    res.status(201).json(await orgs.addMember(String(req.params.orgId), { email, password, role }));
  }),
);

router.patch(
  "/organizations/:orgId/members/:userId",
  guard,
  wrap(async (req, res) => res.json(await orgs.setMemberRole(String(req.params.orgId), req.params.userId, req.body?.role))),
);

router.delete(
  "/organizations/:orgId/members/:userId",
  guard,
  wrap(async (req, res) => res.json(await orgs.removeMember(String(req.params.orgId), req.params.userId, { deleteAccount: false }))),
);

router.get(
  "/organizations/:orgId/activity",
  guard,
  wrap(async (req, res) => {
    const orgId = String(req.params.orgId);
    const org = await orgs.viewOrganization(orgId, { ...actor(req), ip: req.ip });
    if (!org) return res.status(404).json({ error: "Organization not found" });
    res.json(await orgActivity(org));
  }),
);

router.get("/unassigned", guard, wrap(async (req, res) => res.json(await orgs.unassignedAccounts())));

router.get("/superadmins", guard, wrap(async (req, res) => res.json(await orgs.listSuperadmins())));
router.post("/superadmins", guard, wrap(async (req, res) => res.status(201).json(await orgs.setSuperadmin(req.body?.email, true, req.userId))));
router.delete("/superadmins/:email", guard, wrap(async (req, res) => res.json(await orgs.setSuperadmin(req.params.email, false, req.userId))));

router.get(
  "/audit",
  guard,
  wrap(async (req, res) => {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
    const entries = await AuditLog.find({ action: /^(org_|platform_)/ }).sort({ at: -1 }).limit(limit).lean();
    res.json({ entries });
  }),
);

module.exports = router;
