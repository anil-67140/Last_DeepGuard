// Organization (multi-tenant) isolation test of a running DeepGuard stack. Run after smoke.js, against the same stack:
//   node tests/e2e/fake-supabase.js &   (backend .env: SUPABASE_URL=http://127.0.0.1:54321, SUPERADMIN_EMAILS=boss@test.dev)
//   node tests/e2e/smoke.js && node tests/e2e/orgs.js
//
// Two organizations: the "Default organization" (admin@ / auditor@ / analyst@test.dev, which smoke.js filled with data)
// and "Acme Bank", created here by the platform superadmin boss@test.dev. Everything one organization does must be
// invisible to the other, and the superadmin manages organizations without seeing their data.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const API = process.env.API_URL || "http://127.0.0.1:4000/api";
const AUTH = process.env.FAKE_SUPABASE_URL || "http://127.0.0.1:54321";
const PASS = "password123";
const results = [];
const ok = (name, cond, extra = "") => {
  results.push(!!cond);
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? `  — ${extra}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = Date.now().toString(36);

async function token(email) {
  const r = await fetch(`${AUTH}/auth/v1/token?grant_type=password`, { method: "POST", body: JSON.stringify({ email, password: PASS }) });
  return (await r.json()).access_token;
}
async function call(t, p, opt = {}) {
  const headers = { Authorization: `Bearer ${t}`, ...(opt.headers || {}) };
  if (opt.json) {
    headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(opt.json);
  }
  const r = await fetch(API + p, { ...opt, headers });
  const ct = r.headers.get("content-type") || "";
  const body = ct.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer());
  return { status: r.status, body };
}
async function upload(t, file) {
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)]), path.basename(file));
  return call(t, "/upload", { method: "POST", body: fd });
}
async function waitJob(t, id, max = 300000) {
  const t0 = Date.now();
  while (Date.now() - t0 < max) {
    const r = await call(t, `/upload/jobs/${id}`);
    if (["completed", "failed"].includes(r.body.status)) return r.body;
    await sleep(1000);
  }
  return null;
}
function finish() {
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} / ${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
}

(async () => {
  const csv = path.join(os.tmpdir(), `deepguard-orgs-${Date.now()}.csv`);
  execFileSync(process.execPath, [path.join(__dirname, "make-csv.js"), csv, process.env.ORG_ROWS || "4000"]);

  const boss = await token("boss@test.dev");
  const dAdmin = await token("admin@test.dev");
  const dAuditor = await token("auditor@test.dev");
  const dAnalyst = await token("analyst@test.dev");

  // ── who is who
  let r = await call(boss, "/auth/me");
  ok("superadmin is recognised and in no organization", r.body.superadmin === true && r.body.organization === null && r.body.role === null);
  ok("superadmin has the platform permission", (r.body.permissions || []).includes("platform:orgs"));
  r = await call(dAdmin, "/auth/me");
  const defaultOrg = r.body.organization;
  ok("existing admin was moved into the Default organization", r.body.role === "admin" && !!defaultOrg?.id, defaultOrg?.name);
  r = await call(dAnalyst, "/auth/me");
  ok("existing analyst keeps their role", r.body.role === "analyst" && r.body.organization?.id === defaultOrg?.id);

  // The Default organization needs at least one analysis of its own for the isolation checks (smoke.js leaves one;
  // when this test runs alone on an empty database it makes one itself).
  if (!((await call(dAdmin, "/upload/jobs")).body || []).length) {
    r = await upload(dAuditor, csv);
    const seeded = r.body.jobId && (await waitJob(dAuditor, r.body.jobId));
    ok("Default organization gets an analysis to compare against", seeded?.status === "completed", `status ${seeded?.status}`);
  }

  // ── the superadmin sees no organization's data
  r = await call(boss, "/dashboard/overview");
  ok("superadmin dashboard holds no organization's data", r.status === 200 && r.body.totals.jobCount === 0);
  r = await call(boss, "/cases");
  ok("superadmin cannot open the case queue (403)", r.status === 403);
  r = await call(dAdmin, "/platform/organizations");
  ok("organization admin cannot open the platform console (403)", r.status === 403);

  // ── create an organization with its first admin
  const acmeName = `Acme Bank ${stamp}`;
  const acmeAdminEmail = `acme-admin-${stamp}@test.dev`;
  r = await call(boss, "/platform/organizations", { method: "POST", json: { name: acmeName, admin: { email: acmeAdminEmail, password: PASS } } });
  ok("superadmin creates an organization with its admin", r.status === 201 && r.body.firstAdmin?.role === "admin", r.body.error || "");
  const acmeId = r.body.orgId;
  r = await call(boss, "/platform/organizations", { method: "POST", json: { name: acmeName.toLowerCase(), admin: { email: `x-${stamp}@test.dev`, password: PASS } } });
  ok("duplicate organization name refused (409)", r.status === 409);
  r = await call(boss, "/platform/organizations", { method: "POST", json: { name: `Other ${stamp}`, admin: { email: "auditor@test.dev" } } });
  ok("an account of another organization cannot become its admin (409)", r.status === 409 && r.body.code === "OTHER_ORG");
  r = await call(boss, "/platform/organizations");
  ok("failed creation left no half-made organization", r.status === 200 && !r.body.some((o) => o.name === `Other ${stamp}`));

  const aAdmin = await token(acmeAdminEmail);
  r = await call(aAdmin, "/auth/me");
  ok("new admin signs in into their organization", r.body.role === "admin" && r.body.organization?.id === acmeId && r.body.organization?.name === acmeName);

  // ── the organization admin builds their team
  const acmeAuditorEmail = `acme-auditor-${stamp}@test.dev`;
  const acmeAnalystEmail = `acme-analyst-${stamp}@test.dev`;
  r = await call(aAdmin, "/admin/users", { method: "POST", json: { email: acmeAuditorEmail, password: PASS, role: "auditor" } });
  ok("org admin adds an auditor", r.status === 201 && r.body.role === "auditor" && r.body.orgId === acmeId);
  const acmeAuditorId = r.body.id;
  r = await call(aAdmin, "/admin/users", { method: "POST", json: { email: acmeAnalystEmail, password: PASS, role: "analyst" } });
  ok("org admin adds an analyst", r.status === 201 && r.body.role === "analyst");
  const acmeAnalystId = r.body.id;
  r = await call(aAdmin, "/admin/users", { method: "POST", json: { email: "auditor@test.dev", role: "auditor" } });
  ok("org admin cannot pull in another organization's user (409)", r.status === 409);
  r = await call(aAdmin, "/admin/users", { method: "POST", json: { email: "boss@test.dev", role: "analyst" } });
  ok("org admin cannot pull the platform superadmin into the organization (403)", r.status === 403 && r.body.code === "SUPERADMIN_ACCOUNT");
  r = await call(aAdmin, "/admin/users", { method: "POST", json: { email: `nopass-${stamp}@test.dev`, role: "auditor" } });
  ok("a brand-new account needs a password (400)", r.status === 400);
  r = await call(aAdmin, "/admin/users");
  const acmeEmails = (r.body || []).map((u) => u.email).sort();
  ok("org admin lists only their own members", r.status === 200 && acmeEmails.length === 3 && !acmeEmails.includes("admin@test.dev"), acmeEmails.join(","));
  r = await call(dAdmin, "/admin/users");
  ok("Default admin does not see Acme members", r.status === 200 && !(r.body || []).some((u) => u.email.startsWith("acme-")));

  const aAuditor = await token(acmeAuditorEmail);
  const aAnalyst = await token(acmeAnalystEmail);

  // ── cross-organization user management is refused
  const dUsers = (await call(dAdmin, "/admin/users")).body;
  const dAuditorId = dUsers.find((u) => u.email === "auditor@test.dev")?.id;
  r = await call(aAdmin, `/admin/users/${dAuditorId}/role`, { method: "PATCH", json: { role: "analyst" } });
  ok("org admin cannot change another organization's user (404)", r.status === 404);
  r = await call(aAdmin, `/admin/users/${dAuditorId}`, { method: "DELETE" });
  ok("org admin cannot delete another organization's user (404)", r.status === 404);
  r = await call(dAdmin, "/auth/me");
  r = await call(aAdmin, `/admin/users/${r.body.id}/role`, { method: "PATCH", json: { role: "analyst" } });
  ok("…and not the other organization's admin either (404)", r.status === 404);

  // ── Acme analyses a file
  r = await upload(aAnalyst, csv);
  ok("Acme analyst cannot upload (403)", r.status === 403);
  r = await upload(aAuditor, csv);
  ok("Acme auditor uploads", r.status === 202, JSON.stringify(r.body).slice(0, 100));
  const acmeJob = await waitJob(aAuditor, r.body.jobId);
  ok("Acme job completes", acmeJob?.status === "completed", `flagged=${acmeJob?.flaggedCount}`);
  if (!acmeJob || acmeJob.status !== "completed") return finish();
  const acmeJobId = acmeJob.jobId;
  let acmeAnalyses = 1; // analyses Acme has run so far (the live-progress check below adds one)
  r = await call(aAuditor, `/analysis/job/${acmeJobId}?filter=fraud&limit=5`);
  const acmeTx = (r.body.transactions || [])[0];
  ok("Acme sees its own flagged transactions", r.status === 200 && !!acmeTx);
  if (!acmeTx) return finish();

  // ── the Default organization cannot reach any of it
  const dJobs = (await call(dAdmin, "/upload/jobs")).body;
  ok("Default job list does not contain Acme's job", Array.isArray(dJobs) && dJobs.length > 0 && !dJobs.some((j) => j.jobId === acmeJobId));
  const aJobs = (await call(aAdmin, "/upload/jobs")).body;
  ok("Acme job list holds only Acme's job", Array.isArray(aJobs) && aJobs.length === 1 && aJobs[0].jobId === acmeJobId);
  const probes = [
    ["job status", `/upload/jobs/${acmeJobId}`],
    ["transactions", `/analysis/job/${acmeJobId}`],
    ["single transaction", `/analysis/transaction/${acmeTx.transactionId}?jobId=${acmeJobId}`],
    ["CSV export", `/analysis/job/${acmeJobId}/export?format=csv`],
    ["network export", `/analysis/job/${acmeJobId}/export/network`],
    ["analytics export", `/analysis/job/${acmeJobId}/export/analytics`],
    ["networks", `/graph/job/${acmeJobId}/networks`],
    ["graph trace", `/graph/transaction/${acmeTx.transactionId}?jobId=${acmeJobId}`],
    ["account in job", `/graph/account/${acmeTx.account}?jobId=${acmeJobId}`],
    ["PDF report", `/reports/generate/${acmeJobId}`],
    ["report verify", `/reports/verify/${acmeJobId}`],
    ["case", `/cases/${acmeJobId}/${acmeTx.transactionId}`],
    ["SAR draft", `/cases/${acmeJobId}/${acmeTx.transactionId}/sar`],
    ["account profile scoped to the job", `/accounts/${acmeTx.account}?jobId=${acmeJobId}`],
  ];
  for (const [label, p] of probes) {
    r = await call(dAdmin, p);
    ok(`Default admin cannot read Acme's ${label} (404)`, r.status === 404, `got ${r.status}`);
  }
  r = await call(dAuditor, `/cases/${acmeJobId}/${acmeTx.transactionId}`, { method: "PATCH", json: { status: "in_review" } });
  ok("Default auditor cannot work Acme's case (404)", r.status === 404);
  r = await call(dAuditor, "/cases/bulk", { method: "POST", json: { items: [{ jobId: acmeJobId, transactionId: acmeTx.transactionId }], status: "in_review" } });
  ok("…nor through a bulk action", r.status >= 400 || ((r.body.done || []).length === 0 && (r.body.failed || []).length === 1), `${r.status} ${JSON.stringify(r.body).slice(0, 80)}`);
  r = await call(dAdmin, `/graph/transaction/${acmeTx.transactionId}`);
  ok("graph trace without a job id never returns Acme's transaction", r.status === 404 || r.body.focus?.jobId !== acmeJobId);
  r = await call(dAdmin, `/accounts/${acmeTx.account}`);
  ok("account profile across all jobs leaves out Acme's analyses", r.status === 404 || !(JSON.stringify(r.body).includes(acmeJobId)));

  // ── dashboards and figures are per organization
  const dOv = (await call(dAdmin, "/dashboard/overview")).body;
  const aOv = (await call(aAdmin, "/dashboard/overview")).body;
  ok("Acme dashboard counts only Acme's analysis", aOv.totals?.jobCount === 1 && aOv.totals?.totalTransactions === acmeJob.totalTransactions, JSON.stringify(aOv.totals));
  ok("Default dashboard does not count Acme's analysis", dOv.totals?.jobCount === dJobs.length && !(dOv.recentJobs || []).some((j) => j.jobId === acmeJobId));
  ok("Acme alerts are all Acme's", (aOv.recentAlerts || []).every((a) => a.jobId === acmeJobId) && !(dOv.recentAlerts || []).some((a) => a.jobId === acmeJobId));
  const aPerf = (await call(aAnalyst, "/dashboard/performance")).body;
  ok("performance figures are Acme's own", aPerf.systemStats?.totalJobsRun === 1 && (aPerf.recentJobsTrend || []).every((j) => j.jobId === acmeJobId));
  const aStats = (await call(aAdmin, "/admin/stats")).body;
  ok("admin stats are per organization", aStats.totalJobs === 1 && aStats.organization === acmeName);
  r = await call(aAdmin, "/admin/logs");
  ok("job log shows only Acme's jobs", r.status === 200 && r.body.logs.every((l) => l.jobId === acmeJobId));
  r = await call(aAdmin, "/admin/queue/status");
  ok("queue view shows only Acme's jobs", r.status === 200 && [...(r.body.jobs || []), ...(r.body.recent || [])].every((j) => j.jobId === acmeJobId));
  r = await call(boss, "/admin/queue/status");
  ok("superadmin sees the whole queue", r.status === 200 && (r.body.recent || []).some((j) => j.jobId !== acmeJobId));

  // ── cases stay inside the organization
  r = await call(aAdmin, "/cases/assignees");
  const assignees = (r.body || []).map((p) => p.email).sort();
  ok("assignees are Acme's admins and auditors only", r.status === 200 && assignees.length === 2 && assignees.every((e) => e.startsWith("acme-")), assignees.join(","));
  const dSumBefore = (await call(dAdmin, "/cases/summary")).body; // Acme's case work must not change it
  r = await call(aAdmin, `/cases/${acmeJobId}/${acmeTx.transactionId}`, { method: "PATCH", json: { assignee: { id: dAuditorId } } });
  ok("a case cannot be handed to another organization's auditor (400)", r.status === 400);
  r = await call(aAdmin, `/cases/${acmeJobId}/${acmeTx.transactionId}`, { method: "PATCH", json: { assignee: { id: acmeAuditorId }, note: "please check" } });
  ok("a case can be handed to the organization's own auditor", r.status === 200 && r.body.case?.assignee?.id === acmeAuditorId, JSON.stringify(r.body).slice(0, 120));
  r = await call(aAdmin, `/cases/${acmeJobId}/${acmeTx.transactionId}`, { method: "PATCH", json: { assignee: { id: acmeAnalystId } } });
  ok("…but not to its analyst (400)", r.status === 400);
  const dCases = (await call(dAdmin, "/cases?queue=all&limit=100")).body;
  ok("Default case queue has no Acme case", r.status && !JSON.stringify(dCases).includes(acmeJobId));
  const dSum = (await call(dAdmin, "/cases/summary")).body;
  const aSum = (await call(aAdmin, "/cases/summary")).body;
  // (the two organizations' counts can be equal by chance, so compare Default with itself before/after Acme's work)
  ok(
    "case summaries are per organization",
    aSum.in_review === 1 && aSum.untriaged === acmeJob.flaggedCount - 1 && JSON.stringify(dSum) === JSON.stringify(dSumBefore),
    `acme untriaged=${aSum.untriaged} in_review=${aSum.in_review}; default before=${JSON.stringify(dSumBefore)} after=${JSON.stringify(dSum)}`,
  );

  // ── audit trail
  r = await call(aAdmin, "/admin/audit?limit=200");
  ok("Acme audit trail holds only Acme's actions", r.status === 200 && r.body.entries.length > 0 && r.body.entries.every((e) => e.orgId === acmeId));
  r = await call(dAdmin, "/admin/audit?limit=200");
  ok("Default audit trail holds none of Acme's actions", r.status === 200 && r.body.entries.every((e) => e.orgId === defaultOrg.id));
  r = await call(boss, "/platform/audit");
  ok("platform audit records the organization's creation", r.status === 200 && r.body.entries.some((e) => e.action === "org_created"));

  // ── live progress (socket) only for the organization's own jobs
  let ioClient = null;
  try {
    ioClient = require(require.resolve("socket.io-client", { paths: [path.join(__dirname, "../../frontend"), process.cwd()] }));
  } catch {}
  if (ioClient) {
    const base = API.replace(/\/api$/, "");
    const listen = (t) =>
      new Promise((resolve) => {
        const s = ioClient.io(base, { auth: { token: t }, transports: ["websocket"] });
        const seen = [];
        s.on("connect", () => resolve({ s, seen }));
        for (const ev of ["progress", "completed", "error"]) s.on(ev, (d) => seen.push(d?.jobId));
      });
    const own = await listen(aAuditor);
    const other = await listen(dAuditor);
    r = await upload(aAuditor, csv);
    const liveId = r.body.jobId;
    if (liveId) acmeAnalyses += 1;
    own.s.emit("join_job", liveId);
    other.s.emit("join_job", liveId);
    await waitJob(aAuditor, liveId);
    await sleep(500);
    ok("own organization receives live progress", own.seen.includes(liveId));
    ok("another organization cannot listen in on it", !other.seen.includes(liveId));
    own.s.close();
    other.s.close();
  } else {
    console.log("SKIP socket checks (socket.io-client not installed)");
  }

  // ── model settings are shared: only the superadmin changes them
  r = await call(aAdmin, "/admin/model-config");
  ok("org admin can view the model settings", r.status === 200);
  r = await call(aAdmin, "/admin/model-config", { method: "PATCH", json: {} });
  ok("org admin cannot change the shared model settings (403)", r.status === 403);
  r = await call(boss, "/admin/model-config", { method: "PATCH", json: {} });
  ok("a model change without a written reason is refused (400)", r.status === 400, `got ${r.status}`);
  r = await call(boss, "/admin/model-config", { method: "PATCH", json: { reason: "isolation test: no-op change" } });
  ok("superadmin can change them", r.status === 200, `got ${r.status}`);
  r = await call(aAdmin, "/admin/model-config/history");
  ok("the change and its reason are in the model change history", r.status === 200 && r.body[0]?.reason === "isolation test: no-op change", JSON.stringify(r.body[0] || {}).slice(0, 120));
  r = await call(aAdmin, "/admin/backups");
  ok("org admin cannot list backups (403)", r.status === 403);

  // ── an organization always keeps an admin
  r = await call(aAdmin, "/auth/me");
  const acmeAdminId = r.body.id;
  r = await call(aAdmin, `/admin/users/${acmeAdminId}/role`, { method: "PATCH", json: { role: "auditor" } });
  ok("admin cannot demote themselves (400)", r.status === 400);
  r = await call(boss, `/platform/organizations/${acmeId}/members/${acmeAdminId}`, { method: "PATCH", json: { role: "auditor" } });
  ok("the last admin cannot be demoted (400)", r.status === 400 && r.body.code === "LAST_ADMIN");
  r = await call(aAdmin, `/admin/users/${acmeAuditorId}/role`, { method: "PATCH", json: { role: "admin" } });
  ok("org admin promotes the auditor to admin", r.status === 200 && r.body.role === "admin");
  r = await call(aAdmin, `/admin/users/${acmeAuditorId}/role`, { method: "PATCH", json: { role: "auditor" } });
  ok("…and back", r.status === 200 && r.body.role === "auditor");

  // ── suspending an organization locks its members out
  r = await call(boss, `/platform/organizations/${acmeId}`, { method: "PATCH", json: { status: "suspended" } });
  ok("superadmin suspends the organization", r.status === 200 && r.body.status === "suspended");
  r = await call(aAuditor, "/auth/me");
  ok("members of a suspended organization have no role", r.body.role === null && r.body.organization?.status === "suspended");
  r = await call(aAuditor, `/analysis/job/${acmeJobId}`);
  ok("…and cannot read its data (404)", r.status === 404);
  r = await upload(aAuditor, csv);
  ok("…or upload (403, ORG_SUSPENDED)", r.status === 403 && r.body.code === "ORG_SUSPENDED");
  r = await call(boss, `/platform/organizations/${acmeId}`, { method: "PATCH", json: { status: "active" } });
  r = await call(aAuditor, `/analysis/job/${acmeJobId}?limit=1`);
  ok("reactivated organization works again", r.status === 200 && r.body.total > 0);
  r = await call(boss, `/platform/organizations/${acmeId}`, { method: "PATCH", json: { name: `${acmeName} Ltd` } });
  const me = (await call(aAnalyst, "/auth/me")).body;
  ok("renaming shows up for members at once", r.status === 200 && me.organization?.name === `${acmeName} Ltd`);

  // ── self-registration waits for an organization
  const newEmail = `newcomer-${stamp}@test.dev`;
  r = await fetch(`${API}/auth/register`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: newEmail, password: PASS, role: "admin" }) });
  ok("self-registration succeeds", r.status === 200);
  const nc = await token(newEmail);
  r = await call(nc, "/auth/me");
  ok("a self-registered account is in no organization (asked role ignored)", r.body.role === null && r.body.organization === null && r.body.superadmin === false);
  r = await call(nc, "/dashboard/overview");
  ok("…sees no data", r.status === 200 && r.body.totals.jobCount === 0);
  r = await call(nc, "/cases");
  ok("…and is told to ask for access (403, NO_ORGANIZATION)", r.status === 403 && r.body.code === "NO_ORGANIZATION");
  r = await call(boss, "/platform/unassigned");
  const waiting = (r.body || []).find((u) => u.email === newEmail);
  ok("superadmin sees the account waiting for an organization", r.status === 200 && !!waiting);
  r = await call(boss, `/platform/organizations/${acmeId}/members`, { method: "POST", json: { email: newEmail, role: "analyst" } });
  ok("superadmin places it in Acme (no password needed)", r.status === 201 && r.body.created === false);
  r = await call(nc, "/auth/me");
  ok("it now works in Acme as analyst", r.body.role === "analyst" && r.body.organization?.id === acmeId);
  r = await call(nc, `/analysis/job/${acmeJobId}?limit=1`);
  ok("…and sees Acme's data", r.status === 200 && r.body.total > 0);
  r = await call(boss, `/platform/organizations/${acmeId}/members/${waiting.id}`, { method: "DELETE" });
  ok("superadmin takes it out of the organization again (account kept)", r.status === 200 && r.body.accountDeleted === false);
  r = await call(nc, `/analysis/job/${acmeJobId}?limit=1`);
  ok("…after which it sees nothing (404)", r.status === 404);

  // ── organizations with data cannot be deleted; empty ones can
  r = await call(boss, `/platform/organizations/${acmeId}`, { method: "DELETE" });
  ok("an organization with analyses cannot be deleted (409)", r.status === 409 && r.body.code === "HAS_DATA");
  r = await call(boss, `/platform/organizations/${defaultOrg.id}`, { method: "DELETE" });
  ok("the Default organization cannot be deleted (400)", r.status === 400);
  const tempAdmin = `temp-admin-${stamp}@test.dev`;
  r = await call(boss, "/platform/organizations", { method: "POST", json: { name: `Temp ${stamp}`, admin: { email: tempAdmin, password: PASS } } });
  const tempId = r.body.orgId;
  r = await call(boss, `/platform/organizations/${tempId}`, { method: "DELETE" });
  ok("an empty organization can be deleted", r.status === 200 && r.body.membersDetached === 1);
  r = await call(await token(tempAdmin), "/auth/me");
  ok("its admin keeps the account, without an organization", r.status === 200 && r.body.organization === null);

  // ── the platform overview
  r = await call(boss, "/platform/organizations");
  const acme = (r.body || []).find((o) => o.orgId === acmeId);
  const def = (r.body || []).find((o) => o.isDefault);
  ok("organization list shows members and analyses", !!acme && acme.members.total === 3 && acme.analyses === acmeAnalyses && acme.members.admin === 1, JSON.stringify(acme?.members));
  ok("Default organization is listed with its data", !!def && def.analyses >= 1 && def.members.total >= 3);

  // ── superadmins
  r = await call(boss, "/platform/superadmins", { method: "POST", json: { email: acmeAdminEmail } });
  ok("superadmin grants platform access to another account", r.status === 201);
  r = await call(aAdmin, "/auth/me");
  ok("that account is superadmin AND still Acme's admin", r.body.superadmin === true && r.body.role === "admin" && r.body.organization?.id === acmeId);
  r = await call(aAdmin, "/dashboard/overview");
  ok("…and still sees only Acme's data", r.body.totals?.jobCount === acmeAnalyses, `jobCount=${r.body.totals?.jobCount} expected=${acmeAnalyses}`);
  r = await call(boss, `/platform/superadmins/${encodeURIComponent(acmeAdminEmail)}`, { method: "DELETE" });
  ok("platform access is taken away again", r.status === 200);
  r = await call(boss, `/platform/superadmins/${encodeURIComponent("boss@test.dev")}`, { method: "DELETE" });
  ok("a superadmin set in SUPERADMIN_EMAILS cannot be removed from the console (400)", r.status === 400);

  finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
