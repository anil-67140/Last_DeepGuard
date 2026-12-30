// End-to-end API smoke test of a running DeepGuard stack (backend + AI engine + MongoDB [+ Redis]).
// Auth comes from tests/e2e/fake-supabase.js. Used by CI (.github/workflows/ci.yml); run locally the same way:
//   node tests/e2e/fake-supabase.js &   (backend .env: SUPABASE_URL=http://127.0.0.1:54321)
//   node tests/e2e/smoke.js
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const API = process.env.API_URL || "http://127.0.0.1:4000/api";
const AUTH = process.env.FAKE_SUPABASE_URL || "http://127.0.0.1:54321";
const results = [];
const ok = (name, cond, extra = "") => {
  results.push(!!cond);
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? `  — ${extra}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function token(email) {
  const r = await fetch(`${AUTH}/auth/v1/token?grant_type=password`, { method: "POST", body: JSON.stringify({ email, password: "password123" }) });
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
async function upload(t, file, again = true) {
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)]), path.basename(file));
  if (again) fd.append("allowDuplicate", "true"); // the tests analyse the same file several times on purpose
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

(async () => {
  for (let i = 0; i < 60; i++) {
    try {
      if ((await fetch(API + "/health")).ok) break;
    } catch {}
    await sleep(2000);
  }
  const csv = path.join(os.tmpdir(), `deepguard-smoke-${Date.now()}.csv`);
  execFileSync(process.execPath, [path.join(__dirname, "make-csv.js"), csv, process.env.SMOKE_ROWS || "6000"]);

  const admin = await token("admin@test.dev");
  const auditor = await token("auditor@test.dev");
  const analyst = await token("analyst@test.dev");
  const boss = await token("boss@test.dev"); // platform superadmin (SUPERADMIN_EMAILS): backups hold every organization

  let r = await call("bad-token", "/dashboard/overview");
  ok("rejects a bad token", r.status === 401);
  r = await upload(analyst, csv);
  ok("analyst cannot upload", r.status === 403);

  r = await upload(auditor, csv);
  ok("upload accepted", r.status === 202, JSON.stringify(r.body));
  const job = await waitJob(auditor, r.body.jobId);
  ok("job completes", job?.status === "completed", `${job?.status} ${job?.errorMessage || ""} rows=${job?.totalTransactions} flagged=${job?.flaggedCount}`);
  if (!job || job.status !== "completed") return finish();
  const jobId = job.jobId;

  r = await call(auditor, `/analysis/job/${jobId}?filter=fraud&limit=20`);
  const flagged = r.body.transactions || [];
  const flaggedTotal = r.body.total;
  ok("flagged transactions listed", r.status === 200 && flagged.length > 0, `total=${r.body.total}`);
  if (!flagged.length) return finish(); // nothing to review: the remaining checks need at least one alert
  const demo = (await call(auditor, "/dashboard/performance")).body?.demoMode;
  if (!demo) ok("flagged rows carry SHAP", flagged.every((t) => t.shapSigned && Object.keys(t.shapSigned).length));

  r = await call(auditor, "/dashboard/overview");
  ok("dashboard overview", r.status === 200 && r.body.insights, `alerts=${r.body.recentAlerts?.length}`);

  for (const f of ["csv", "json"]) {
    r = await call(auditor, `/analysis/job/${jobId}/export?format=${f}&filter=fraud`);
    ok(`export ${f}`, r.status === 200 && (f === "json" ? Array.isArray(r.body) && r.body.length === flaggedTotal : r.body.length > 10));
  }
  if (process.env.SKIP_PDF !== "1") {
    r = await call(auditor, `/reports/generate/${jobId}`);
    ok("PDF report", r.status === 200 && String(r.body.slice(0, 4)) === "%PDF", `${r.status}`);
    r = await call(auditor, `/reports/verify/${jobId}`);
    ok("report verifies", r.status === 200, JSON.stringify(r.body).slice(0, 100));
  }

  // ── cases + investigator feedback
  const [a, b] = flagged;
  r = await call(auditor, "/cases/summary");
  ok("cases summary", r.status === 200 && r.body.untriaged >= job.flaggedCount);
  r = await call(analyst, `/cases/${jobId}/${a.transactionId}`, { method: "PATCH", json: { assignee: "me" } });
  ok("analyst cannot change cases (read-only)", r.status === 403);
  r = await call(analyst, `/cases?queue=untriaged&jobId=${jobId}`);
  ok("analyst can view the case queue", r.status === 200 && r.body.total >= 1);
  r = await call(auditor, `/cases/${jobId}/${a.transactionId}`, { method: "PATCH", json: { assignee: "me" } });
  ok("take a case", r.status === 200 && r.body.case.status === "in_review");
  r = await call(auditor, `/cases/${jobId}/${a.transactionId}`, { method: "PATCH", json: { status: "closed" } });
  ok("closing needs a verdict", r.status === 400);
  r = await call(auditor, `/cases/${jobId}/${a.transactionId}`, { method: "PATCH", json: { verdict: "confirmed_fraud", note: "smoke test" } });
  ok("verdict closes the case", r.status === 200 && r.body.case.status === "closed" && r.body.case.notes.length === 1);
  if (b) {
    r = await call(auditor, "/cases/bulk", { method: "POST", json: { items: [{ jobId, transactionId: b.transactionId }], verdict: "false_positive" } });
    ok("bulk verdict", r.status === 200 && r.body.updated === 1);
  }
  r = await call(auditor, "/cases/summary");
  ok("feedback precision", r.body.feedback.reviewed >= 1 && r.body.feedback.precision != null, JSON.stringify(r.body.feedback).slice(0, 120));
  r = await call(auditor, `/cases/${jobId}/${a.transactionId}/sar`);
  ok("SAR draft", r.status === 200 && r.body.text.includes("SUSPICIOUS ACTIVITY REPORT"));
  r = await call(auditor, "/cases/labels/export");
  ok("verdict export", r.status === 200 && String(r.body).split("\n").length >= 2);
  r = await call(analyst, `/accounts/${encodeURIComponent(a.account)}?jobId=${jobId}`);
  ok("account profile", r.status === 200 && r.body.risk && r.body.timeline.length > 0);

  // ── who sees whose file: admin + analyst see everything, an auditor only their own uploads
  r = await call(admin, `/upload/jobs/${jobId}`);
  ok("admin sees the auditor's file and who uploaded it", r.status === 200 && r.body.uploadedBy?.email === "auditor@test.dev" && r.body.uploadedBy?.role === "auditor");
  r = await call(analyst, `/upload/jobs/${jobId}`);
  ok("analyst sees the auditor's file", r.status === 200);
  r = await call(analyst, `/analysis/job/${jobId}/export?format=csv`);
  ok("analyst cannot export", r.status === 403);

  r = await upload(admin, csv);
  const own = await waitJob(admin, r.body.jobId);
  ok("admin upload completes", own?.status === "completed", own?.errorMessage || "");
  const adminJob = r.body.jobId;
  const adminTx = (await call(admin, `/analysis/job/${adminJob}?filter=fraud&limit=1`)).body.transactions[0];
  r = await call(analyst, `/analysis/job/${adminJob}?limit=1`);
  ok("analyst sees the admin's file", r.status === 200 && r.body.total > 0);

  const hidden = {
    "job status": `/upload/jobs/${adminJob}`,
    transactions: `/analysis/job/${adminJob}`,
    transaction: `/analysis/transaction/${adminTx.transactionId}?jobId=${adminJob}`,
    export: `/analysis/job/${adminJob}/export?format=csv`,
    "network export": `/analysis/job/${adminJob}/export/network?format=csv`,
    "analytics export": `/analysis/job/${adminJob}/export/analytics?format=csv`,
    graph: `/graph/transaction/${adminTx.transactionId}?jobId=${adminJob}`,
    networks: `/graph/job/${adminJob}/networks`,
    "graph account": `/graph/account/${encodeURIComponent(adminTx.account)}?jobId=${adminJob}`,
    "account profile": `/accounts/${encodeURIComponent(adminTx.account)}?jobId=${adminJob}`,
    report: `/reports/generate/${adminJob}`,
    "report verify": `/reports/verify/${adminJob}`,
    SAR: `/cases/${adminJob}/${adminTx.transactionId}/sar`,
  };
  for (const [name, url] of Object.entries(hidden)) {
    r = await call(auditor, url);
    ok(`auditor cannot open the admin's file: ${name}`, r.status === 404, `${r.status}`);
  }
  const names = async (t, url, pick) => pick((await call(t, url)).body).map((j) => j.jobId);
  const inList = await names(auditor, "/upload/jobs", (b) => b);
  ok("auditor's list has only their own files", inList.includes(jobId) && !inList.includes(adminJob));
  const onDash = await names(auditor, "/dashboard/overview", (b) => [...b.recentJobs, ...b.recentAlerts]);
  ok("auditor's dashboard has only their own files", onDash.includes(jobId) && !onDash.includes(adminJob));
  const trend = await names(auditor, "/dashboard/performance", (b) => b.recentJobsTrend);
  ok("auditor's performance page has only their own files", trend.includes(jobId) && !trend.includes(adminJob));
  const inCases = await names(auditor, "/cases?queue=untriaged&limit=100", (b) => b.items);
  ok("auditor's case queue has only their own files", !inCases.includes(adminJob));
  const adminList = await names(admin, "/upload/jobs", (b) => b);
  ok("admin's list has both files", adminList.includes(jobId) && adminList.includes(adminJob));

  r = await call(admin, `/cases/assignees?jobId=${adminJob}`);
  ok("auditor is not offered for the admin's cases", r.status === 200 && !r.body.some((p) => p.role === "auditor"));
  r = await call(admin, `/cases/${adminJob}/${adminTx.transactionId}`, { method: "PATCH", json: { assignee: { id: "22222222-2222-2222-2222-222222222222", email: "auditor@test.dev" } } });
  ok("admin's case cannot be assigned to an auditor", r.status === 409);

  // ── drift check + threshold by cost
  r = await call(auditor, `/upload/jobs/${jobId}`);
  ok("job has a drift result", ["ok", "some", "large"].includes(r.body.drift?.status) && r.body.drift.rows === r.body.totalTransactions, r.body.drift?.status);
  const before = (await call(admin, "/admin/model-config")).body;
  ok("admin gets the cost curve", before.cost_curve?.length > 50 && before.test_fraud > 0);
  const byCost = { ensemble_threshold: 0.0037, threshold_costs: { alert: 1, missed: 100 } };
  r = await call(admin, "/admin/model-config", { method: "PATCH", json: byCost });
  ok("organization admin cannot apply a threshold (403)", r.status === 403);
  r = await call(boss, "/admin/model-config", { method: "PATCH", json: { ...byCost, reason: "smoke test: threshold by cost" } });
  ok("superadmin applies a threshold by cost", r.status === 200 && r.body.threshold_costs?.missed === 100);
  r = await call(boss, "/admin/model-config", { method: "PATCH", json: { ensemble_threshold: 0.0037, threshold_costs: { alert: 0, missed: 1 }, reason: "smoke test: invalid costs" } });
  ok("a zero cost is refused", r.status === 422);
  r = await call(boss, "/admin/model-config", { method: "PATCH", json: { reason: "smoke test: restore", ensemble_threshold: before.ensemble_threshold, ...(before.threshold_costs ? { threshold_costs: before.threshold_costs } : {}) } });
  ok("threshold put back", r.body.ensemble_threshold === before.ensemble_threshold);

  // ── backup + restore
  r = await call(admin, "/admin/backups/run?wait=true", { method: "POST" });
  ok("organization admin cannot run backups (403)", r.status === 403);
  r = await call(boss, "/admin/backups/run?wait=true", { method: "POST" });
  ok("backup", (r.status === 200 || r.status === 201) && r.body.counts?.cases >= 1, JSON.stringify(r.body.counts));
  if (r.body.name) {
    const rr = await call(boss, `/admin/backups/${r.body.name}/restore?wait=true`, { method: "POST" });
    ok("restore", rr.status === 200 || rr.status === 201, JSON.stringify(rr.body).slice(0, 120));
    await call(boss, `/admin/backups/${r.body.name}`, { method: "DELETE" });
  }
  finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});

function finish() {
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed} / ${results.length} passed`);
  process.exit(passed === results.length && results.length > 0 ? 0 : 1);
}
