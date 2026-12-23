// Minimal local stand-in for the Supabase Auth + `profiles` REST endpoints DeepGuard uses.
// FOR AUTOMATED TESTS ONLY (CI): three fixed users, password "password123", unsigned tokens.
const http = require("http");

const PORT = Number(process.env.FAKE_SUPABASE_PORT || 54321);
const users = {
  "admin@test.dev": { id: "11111111-1111-1111-1111-111111111111", role: "admin" },
  "auditor@test.dev": { id: "22222222-2222-2222-2222-222222222222", role: "auditor" },
  "analyst@test.dev": { id: "33333333-3333-3333-3333-333333333333", role: "analyst" },
};
const byId = Object.fromEntries(Object.entries(users).map(([email, u]) => [u.id, { ...u, email }]));
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const token = (u) =>
  `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: u.id, email: u.email, exp: Math.floor(Date.now() / 1000) + 3600, role: "authenticated", aud: "authenticated" })}.sig`;
const userObj = (u) => ({
  id: u.id,
  aud: "authenticated",
  role: "authenticated",
  email: u.email,
  email_confirmed_at: new Date().toISOString(),
  app_metadata: { provider: "email" },
  user_metadata: { full_name: u.email.split("@")[0] },
  created_at: new Date().toISOString(),
});
const fromToken = (h) => {
  try {
    return byId[JSON.parse(Buffer.from((h || "").replace("Bearer ", "").split(".")[1], "base64url")).sub];
  } catch {
    return null;
  }
};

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
        res.end(JSON.stringify(obj));
      };
      if (req.method === "OPTIONS") return send(200, {});
      if (u.pathname === "/auth/v1/token") {
        const b = JSON.parse(body || "{}");
        const u2 = users[b.email] && byId[users[b.email].id];
        if (!u2 || b.password !== "password123")
          return send(400, { error: "invalid_grant", error_description: "Invalid login credentials", code: "invalid_credentials", msg: "Invalid login credentials" });
        return send(200, { access_token: token(u2), token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: "r-" + u2.id, user: userObj(u2) });
      }
      if (u.pathname === "/auth/v1/user") {
        const u2 = fromToken(req.headers.authorization);
        return u2 ? send(200, userObj(u2)) : send(401, { msg: "invalid token" });
      }
      if (u.pathname === "/auth/v1/logout") return send(204, {});
      if (u.pathname === "/auth/v1/admin/users" && req.method === "GET")
        return send(200, { users: Object.values(byId).map(userObj), aud: "authenticated" });
      if (u.pathname === "/rest/v1/profiles") {
        if (req.method === "GET") {
          let rows = Object.values(byId).map((x) => ({ id: x.id, email: x.email, role: x.role, full_name: x.email.split("@")[0] }));
          const idf = u.searchParams.get("id");
          if (idf) rows = rows.filter((r) => "eq." + r.id === idf);
          const one = (req.headers.accept || "").includes("object");
          return one ? (rows[0] ? send(200, rows[0]) : send(406, { code: "PGRST116", message: "no rows" })) : send(200, rows);
        }
        const b = JSON.parse(body || "{}");
        const row = Array.isArray(b) ? b[0] : b;
        if (byId[row.id] && row.role) byId[row.id].role = row.role;
        const out = { ...row, role: byId[row.id]?.role || row.role || "auditor" };
        return (req.headers.accept || "").includes("object") ? send(201, out) : send(201, [out]);
      }
      send(404, { msg: `not mocked: ${req.method} ${u.pathname}` });
    });
  })
  .listen(PORT, () => console.log(`fake supabase on ${PORT}`));
