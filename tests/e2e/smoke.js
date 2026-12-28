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
