// ── auth.routes.js ──
const router1 = require("express").Router();
const {
  supabase,
  createAuthClient,
  authenticate,
  upsertProfile,
  getAccess,
  invalidateToken,
} = require("../middleware/auth.middleware");

// What the frontend needs to know about the signed-in account: its organization, its role there and whether it is a
// platform superadmin. role is null when the account is in no (active) organization.
function accessPayload(access) {
  const role = access.role && access.orgId ? access.role : null;
  return {
    role,
    superadmin: !!access.superadmin,
    viewing: !!access.viewing, // a superadmin looking at one organization, read-only
    organization: access.orgName
      ? { id: access.orgId, name: access.orgName, slug: access.orgSlug, status: access.orgStatus }
      : null,
    permissions: permissionsFor(role, !!access.superadmin),
    roleDescription: role ? ROLE_LABELS[role] : access.superadmin ? ROLE_LABELS.superadmin : null,
  };
}
const {
  permissionsFor,
  ROLE_LABELS,
  LEAST_PRIVILEGED_ROLE,
} = require("../config/permissions");

// Login — uses a throwaway client so the shared admin client keeps its service-role token.
router1.post("/login", async (req, res) => {
  try {
    const { email, password } = req.body;
    const { data, error } = await createAuthClient().auth.signInWithPassword({
      email,
      password,
    });
    if (error) return res.status(401).json({ error: error.message });
    const access = await getAccess(data.user);
    res.json({
      user: data.user,
      session: data.session,
      ...accessPayload(access),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Register — public sign-up. The account starts in NO organization (so it sees no one's data) and with the read-only
// 'analyst' role in the profiles table; any "role" sent by the client is ignored. An organization admin (or the
// platform superadmin) then adds it to their organization with the right role.
router1.post("/register", async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: "email and password are required" });
    }
    const { data, error } = await createAuthClient().auth.signUp({
      email,
      password,
    });
    if (error) return res.status(400).json({ error: error.message });

    // Supabase returns an obfuscated user with no identities when the email already exists.
    if (
      !data.user ||
      (data.user.identities && data.user.identities.length === 0)
    ) {
      return res
        .status(400)
        .json({ error: "This email is already registered" });
    }

    // Save the user in the profiles table (the DB trigger normally does this already;
    // the upsert makes it work even if the trigger was not installed).
    try {
      await upsertProfile({
        id: data.user.id,
        email: data.user.email,
        role: LEAST_PRIVILEGED_ROLE,
      });
    } catch (e) {
      console.error(
        "⚠️  Registered, but saving the profile row failed:",
        e.message,
      );
    }
    try {
      const Membership = require("../models/Membership.model");
      await Membership.updateOne(
        { userId: data.user.id },
        { $setOnInsert: { userId: data.user.id, email: String(data.user.email).toLowerCase(), orgId: null, role: null, superadmin: false } },
        { upsert: true },
      );
    } catch (e) {
      console.error("⚠️  Registered, but recording the account failed:", e.message);
    }
    res.json({
      user: data.user,
      role: LEAST_PRIVILEGED_ROLE,
      organization: null,
      message:
        "Registration successful. Ask your organization's admin to add this email to your organization; until then the account sees no data.",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Who am I? — returns the authoritative role from the profiles table (used by the frontend).
router1.get("/me", authenticate, (req, res) => {
  res.json({
    id: req.userId,
    email: req.user.email,
    ...accessPayload({
      role: req.userRole,
      orgId: req.orgId,
      orgName: req.orgName,
      orgSlug: req.orgSlug,
      orgStatus: req.orgStatus,
      superadmin: req.isSuperadmin,
      viewing: req.viewingOrg,
    }),
  });
});

router1.post("/logout", async (req, res) => {
  try {
    const token = (req.headers.authorization || "").replace("Bearer ", "");
    if (token) {
      invalidateToken(token); // stop honouring it right away
      await supabase.auth.admin.signOut(token).catch(() => {}); // best-effort
    }
    res.json({ message: "Logged out successfully" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router1;
