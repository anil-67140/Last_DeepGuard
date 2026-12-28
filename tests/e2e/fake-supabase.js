// Minimal local stand-in for the Supabase Auth + `profiles` REST endpoints DeepGuard uses.
// FOR AUTOMATED TESTS ONLY (CI): three fixed users plus any created during the test, password "password123" for the
// fixed ones, unsigned tokens. Supports sign-in, sign-up, and the admin user API (list / get / create / update / delete).
const http = require("http");
const crypto = require("crypto");

const PORT = Number(process.env.FAKE_SUPABASE_PORT || 54321);
const byId = {};
const add = (email, id, role, password = "password123") => {
  byId[id] = { id, email, role, password, created_at: new Date().toISOString(), user_metadata: { full_name: email.split("@")[0] } };
  return byId[id];
};
add("admin@test.dev", "11111111-1111-1111-1111-111111111111", "admin");
add("auditor@test.dev", "22222222-2222-2222-2222-222222222222", "auditor");
add("analyst@test.dev", "33333333-3333-3333-3333-333333333333", "analyst");
// platform superadmin for the tests (SUPERADMIN_EMAILS=boss@test.dev): an account in no organization, so no profile row
add("boss@test.dev", "44444444-4444-4444-4444-444444444444", undefined).noProfile = true;
// extra fixed accounts from the environment, e.g. FAKE_SUPABASE_EXTRA=boss@test.dev,other@test.dev (no profile row)
for (const e of String(process.env.FAKE_SUPABASE_EXTRA || "").split(",").filter(Boolean)) add(e, crypto.randomUUID(), undefined);

const byEmail = (email) => Object.values(byId).find((u) => u.email === String(email || "").toLowerCase());
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (u) =>
  `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, email: u.email, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated", aud: "authenticated" })}.sig`;
const userObj = (u) => ({
  id: u.id,
  aud: "authenticated",
  role: "authenticated",
  email: u.email,
  email_confirmed_at: u.created_at,
  last_sign_in_at: u.last_sign_in_at || null,
  app_metadata: { provider: "email" },
  user_metadata: u.user_metadata || {},
  identities: [{ id: u.id, provider: "email" }],
  created_at: u.created_at,
});
const fromToken = (h) => {
  try {
    return byId[JSON.parse(Buffer.from((h || "").replace("Bearer ", "").split(".")[1], "base64url")).sub];
  } catch {
    return null;
  }
};
const profileRow = (x) => ({ id: x.id, email: x.email, role: x.role || "analyst", full_name: x.email.split("@")[0] });

http
  .createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
      const u = new URL(req.url, "http://x");
      const send = (code, obj) => {
        res.writeHead(code, {
          "content-type": "application/json",
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "*",
          "access-control-allow-methods": "*",
        });
        res.end(code === 204 ? "" : JSON.stringify(obj));
      };
      const json = () => {
        try {
          return JSON.parse(body || "{}");
        } catch {
          return {};
        }
      };
      if (req.method === "OPTIONS") return send(200, {});
      if (u.pathname === "/auth/v1/token") {
        const b = json();
        const u2 = byEmail(b.email);
        if (!u2 || b.password !== u2.password)
          return send(400, { error: "invalid_grant", error_description: "Invalid login credentials", code: "invalid_credentials", msg: "Invalid login credentials" });
        u2.last_sign_in_at = new Date().toISOString();
        return send(200, { access_token: token(u2), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r-" + u2.id, user: userObj(u2) });
      }
      if (u.pathname === "/auth/v1/user") {
        const u2 = fromToken(req.headers.authorization);
        return u2 ? send(200, userObj(u2)) : send(401, { msg: "invalid token" });
      }
      if (u.pathname === "/auth/v1/logout") return send(204, {});
      if (u.pathname === "/auth/v1/signup") {
        const b = json();
        if (byEmail(b.email)) return send(200, { user: { ...userObj(byEmail(b.email)), identities: [] }, session: null }); // like Supabase: obfuscated
        const nu = add(String(b.email).toLowerCase(), crypto.randomUUID(), undefined, b.password);
        return send(200, { user: userObj(nu), session: null });
      }
      if (u.pathname === "/auth/v1/admin/users" && req.method === "GET")
        return send(200, { users: Object.values(byId).map(userObj), aud: "authenticated" });
      if (u.pathname === "/auth/v1/admin/users" && req.method === "POST") {
        const b = json();
        if (byEmail(b.email)) return send(422, { code: "email_exists", msg: "A user with this email address has already been registered" });
        const nu = add(String(b.email).toLowerCase(), crypto.randomUUID(), undefined, b.password);
        nu.user_metadata = b.user_metadata || {};
        return send(200, userObj(nu));
      }
      const m = /^\/auth\/v1\/admin\/users\/([^/]+)$/.exec(u.pathname);
      if (m) {
        const target = byId[m[1]];
        if (!target) return send(404, { code: "user_not_found", msg: "User not found" });
        if (req.method === "GET") return send(200, userObj(target));
        if (req.method === "PUT") {
          const b = json();
          if (b.user_metadata) target.user_metadata = { ...target.user_metadata, ...b.user_metadata };
          return send(200, userObj(target));
        }
        if (req.method === "DELETE") {
          delete byId[m[1]];
          return send(200, {});
        }
      }
      if (u.pathname === "/rest/v1/profiles") {
        if (req.method === "GET") {
          let rows = Object.values(byId).filter((x) => !x.noProfile).map(profileRow);
          const idf = u.searchParams.get("id");
          if (idf) rows = rows.filter((r) => "eq." + r.id === idf);
          const one = (req.headers.accept || "").includes("object");
          return one ? (rows[0] ? send(200, rows[0]) : send(406, { code: "PGRST116", message: "no rows" })) : send(200, rows);
        }
        const b = json();
        const row = Array.isArray(b) ? b[0] : b;
        if (byId[row.id]) {
          if (row.role) byId[row.id].role = row.role;
          byId[row.id].noProfile = false;
        }
        const out = { ...row, role: byId[row.id]?.role || row.role || "analyst" };
        return (req.headers.accept || "").includes("object") ? send(201, out) : send(201, [out]);
      }
      send(404, { msg: `not mocked: ${req.method} ${u.pathname}` });
    });
  })
  .listen(PORT, () => console.log(`fake supabase on ${PORT}`));
