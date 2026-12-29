const { createClient } = require("@supabase/supabase-js");
const {
  can,
  requirePermission,
  LEAST_PRIVILEGED_ROLE,
} = require("../config/permissions");

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY;

const clientOptions = {
  auth: {
    persistSession: false,
    autoRefreshToken: false,
    detectSessionInUrl: false,
  },
};

// ADMIN client (service_role). Used for the Admin API and for reading/writing the
// `profiles` table. IMPORTANT: never call signInWithPassword()/signUp() on this
// client — doing so replaces its service-role token with that user's token, and
// every later table query would then run as that user (blocked by RLS).
const supabase = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_KEY,
  clientOptions,
);

// Throwaway client for sign-in / sign-up calls (one per request, never shared).
const createAuthClient = () =>
  createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, clientOptions);

const VALID_ROLES = ["admin", "auditor", "analyst"];

// ── profiles table helpers ──────────────────────────────────────────────────
// public.profiles is the single source of truth for roles (see
// supabase/001_profiles.sql). user_metadata is NOT trusted for permissions
// because users can edit it themselves from the browser.

const ROLE_TTL_MS = 30 * 1000; // avoid one DB hit per request (the dashboard polls a lot)
const roleCache = new Map(); // userId -> { role, expires }
const invalidateRoleCache = (userId) => roleCache.delete(userId);

let warnedMissingTable = false;
const warnMissingTable = (error) => {
  if (warnedMissingTable) return;
  warnedMissingTable = true;
  console.error(
    `❌ Could not use the Supabase "profiles" table: ${error.message}\n` +
      "   → Run supabase/001_profiles.sql in Supabase Dashboard → SQL Editor. " +
      `Until then every user is treated as "${LEAST_PRIVILEGED_ROLE}" (read-only).`,
  );
};

/**
 * Create/update a user's row in public.profiles.
 * `role` is optional: when omitted, an existing row keeps its role and a new row gets the table default.
 */
async function upsertProfile({ id, email, role, full_name }) {
  const row = { id, email, updated_at: new Date().toISOString() };
  if (role) row.role = role;
  if (full_name) row.full_name = full_name;
  const { data, error } = await supabase
    .from("profiles")
    .upsert(row, { onConflict: "id" })
    .select("id, email, role")
    .single();
  if (error) throw error;
  invalidateRoleCache(id);
  return data;
}

/**
 * The user's organization role (admin | auditor | analyst), or null when they are in no (active) organization.
 * Organizations and roles live in MongoDB (services/org.service.js); the profiles table only mirrors the role.
 */
async function getAccess(user) {
  const { resolveAccess } = require("../services/org.service"); // lazy: org.service requires this module
  try {
    return await resolveAccess(user);
  } catch (err) {
    console.error(`❌ Could not resolve the organization of ${user.email}: ${err.message}`);
    // fail closed: no organization, no access
    return { role: null, orgId: null, orgName: null, orgStatus: null, superadmin: false };
  }
}

async function getRole(user) {
  return (await getAccess(user)).role;
}

// ── token verification cache ────────────────────────────────────────────────
// supabase.auth.getUser(token) is a NETWORK call to Supabase's servers. It used to run on EVERY API request, so each
// call paid a full round trip (hundreds of ms from Pakistan) and a page that fires 6 requests waited on 6 round trips.
// A verified token is now remembered for up to 60 s (never past the JWT's own expiry), and concurrent requests that
// arrive with the same unverified token share ONE verification.
// Trade-off: a token revoked at Supabase (sign-out elsewhere, deleted user) keeps working here for up to 60 s.
const TOKEN_TTL_MS = 60 * 1000;
const tokenCache = new Map(); // token -> { user, expires }
const verifying = new Map(); // token -> Promise<user|null>

function jwtExpiryMs(token) {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString("utf8"),
    );
    return payload.exp ? payload.exp * 1000 : Infinity;
  } catch {
    return 0;
  } // not a decodable JWT → don't cache
}

async function verifyToken(token) {
  const hit = tokenCache.get(token);
  if (hit && hit.expires > Date.now()) return hit.user;
  if (verifying.has(token)) return verifying.get(token);

  const p = (async () => {
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser(token);
    if (error || !user) return null; // failures are never cached
    const expires = Math.min(Date.now() + TOKEN_TTL_MS, jwtExpiryMs(token));
    if (expires > Date.now()) {
      if (tokenCache.size > 500) {
        // keep the map small
        for (const [k, v] of tokenCache)
          if (v.expires <= Date.now()) tokenCache.delete(k);
      }
      tokenCache.set(token, { user, expires });
    }
    return user;
  })().finally(() => verifying.delete(token));

  verifying.set(token, p);
  return p;
}

const invalidateToken = (token) => {
  tokenCache.delete(token);
};

/**
 * Verify Supabase JWT token — protect routes
 */
const authenticate = async (req, res, next) => {
  if (req.user && req.authenticated) return next(); // already done (e.g. by a :jobId guard on the same request)
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({ error: "No token provided" });
    }

    const token = authHeader.split(" ")[1];
    const user = await verifyToken(token);

    if (!user) {
      return res.status(401).json({ error: "Invalid or expired token" });
    }

    req.user = user;
    req.userId = user.id;
    const access = await getAccess(user); // organization + role (services/org.service.js)
    req.userRole = VALID_ROLES.includes(access.role) ? access.role : null; // null = no organization: sees nothing
    req.orgId = req.userRole ? access.orgId : null;
    req.orgName = access.orgName;
    req.orgSlug = access.orgSlug;
    req.orgStatus = access.orgStatus;
    req.isSuperadmin = !!access.superadmin;
    const viewId = req.headers["x-view-org"];
    // Only a superadmin can view another organization; for everyone else the header does nothing.
    if (viewId && req.isSuperadmin) {
      const { viewOrganization } = require("../services/org.service");
      const org = await viewOrganization(String(viewId), { id: user.id, email: user.email, ip: req.ip });
      if (!org) return res.status(404).json({ error: "This organization no longer exists", code: "VIEW_ORG_NOT_FOUND" });
      // exactly ONE organization, read-only: the whole request behaves like that organization's analyst
      req.viewingOrg = true;
      req.userRole = "analyst";
      req.orgId = org.orgId;
      req.orgName = org.name;
      req.orgSlug = org.slug;
      req.orgStatus = org.status;
    }
    req.authenticated = true;

    next();
  } catch (err) {
    return res.status(401).json({ error: "Authentication failed" });
  }
};

// Kept for existing routes; both go through the permission matrix in config/permissions.js.
const requireAdmin = (req, res, next) =>
  req.userRole === "admin"
    ? next()
    : res.status(403).json({ error: "Admin access required" });

/** Admin of the organization, or the platform superadmin. */
const requireAdminOrSuperadmin = (req, res, next) =>
  req.userRole === "admin" || req.isSuperadmin
    ? next()
    : res.status(403).json({ error: "Admin access required" });

const requireAuditor = (req, res, next) =>
  can(req.userRole, "analysis:upload")
    ? next()
    : res.status(403).json({ error: "Auditor or admin access required" });

module.exports = {
  authenticate,
  verifyToken,
  requireAdmin,
  requireAuditor,
  requirePermission,
  can,
  supabase,
  createAuthClient,
  upsertProfile,
  getRole,
  getAccess,
  requireAdminOrSuperadmin,
  invalidateRoleCache,
  invalidateToken,
  VALID_ROLES,
};
