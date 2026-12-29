/**
 * Organizations (multi-tenancy).
 *
 *  - resolveAccess(user)  → { role, orgId, orgName, orgStatus, superadmin } for a signed-in Supabase user
 *  - migrateLegacyData()  → one-time move of everything that existed before organizations into a "Default organization"
 *  - member / organization management used by the org Admin panel (/api/admin/users) and the platform console
 *    (/api/platform)
 *
 * Organizations and memberships live in MongoDB, so the Supabase project needs no schema change: Supabase keeps
 * doing sign-in, and the role is still mirrored into its `profiles` table for display.
 */
const crypto = require("crypto");
const Organization = require("../models/Organization.model");
const Membership = require("../models/Membership.model");
const Job = require("../models/Job.model");
const AuditLog = require("../models/AuditLog.model");
const { ORG_ROLES, LEAST_PRIVILEGED_ROLE } = require("../config/permissions");

const supa = () => require("../middleware/auth.middleware").supabase; // lazy: avoids a require cycle
const upsertProfileLazy = (...a) => require("../middleware/auth.middleware").upsertProfile(...a);

class OrgError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const normEmail = (e) => String(e || "").trim().toLowerCase();
const envSuperadmins = () =>
  new Set(String(process.env.SUPERADMIN_EMAILS || "").split(",").map(normEmail).filter(Boolean));
const isEnvSuperadmin = (email) => envSuperadmins().has(normEmail(email));

// ── access cache ─────────────────────────────────────────────────────────────
// The dashboard polls a lot; one Mongo lookup per request per user is avoided for 30 s. Every change made through
// this service clears the affected entries at once, so the delay only applies to edits made directly in the database.
const ACCESS_TTL_MS = 30 * 1000;
const accessCache = new Map(); // userId -> { value, expires }
const invalidateAccess = (userId) => (userId ? accessCache.delete(userId) : accessCache.clear());

// ── legacy migration ─────────────────────────────────────────────────────────
let migrating = null;
let legacyDone = false;

async function defaultOrg() {
  return Organization.findOne({ isDefault: true }).lean();
}

function slugify(name) {
  const base = String(name).toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "org";
  return base;
}

async function uniqueSlug(name) {
  const base = slugify(name);
  for (let i = 0; i < 50; i++) {
    const slug = i === 0 ? base : `${base}-${i + 1}`;
    if (!(await Organization.exists({ slug }))) return slug;
  }
  return `${base}-${crypto.randomBytes(3).toString("hex")}`;
}

async function readProfiles() {
  const { data, error } = await supa().from("profiles").select("id, email, role");
  if (error) throw error;
  return data || [];
}

/**
 * Everything created before organizations existed goes to ONE "Default organization", so nothing that worked before
 * stops working: all earlier analyses, cases and audit entries, and every account that already had a profile (with the
 * role it had). Runs at start-up and is safe to run again; users are moved only once (legacyMigratedAt), so people who
 * register later are NOT silently added to it — an admin adds them.
 */
async function migrateLegacyData() {
  if (migrating) return migrating;
  migrating = (async () => {
    let org = await defaultOrg();
    const orphanJobs = await Job.countDocuments({ orgId: null });
    let profiles = null;
    if (!org || !org.legacyMigratedAt) {
      try {
        profiles = await readProfiles();
      } catch (e) {
        console.warn(`⚠️  Organizations: could not read Supabase profiles yet (${e.message}); will retry on first sign-in.`);
      }
    }
    const knownIds = new Set((await Membership.find({}, { userId: 1 }).lean()).map((m) => m.userId));
    const toAdopt = (profiles || []).filter((p) => p.id && !knownIds.has(p.id));

    if (!org && (orphanJobs > 0 || toAdopt.length > 0)) {
      org = (
        await Organization.create({
          orgId: crypto.randomUUID(),
          name: process.env.DEFAULT_ORG_NAME || "Default organization",
          slug: await uniqueSlug(process.env.DEFAULT_ORG_NAME || "default"),
          isDefault: true,
          createdBy: { email: "system" },
        })
      ).toObject();
      console.log(`🏢 Created "${org.name}" for the data that existed before organizations`);
    }
    if (!org) {
      legacyDone = profiles !== null; // fresh install: nothing to move
      return;
    }
    if (orphanJobs > 0) {
      const r = await Job.updateMany({ orgId: null }, { $set: { orgId: org.orgId } });
      console.log(`🏢 Moved ${r.modifiedCount} earlier analyses into "${org.name}"`);
    }
    await AuditLog.updateMany({ orgId: { $exists: false } }, { $set: { orgId: org.orgId } });

    if (!org.legacyMigratedAt && profiles !== null) {
      if (toAdopt.length) {
        await Membership.bulkWrite(
          toAdopt.map((p) => ({
            updateOne: {
              filter: { userId: p.id },
              update: {
                $setOnInsert: {
                  userId: p.id,
                  email: normEmail(p.email),
                  orgId: org.orgId,
                  role: ORG_ROLES.includes(p.role) ? p.role : LEAST_PRIVILEGED_ROLE,
                  superadmin: false,
                },
              },
              upsert: true,
            },
          })),
        );
        console.log(`🏢 Moved ${toAdopt.length} existing account(s) into "${org.name}" with their current roles`);
      }
      await Organization.updateOne({ orgId: org.orgId }, { $set: { legacyMigratedAt: new Date() } });
    }
    legacyDone = profiles !== null || !!org.legacyMigratedAt;
    invalidateAccess();
  })().finally(() => {
    migrating = null;
  });
  return migrating;
}

// ── access resolution ────────────────────────────────────────────────────────
async function resolveAccess(user) {
  const hit = accessCache.get(user.id);
  if (hit && hit.expires > Date.now()) return hit.value;

  if (!legacyDone) await migrateLegacyData().catch((e) => console.warn("org migration:", e.message));

  let m = await Membership.findOne({ userId: user.id }).lean();
  if (!m) {
    // signed in for the first time and nobody added them anywhere: remember the account (it then shows up as
    // "waiting for an organization" in the platform console) without giving it any access
    m = await Membership.findOneAndUpdate(
      { userId: user.id },
      { $setOnInsert: { userId: user.id, email: normEmail(user.email), orgId: null, role: null, superadmin: false } },
      { upsert: true, new: true, lean: true },
    );
  } else if (user.email && m.email !== normEmail(user.email)) {
    await Membership.updateOne({ userId: user.id }, { $set: { email: normEmail(user.email) } });
  }

  const superadmin = !!m.superadmin || isEnvSuperadmin(user.email);
  let value = { role: null, orgId: null, orgName: null, orgSlug: null, orgStatus: null, superadmin };
  if (m.orgId) {
    const org = await Organization.findOne({ orgId: m.orgId }).lean();
    if (org) {
      value.orgName = org.name;
      value.orgSlug = org.slug;
      value.orgStatus = org.status;
      if (org.status === "active") {
        value.orgId = org.orgId;
        value.role = ORG_ROLES.includes(m.role) ? m.role : LEAST_PRIVILEGED_ROLE;
      }
    }
  }
  accessCache.set(user.id, { value, expires: Date.now() + ACCESS_TTL_MS });
  return value;
}

// ── a superadmin looking at one organization ─────────────────────────────────
const VIEW_LOG_MS = 30 * 60 * 1000;
const viewLogged = new Map(); // "userId:orgId" -> time of the last audit entry

/**
 * The organization a superadmin wants to look at (a suspended one too), or null. The caller must have checked that the
 * account is a superadmin. Every visit is written to the platform audit trail, at most once per 30 minutes.
 */
async function viewOrganization(orgId, viewer) {
  const org = await Organization.findOne({ orgId }).lean();
  if (!org) return null;
  const key = `${viewer.id}:${orgId}`;
  if (Date.now() - (viewLogged.get(key) || 0) > VIEW_LOG_MS) {
    viewLogged.set(key, Date.now());
    AuditLog.create({
      userId: viewer.id,
      email: viewer.email,
      role: "superadmin",
      orgId: null,
      action: "org_viewed",
      target: orgId,
      details: { organization: org.name },
      ip: viewer.ip,
    }).catch((e) => {
      viewLogged.delete(key);
      console.error("audit log write failed:", e.message);
    });
  }
  return org;
}

// ── Supabase account helpers ─────────────────────────────────────────────────
async function listAuthUsers() {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await supa().auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new OrgError(502, `Supabase: ${error.message}`);
    const users = data?.users || [];
    out.push(...users);
    if (users.length < 1000) break;
  }
  return out;
}

async function findAuthUserByEmail(email) {
  const e = normEmail(email);
  return (await listAuthUsers()).find((u) => normEmail(u.email) === e) || null;
}

const publicUser = (m, u) => ({
  id: m.userId,
  email: u?.email || m.email,
  role: m.role,
  superadmin: !!m.superadmin || isEnvSuperadmin(u?.email || m.email),
  orgId: m.orgId,
  createdAt: u?.created_at || m.createdAt,
  lastSignInAt: u?.last_sign_in_at || null,
  confirmed: u ? !!u.email_confirmed_at : null,
});

async function mirrorProfile(userId, email, role) {
  try {
    await upsertProfileLazy({ id: userId, email, role: role || LEAST_PRIVILEGED_ROLE });
  } catch (e) {
    console.warn(`⚠️  profiles mirror for ${email} failed: ${e.message}`);
  }
}

// ── members of one organization ──────────────────────────────────────────────
async function listMembers(orgId) {
  const [members, authUsers] = await Promise.all([Membership.find({ orgId }).lean(), listAuthUsers().catch(() => [])]);
  const byId = new Map(authUsers.map((u) => [u.id, u]));
  return members
    .map((m) => publicUser(m, byId.get(m.userId)))
    .sort((a, b) => String(a.email).localeCompare(String(b.email)));
}

async function getOrgOrThrow(orgId) {
  const org = await Organization.findOne({ orgId }).lean();
  if (!org) throw new OrgError(404, "Organization not found");
  return org;
}

/**
 * Add someone to an organization. An existing account that belongs to no organization is attached; otherwise a new
 * account is created (password required). An account can only belong to one organization.
 */
// An organization's admin may not add, re-role or remove a platform superadmin's account: only a superadmin does that
// (otherwise an organization admin could quietly change what the platform's own administrator lands on).
function assertNotSuperadminAccount(m, email, asOrgAdmin) {
  if (asOrgAdmin && (m?.superadmin || isEnvSuperadmin(email || m?.email)))
    throw new OrgError(403, "This account is a platform superadmin; only a superadmin can change its organization or role.", "SUPERADMIN_ACCOUNT");
}

async function addMember(orgId, { email, password, role = "auditor" }, { asOrgAdmin = false } = {}) {
  await getOrgOrThrow(orgId);
  email = normEmail(email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new OrgError(400, "A valid email is required");
  if (!ORG_ROLES.includes(role)) throw new OrgError(400, "role must be admin, auditor or analyst");

  let authUser = await findAuthUserByEmail(email);
  let created = false;
  if (authUser) {
    const m = await Membership.findOne({ userId: authUser.id }).lean();
    if (m?.orgId && m.orgId !== orgId) throw new OrgError(409, "This email already belongs to another organization", "OTHER_ORG");
    if (m?.orgId === orgId) throw new OrgError(409, "This person is already a member of the organization", "ALREADY_MEMBER");
    assertNotSuperadminAccount(m, email, asOrgAdmin);
  } else {
    assertNotSuperadminAccount(null, email, asOrgAdmin);
    if (!password || String(password).length < 6) throw new OrgError(400, "No account with this email yet: set a password of at least 6 characters");
    const { data, error } = await supa().auth.admin.createUser({
      email,
      password,
      email_confirm: true, // no confirmation email for accounts an admin creates
      user_metadata: { role },
    });
    if (error) throw new OrgError(400, error.message);
    authUser = data.user;
    created = true;
  }
  const m = await Membership.findOneAndUpdate(
    { userId: authUser.id },
    { $set: { email, orgId, role }, $setOnInsert: { userId: authUser.id, superadmin: false } },
    { upsert: true, new: true, lean: true },
  );
  await mirrorProfile(authUser.id, email, role);
  invalidateAccess(authUser.id);
  return { ...publicUser(m, authUser), created };
}

async function memberOrThrow(orgId, userId) {
  const m = await Membership.findOne({ userId: String(userId), orgId }).lean();
  if (!m) throw new OrgError(404, "User not found in this organization");
  return m;
}

async function assertKeepsAnAdmin(orgId, userId) {
  const admins = await Membership.countDocuments({ orgId, role: "admin", userId: { $ne: String(userId) } });
  if (admins === 0) throw new OrgError(400, "An organization needs at least one admin. Make someone else admin first.", "LAST_ADMIN");
}

async function setMemberRole(orgId, userId, role, actorId, { asOrgAdmin = false } = {}) {
  if (!ORG_ROLES.includes(role)) throw new OrgError(400, "role must be admin, auditor or analyst");
  const m = await memberOrThrow(orgId, userId);
  if (m.role === role) return publicUser(m);
  if (String(userId) !== String(actorId)) assertNotSuperadminAccount(m, m.email, asOrgAdmin);
  if (actorId && String(userId) === String(actorId) && role !== "admin")
    throw new OrgError(400, "You cannot remove your own admin role — ask another admin.");
  if (m.role === "admin") await assertKeepsAnAdmin(orgId, userId);
  const next = await Membership.findOneAndUpdate({ userId: m.userId }, { $set: { role } }, { new: true, lean: true });
  await mirrorProfile(m.userId, m.email, role);
  await supa().auth.admin.updateUserById(m.userId, { user_metadata: { role } }).catch(() => {}); // display only
  invalidateAccess(m.userId);
  return publicUser(next);
}

/**
 * Take someone out of an organization. deleteAccount=true also deletes the sign-in account (the organization admin's
 * "Remove user"); a platform superadmin's account is never deleted this way, only detached.
 */
async function removeMember(orgId, userId, { deleteAccount = false, actorId, asOrgAdmin = false } = {}) {
  const m = await memberOrThrow(orgId, userId);
  if (actorId && String(userId) === String(actorId)) throw new OrgError(400, "You cannot remove your own account");
  assertNotSuperadminAccount(m, m.email, asOrgAdmin);
  if (m.role === "admin") await assertKeepsAnAdmin(orgId, userId);
  const keepAccount = !deleteAccount || m.superadmin || isEnvSuperadmin(m.email);
  if (keepAccount) {
    await Membership.updateOne({ userId: m.userId }, { $set: { orgId: null, role: null } });
    await mirrorProfile(m.userId, m.email, LEAST_PRIVILEGED_ROLE);
  } else {
    const { error } = await supa().auth.admin.deleteUser(m.userId); // the profiles row goes with it (ON DELETE CASCADE)
    if (error) throw new OrgError(502, `Supabase: ${error.message}`);
    await Membership.deleteOne({ userId: m.userId });
  }
  invalidateAccess(m.userId);
  return { removed: true, accountDeleted: !keepAccount };
}

/** Which people of the organization may be handed a case (admins and auditors). */
async function caseWorkers(orgId) {
  const members = await Membership.find({ orgId, role: { $in: ["admin", "auditor"] } }, { userId: 1, email: 1, role: 1 }).lean();
  return members.filter((m) => m.email).map((m) => ({ id: m.userId, email: m.email, role: m.role }));
}

/** The role of a member who can work cases (admin / auditor), otherwise null. */
async function caseWorkerRole(orgId, userId) {
  const m = await Membership.findOne({ userId: String(userId), orgId }).lean();
  return m && ["admin", "auditor"].includes(m.role) ? m.role : null;
}

// ── organizations (platform) ─────────────────────────────────────────────────
const publicOrg = (o, stats = {}) => ({
  orgId: o.orgId,
  name: o.name,
  slug: o.slug,
  status: o.status,
  isDefault: !!o.isDefault,
  createdAt: o.createdAt,
  createdBy: o.createdBy?.email || null,
  members: stats.members || { admin: 0, auditor: 0, analyst: 0, total: 0 },
  analyses: stats.analyses || 0,
  transactions: stats.transactions || 0,
  flagged: stats.flagged || 0,
  lastAnalysisAt: stats.lastAnalysisAt || null,
});

async function listOrganizations() {
  const [orgs, members, jobs] = await Promise.all([
    Organization.find().sort({ createdAt: 1 }).lean(),
    Membership.aggregate([{ $match: { orgId: { $ne: null } } }, { $group: { _id: { o: "$orgId", r: "$role" }, n: { $sum: 1 } } }]),
    Job.aggregate([
      { $match: { orgId: { $ne: null } } },
      {
        $group: {
          _id: "$orgId",
          analyses: { $sum: 1 },
          transactions: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, "$totalTransactions", 0] } },
          flagged: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, "$flaggedCount", 0] } },
          lastAnalysisAt: { $max: "$createdAt" },
        },
      },
    ]),
  ]);
  const stats = {};
  for (const r of members) {
    const s = (stats[r._id.o] ||= { members: { admin: 0, auditor: 0, analyst: 0, total: 0 } });
    if (r._id.r) s.members[r._id.r] = r.n;
    s.members.total += r.n;
  }
  for (const j of jobs) Object.assign((stats[j._id] ||= {}), { analyses: j.analyses, transactions: j.transactions, flagged: j.flagged, lastAnalysisAt: j.lastAnalysisAt });
  return orgs.map((o) => publicOrg(o, stats[o.orgId]));
}

async function createOrganization({ name, admin }, actor) {
  name = String(name || "").trim();
  if (name.length < 2 || name.length > 120) throw new OrgError(400, "The organization name must be 2–120 characters");
  if (await Organization.exists({ name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }))
    throw new OrgError(409, "An organization with this name already exists");
  const org = (
    await Organization.create({ orgId: crypto.randomUUID(), name, slug: await uniqueSlug(name), createdBy: actor })
  ).toObject();
  let firstAdmin = null;
  if (admin?.email) {
    try {
      firstAdmin = await addMember(org.orgId, { email: admin.email, password: admin.password, role: "admin" });
    } catch (e) {
      await Organization.deleteOne({ orgId: org.orgId }); // don't leave an organization nobody can run
      throw e;
    }
  }
  return { ...publicOrg(org, firstAdmin ? { members: { admin: 1, auditor: 0, analyst: 0, total: 1 } } : {}), firstAdmin };
}

async function updateOrganization(orgId, { name, status }) {
  const org = await getOrgOrThrow(orgId);
  const set = {};
  if (name !== undefined) {
    name = String(name).trim();
    if (name.length < 2 || name.length > 120) throw new OrgError(400, "The organization name must be 2–120 characters");
    set.name = name;
  }
  if (status !== undefined) {
    if (!["active", "suspended"].includes(status)) throw new OrgError(400, "status must be active or suspended");
    set.status = status;
  }
  const next = await Organization.findOneAndUpdate({ orgId: org.orgId }, { $set: set }, { new: true, lean: true });
  invalidateAccess(); // name / status show up for every member at once
  return publicOrg(next);
}

/** Only an organization with no analyses can be deleted; its members are kept as accounts without an organization. */
async function deleteOrganization(orgId) {
  const org = await getOrgOrThrow(orgId);
  if (org.isDefault) throw new OrgError(400, "The default organization holds the earlier data and cannot be deleted");
  const analyses = await Job.countDocuments({ orgId });
  if (analyses > 0) throw new OrgError(409, `This organization has ${analyses} analyses. Suspend it instead of deleting it.`, "HAS_DATA");
  const r = await Membership.updateMany({ orgId }, { $set: { orgId: null, role: null } });
  await Organization.deleteOne({ orgId });
  invalidateAccess();
  return { deleted: true, membersDetached: r.modifiedCount };
}

/** Accounts that signed up but are in no organization yet (so the superadmin can place them). */
async function unassignedAccounts() {
  const [authUsers, members] = await Promise.all([listAuthUsers(), Membership.find({}).lean()]);
  const byId = new Map(members.map((m) => [m.userId, m]));
  return authUsers
    .filter((u) => {
      const m = byId.get(u.id);
      return !m || (!m.orgId && !m.superadmin && !isEnvSuperadmin(u.email));
    })
    .map((u) => publicUser(byId.get(u.id) || { userId: u.id, email: u.email, orgId: null, role: null }, u))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

async function listSuperadmins() {
  const env = envSuperadmins();
  const members = await Membership.find({ $or: [{ superadmin: true }, { email: { $in: [...env] } }] }).lean();
  const seen = new Set(members.map((m) => m.email));
  return [
    ...members.map((m) => ({ id: m.userId, email: m.email, source: env.has(m.email) ? "env" : "console", orgId: m.orgId })),
    ...[...env].filter((e) => !seen.has(e)).map((e) => ({ id: null, email: e, source: "env", orgId: null })),
  ];
}

async function setSuperadmin(email, on, actorId) {
  email = normEmail(email);
  const u = await findAuthUserByEmail(email);
  if (!u) throw new OrgError(404, "No account with this email. Create the account first (it can sign up or be added to an organization).");
  if (!on && isEnvSuperadmin(email)) throw new OrgError(400, "This superadmin is set in SUPERADMIN_EMAILS on the server; remove it there.");
  if (!on && String(u.id) === String(actorId)) throw new OrgError(400, "You cannot remove your own superadmin access");
  if (!on) {
    const others = (await listSuperadmins()).filter((s) => s.email !== email);
    if (others.length === 0) throw new OrgError(400, "The platform needs at least one superadmin");
  }
  const m = await Membership.findOneAndUpdate(
    { userId: u.id },
    { $set: { superadmin: !!on, email }, $setOnInsert: { userId: u.id, orgId: null, role: null } },
    { upsert: true, new: true, lean: true },
  );
  invalidateAccess(u.id);
  return publicUser(m, u);
}

module.exports = {
  OrgError,
  normEmail,
  isEnvSuperadmin,
  resolveAccess,
  viewOrganization,
  invalidateAccess,
  migrateLegacyData,
  listMembers,
  addMember,
  setMemberRole,
  removeMember,
  caseWorkers,
  caseWorkerRole,
  listOrganizations,
  createOrganization,
  updateOrganization,
  deleteOrganization,
  unassignedAccounts,
  listSuperadmins,
  setSuperadmin,
};
