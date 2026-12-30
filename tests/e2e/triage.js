// End-to-end test of alert triage: AML rules, P1/P2/P3 priorities, the capacity worklist, the per-account view,
// suppressions and the settings governance. Needs the same running stack as smoke.js (fake Supabase, backend, engine).
//   node tests/e2e/triage.js
const fs = require("fs");
const os = require("os");
const path = require("path");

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
  const headers = { Authorization: `Bearer ${t}` };
  if (opt.json) {
    headers["Content-Type"] = "application/json";
    opt.body = JSON.stringify(opt.json);
  }
  const r = await fetch(API + p, { ...opt, headers });
  const ct = r.headers.get("content-type") || "";
  return { status: r.status, body: ct.includes("json") ? await r.json() : await r.text() };
}
async function upload(t, file, again = true) {
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)]), path.basename(file));
  if (again) fd.append("allowDuplicate", "true"); // the tests analyse the same file several times on purpose
  return call(t, "/upload", { method: "POST", body: fd });
}
// every transaction of an analysis (the API pages by at most 200)
async function allRows(t, jobId) {
  const out = [];
  for (let page = 1; page < 1000; page++) {
    const x = (await call(t, `/analysis/job/${jobId}?page=${page}&limit=200`)).body;
    out.push(...(x.transactions || []));
    if (!x.transactions?.length || out.length >= x.total) break;
  }
  return out;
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

// ── a file with one textbook example of every AML scenario, inside ordinary background traffic ──
let seed = 11;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const acct = (p) => `${p}${stamp.slice(-4).toUpperCase()}`.padEnd(9, "0").slice(0, 9);
const A = {
  struct: acct("5A"), fanOut: acct("F0"), fanIn: acct("F1"), rtA: acct("A1"), rtB: acct("B1"),
  cy: ["D1", "D2", "D3", "D4"].map(acct), no: ["E1", "E2", "E3"].map(acct),
  passIn: acct("C1"), pass: acct("C2"), passOut: acct("C3"),
};
const t0 = Date.UTC(2022, 8, 5, 8, 0);
const ts = (min) => {
  const d = new Date(t0 + min * 60000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
const rows = [];
const row = (min, from, to, amt, fmt = "Wire", cur = "US Dollar") => rows.push([min, `${ts(min)},12,${from},34,${to},${amt},${cur},${amt},${cur},${fmt},0`]);
// background: 3000 random transfers among 600 accounts over 4 days
const bg = Array.from({ length: 600 }, (_, i) => `9${(0x1000000 + i * 7919).toString(16).toUpperCase()}`.slice(0, 9));
for (let i = 0; i < 3000; i++) row(Math.floor(rnd() * 4 * 1440), bg[Math.floor(rnd() * 600)], bg[Math.floor(rnd() * 600)], Math.round(Math.exp(6 + 2 * rnd()) * 100) / 100, ["ACH", "Cheque", "Credit Card", "Wire"][Math.floor(rnd() * 4)]);
// STRUCTURING: 4 payments just below 10,000 within a few hours
for (let i = 0; i < 4; i++) row(60 + i * 45, A.struct, bg[i], 9400 + i * 150, "Cash");
// FAN_OUT: one account pays 7 different accounts in a day
for (let i = 0; i < 7; i++) row(120 + i * 30, A.fanOut, bg[100 + i], 2500 + i * 10);
// FAN_IN: 7 different accounts pay one account in a day
for (let i = 0; i < 7; i++) row(200 + i * 30, bg[200 + i], A.fanIn, 1800 + i * 10);
// ROUND_TRIP: A → B, then B → A
row(300, A.rtA, A.rtB, 25000);
row(900, A.rtB, A.rtA, 24800);
// CYCLE: D1 → D2 → D3 → D4 → D1 over two days, switching to Euro on the way
row(600, A.cy[0], A.cy[1], 20000);
row(1500, A.cy[1], A.cy[2], 16500, "Wire", "Euro");
row(2400, A.cy[2], A.cy[3], 18800);
row(3300, A.cy[3], A.cy[0], 18000);
// the same shape, but paid in the wrong order: not a cycle
row(2700, A.no[0], A.no[1], 7000);
row(1700, A.no[1], A.no[2], 7000);
row(700, A.no[2], A.no[0], 7000);
// PASS_THROUGH: 50,000 in, 49,000 out the same day
row(400, A.passIn, A.pass, 50000);
row(520, A.pass, A.passOut, 49000);
rows.sort((a, b) => a[0] - b[0]);
const csv = path.join(os.tmpdir(), `deepguard-triage-${stamp}.csv`);
fs.writeFileSync(
  csv,
  ["Timestamp,From Bank,Account,To Bank,Account,Amount Received,Receiving Currency,Amount Paid,Payment Currency,Payment Format,Is Laundering", ...rows.map((r) => r[1])].join("\n") + "\n",
);

(async () => {
  const admin = await token("admin@test.dev");
  const auditor = await token("auditor@test.dev");
  const analyst = await token("analyst@test.dev");
  const boss = await token("boss@test.dev");

  // ── settings and their governance
  let r = await call(analyst, "/triage/settings");
  ok("every role can read the triage settings", r.status === 200 && r.body.settings?.dailyCapacity > 0 && !!r.body.rules?.STRUCTURING);
  const before = r.body.settings;
  r = await call(analyst, "/triage/settings", { method: "PUT", json: { dailyCapacity: 10, reason: "trying" } });
  ok("an analyst cannot change them (403)", r.status === 403);
  r = await call(auditor, "/triage/settings", { method: "PUT", json: { dailyCapacity: 10, reason: "trying" } });
  ok("an auditor cannot change them (403)", r.status === 403);
  r = await call(admin, "/triage/settings", { method: "PUT", json: { dailyCapacity: 10 } });
  ok("a change without a reason is refused (400)", r.status === 400);
  r = await call(admin, "/triage/settings", { method: "PUT", json: { dailyCapacity: -3, reason: "test run" } });
  ok("an invalid capacity is refused (400)", r.status === 400, r.body.error);
  r = await call(admin, "/triage/settings", { method: "PUT", json: { rules: { NOPE: { enabled: true } }, reason: "test run" } });
  ok("an unknown rule is refused (400)", r.status === 400);
  r = await call(admin, "/triage/settings", {
    method: "PUT",
    json: { dailyCapacity: 6, windowHours: 24, reason: "e2e: small capacity to test the worklist", rules: { STRUCTURING: { limit: 10000, band: 0.1, minCount: 3 } } },
  });
  ok("the admin changes capacity with a reason", r.status === 200 && r.body.settings.dailyCapacity === 6);
  const logs = (await call(admin, "/admin/audit?limit=20")).body;
  const logRows = logs.entries || logs.logs || logs;
  ok("the change is in the audit log", Array.isArray(logRows) && logRows.some((l) => l.action === "triage_settings_changed"));

  // ── an analysis with one example of every scenario
  r = await upload(auditor, csv);
  ok("the scenario file uploads", r.status === 202, JSON.stringify(r.body).slice(0, 80));
  const job = await waitJob(auditor, r.body.jobId);
  ok("its analysis completes", job?.status === "completed");
  if (!job || job.status !== "completed") return finish();
  const jobId = job.jobId;
  ok("the job records the triage result", !!job.triage && job.triage.ruleHits && !job.triage.error, JSON.stringify(job.triage || {}).slice(0, 160));

  const all = await allRows(admin, jobId);
  ok("all transactions of the analysis were read", all.length === job.totalTransactions, `${all.length} of ${job.totalTransactions}`);
  const hit = (from, to, code) => all.some((t) => t.account === from && (!to || t.toAccount === to) && (t.ruleHits || []).includes(code));
  ok("STRUCTURING: payments just under the limit are caught", hit(A.struct, null, "STRUCTURING"));
  ok("FAN_OUT: one account paying 7 others is caught", hit(A.fanOut, null, "FAN_OUT"));
  ok("FAN_IN: 7 accounts paying one is caught", all.some((t) => t.toAccount === A.fanIn && (t.ruleHits || []).includes("FAN_IN")));
  ok("ROUND_TRIP: A → B → A is caught (both legs)", hit(A.rtA, A.rtB, "ROUND_TRIP") && hit(A.rtB, A.rtA, "ROUND_TRIP"));
  ok("CYCLE: money going round four accounts is caught (every leg)", A.cy.every((a, i) => hit(a, A.cy[(i + 1) % 4], "CYCLE")));
  ok("…and is an alert whatever the model's score", all.filter((t) => A.cy.includes(t.account)).every((t) => t.priority >= 2 && (t.isFraud || t.ruleAlert)));
  ok("…but the same shape in the wrong order is not a cycle", !A.no.some((a) => hit(a, null, "CYCLE")));
  ok("PASS_THROUGH: money out ≈ money in is caught", hit(A.pass, A.passOut, "PASS_THROUGH"));
  ok("…but the money coming in is not marked as pass-through", !hit(A.passIn, A.pass, "PASS_THROUGH"));
  const quiet = all.filter((t) => !t.ruleHits?.length).length;
  ok("most ordinary transfers match no rule", quiet > all.length * 0.5, `${quiet} of ${all.length} match none`);
  ok("the model's decision is unchanged (rules never set isFraud)", all.filter((t) => t.isFraud).length === job.flaggedCount);

  // priorities follow the policy
  const s = (await call(admin, "/triage/settings")).body.settings;
  const bad = all.filter((t) => {
    const rules = (t.ruleHits || []).length;
    if (t.isFraud) return t.priority !== (t.riskScore >= s.escalateScore || rules >= 2 ? 3 : 2);
    if ((t.ruleHits || []).includes("CYCLE")) return t.priority !== 2 || !t.ruleAlert;
    if (t.riskLevel === "Medium") return t.priority !== (rules ? 2 : 1) || !!t.ruleAlert !== rules > 0;
    return t.priority !== undefined || t.ruleAlert;
  });
  ok("every transaction has the priority the policy gives it", bad.length === 0, bad.slice(0, 2).map((t) => `${t.transactionId}:${t.riskLevel}/${t.priority}`).join(" "));

  // ── the queue: model alerts + rule alerts, most urgent first
  r = await call(admin, `/cases?queue=untriaged&jobId=${jobId}&limit=100`);
  const queue = r.body.items || [];
  const expected = all.filter((t) => t.isFraud || t.ruleAlert).length;
  ok("the queue holds the model alerts plus the rule alerts", r.body.total === expected, `queue ${r.body.total}, expected ${expected}`);
  const sorted = queue.every((x, i) => i === 0 || (queue[i - 1].priority || 0) > (x.priority || 0) || ((queue[i - 1].priority || 0) === (x.priority || 0) && queue[i - 1].riskScore >= x.riskScore));
  ok("…sorted P1 first, then by score", sorted);
  ok("…and each row carries its priority and rules", queue.every((x) => [2, 3].includes(x.priority) && Array.isArray(x.ruleHits ?? [])));

  // ── ordered by expected loss (amount in USD × risk score)
  for (const path of [`/cases?queue=untriaged&jobId=${jobId}&limit=100&sort=loss`, "/cases/worklist?sort=loss"]) {
    r = await call(admin, path);
    const list = r.body.items || [];
    const groups = path.includes("worklist") ? [list.filter((x) => x.priority === 3), list.filter((x) => x.priority !== 3)] : [list];
    ok(`largest expected loss first: ${path.split("?")[0]}`, list.length > 1 && groups.every((g) => g.every((x, i) => i === 0 || g[i - 1].expectedLoss >= x.expectedLoss - 1e-6)));
  }
  const euro = (await call(admin, `/cases?queue=untriaged&jobId=${jobId}&account=${A.cy[1]}`)).body.items[0];
  ok("…with other currencies converted to dollars", Math.abs(euro?.expectedLoss - (16500 * 1.1718 * euro?.riskScore) / 100) < 0.01, String(euro?.expectedLoss));

  // ── the worklist respects the team's capacity and never drops a P1
  r = await call(admin, "/cases/worklist");
  const w = r.body;
  ok("worklist answers", r.status === 200 && Array.isArray(w.items), JSON.stringify({ ...w, items: undefined }).slice(0, 200));
  const p1 = w.items.filter((x) => x.priority === 3).length;
  ok("every P1 alert is on today's list", p1 === Math.min(w.p1Total, 500));
  ok("the list is no longer than the remaining capacity (unless P1s need more)", w.shown <= Math.max(w.remainingToday, p1));
  ok("everything else is counted as backlog, nothing is lost", w.shown + w.backlog === w.total);

  // ── one investigation per account
  r = await call(admin, "/cases/accounts?limit=100");
  ok("alerts grouped per sender account", r.status === 200 && r.body.items.length > 0 && r.body.items.every((a) => a.alerts >= 1 && a.account));
  const grouped = r.body.items.reduce((n, a) => n + a.alerts, 0);
  const openAlerts = (await call(admin, "/cases?queue=untriaged&limit=1")).body.total;
  ok("fewer accounts than alerts to look at", r.body.total <= openAlerts, `${r.body.total} accounts for ${openAlerts}+ alerts (${grouped} in the first page)`);
  const firstAcct = r.body.items[0].account;
  r = await call(admin, `/cases?queue=untriaged&account=${encodeURIComponent(firstAcct)}&limit=100`);
  ok("an account's alerts can be listed together (for one bulk decision)", r.status === 200 && r.body.items.every((x) => x.account === firstAcct));

  // ── the riskiest accounts
  r = await call(admin, `/accounts?jobId=${jobId}&limit=100`);
  const risky = r.body.items || [];
  ok("accounts are ranked by risk score", r.status === 200 && risky.length > 0 && risky.every((a, i) => a.rank === i + 1 && (i === 0 || risky[i - 1].score >= a.score)));
  ok("…both sides of every alert are in the list", queue.every((x) => [x.account, x.toAccount].every((a) => risky.some((y) => y.account === a))) || r.body.total > 100);
  const prof = (await call(admin, `/accounts/${risky[0].account}?jobId=${jobId}`)).body.risk;
  ok("…and the account's own page shows the same score", prof.score === risky[0].score && prof.level === risky[0].level && prof.total === risky[0].total, `${prof.score} / ${risky[0].score}`);
  r = await call(admin, `/accounts?jobId=${jobId}&q=${A.cy[0].toLowerCase()}`);
  ok("an account can be searched", r.body.total === 1 && r.body.items[0].account === A.cy[0] && r.body.items[0].rules.includes("CYCLE"));

  // ── an auditor works on their own uploads only; a superadmin viewing the organization only reads
  const adminUp = await upload(admin, csv);
  const adminJob = (await waitJob(admin, adminUp.body.jobId))?.jobId;
  const jobsSeen = async (t) => {
    const [wl, ac, q] = await Promise.all([call(t, "/cases/worklist"), call(t, "/cases/accounts?limit=100"), call(t, "/cases?queue=untriaged&limit=100")]);
    const risk = await call(t, "/accounts?limit=1&q=" + A.cy[0]);
    const files = (await call(t, `/accounts/${A.cy[0]}`)).body.jobs?.length;
    return { files, risk: risk.body.items[0]?.total, worklist: wl.body.items.map((x) => x.jobId), accounts: ac.body.items.flatMap((x) => x.jobs), queue: q.body.items.map((x) => x.jobId) };
  };
  const [seenAdmin, seenAuditor] = [await jobsSeen(admin), await jobsSeen(auditor)];
  ok("the admin sees the alerts of both files", !!adminJob && [adminJob, jobId].every((j) => seenAdmin.accounts.includes(j)));
  ok("account scores count only the files a person may see", seenAuditor.risk === 2 && seenAuditor.files === 1 && seenAdmin.files === 2, `auditor ${seenAuditor.files} file, admin ${seenAdmin.files} files`);

  // ── the same data uploaded twice counts once
  ok("a transfer that is in two uploads counts once in the list", seenAdmin.risk === 2, String(seenAdmin.risk));
  const [one, both] = [(await call(admin, `/accounts/${A.cy[0]}?jobId=${jobId}`)).body, (await call(admin, `/accounts/${A.cy[0]}`)).body];
  const same = (k) => JSON.stringify(one[k]) === JSON.stringify(both[k]);
  ok("…and on the account's page", ["risk", "sent", "received", "topReceivers", "topSenders", "timeline", "formats"].every(same) && both.flaggedTransactions.length === one.flaggedTransactions.length && one.repeated === 0 && both.repeated === 2, JSON.stringify({ one: one.risk, both: both.risk, repeated: both.repeated }));

  // ── a second upload of the same content is noticed, whatever the file is called
  const copy = path.join(os.tmpdir(), `renamed-${stamp}.csv`);
  fs.copyFileSync(csv, copy);
  r = await upload(admin, copy, false);
  ok("a renamed copy of an earlier file is refused with a question (409)", r.status === 409 && r.body.code === "DUPLICATE_FILE" && r.body.earlier.jobId === adminJob, r.body.error);
  r = await upload(auditor, copy, false);
  ok("…an auditor is only told about their own upload", r.status === 409 && r.body.earlier.jobId === jobId);
  // one ordinary row first (so every row number shifts) and one payment that is really in the file twice
  const extra = `${ts(0)},12,${bg[0]},34,${bg[1]},55.5,US Dollar,55.5,US Dollar,ACH,0`;
  const twin = `${ts(3400)},12,${A.cy[0]},34,${A.no[0]},70,US Dollar,70,US Dollar,ACH,0`;
  const [head, ...body] = fs.readFileSync(csv, "utf8").trim().split("\n");
  fs.writeFileSync(copy, [head, extra, ...body, twin, twin].join("\n") + "\n");
  r = await upload(auditor, copy, false);
  ok("a file with other content is accepted without a question", r.status === 202);
  await waitJob(auditor, r.body.jobId);
  const mixed = (await call(admin, `/accounts/${A.cy[0]}`)).body;
  ok("overlapping files: shared transfers count once, equal rows inside one file all count", mixed.risk.total === 4 && mixed.jobs.length === 3 && mixed.repeated === 4, JSON.stringify({ total: mixed.risk.total, files: mixed.jobs.length, repeated: mixed.repeated }));
  fs.rmSync(copy, { force: true });

  for (const k of ["worklist", "accounts", "queue"]) ok(`the auditor's ${k} never shows the admin's file`, seenAuditor[k].length > 0 && !seenAuditor[k].includes(adminJob));
  const orgId = (await call(admin, "/auth/me")).body.organization.id;
  const view = (p, method = "GET", body) => fetch(API + p, { method, headers: { Authorization: `Bearer ${boss}`, "X-View-Org": orgId, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  ok("a superadmin viewing the organization sees its worklist", (await view("/cases/worklist")).status === 200);
  ok("…but cannot change its triage settings (403)", (await view("/triage/settings", "PUT", { dailyCapacity: 9, reason: "viewing only" })).status === 403);

  // ── suppressions: hide a known-good pattern, never a P1
  const p2alert = queue.find((x) => x.priority === 2);
  const p1alert = queue.find((x) => x.priority === 3);
  if (p2alert) {
    r = await call(auditor, "/triage/suppressions", { method: "POST", json: { account: p2alert.account, reason: "trying", days: 30 } });
    ok("an auditor cannot add a suppression (403)", r.status === 403);
    r = await call(admin, "/triage/suppressions", { method: "POST", json: { account: p2alert.account, days: 30 } });
    ok("a suppression needs a reason (400)", r.status === 400);
    r = await call(admin, "/triage/suppressions", { method: "POST", json: { account: p2alert.account, reason: "x", days: 400 } });
    ok("a suppression cannot last longer than 180 days (400)", r.status === 400);
    r = await call(admin, "/triage/suppressions", { method: "POST", json: { account: p2alert.account, reason: "e2e: vetted payroll account", days: 30 } });
    ok("the admin suppresses a vetted account", r.status === 201 && r.body.active);
    const suppId = r.body.id;
    r = await call(admin, `/cases?queue=untriaged&account=${encodeURIComponent(p2alert.account)}&limit=100`);
    ok("its P2 alerts leave the queue at once", r.body.items.every((x) => x.priority === 3), `${r.body.items.length} left`);
    // another organization cannot see or remove it
    const org = (await call(boss, "/platform/organizations", { method: "POST", json: { name: `Triage Bank ${stamp}`, admin: { email: `triage-admin-${stamp}@test.dev`, password: PASS } } })).body;
    const other = await token(`triage-admin-${stamp}@test.dev`);
    r = await call(other, "/triage/suppressions");
    ok("another organization does not see the suppression", r.status === 200 && !r.body.some((x) => x.id === suppId));
    r = await call(other, `/triage/suppressions/${suppId}`, { method: "DELETE" });
    ok("…and cannot remove it (404)", r.status === 404);
    ok("…nor any of its accounts or audit entries", (await call(other, "/accounts")).body.total === 0 && !(await call(other, "/admin/audit/filters")).body.emails.includes("auditor@test.dev"));
    r = await call(other, "/triage/settings");
    ok("…and has its own default settings", r.status === 200 && r.body.settings.dailyCapacity === 50); // the default
    r = await call(admin, `/triage/suppressions/${suppId}`, { method: "DELETE" });
    ok("the admin removes the suppression", r.status === 200);
    r = await call(admin, `/cases?queue=untriaged&account=${encodeURIComponent(p2alert.account)}&limit=100`);
    ok("…and the alerts are back", r.body.items.some((x) => x.priority === 2));
    if (org?.orgId) await call(boss, `/platform/organizations/${org.orgId}`, { method: "DELETE" });
  } else ok("there is a P2 alert to suppress", false);
  if (p1alert) {
    r = await call(admin, "/triage/suppressions", { method: "POST", json: { account: p1alert.account, reason: "e2e: try to hide a P1", days: 1 } });
    const id = r.body.id;
    r = await call(admin, `/cases?queue=untriaged&account=${encodeURIComponent(p1alert.account)}&priority=3&limit=100`);
    ok("a suppression never hides a P1 alert", r.body.items.some((x) => x.transactionId === p1alert.transactionId));
    await call(admin, `/triage/suppressions/${id}`, { method: "DELETE" });
  }

  // ── a reviewed P1 shows up in the feedback per priority; a SAR mentions rules
  const target = p1alert || p2alert;
  r = await call(auditor, `/cases/${target.jobId}/${target.transactionId}`, { method: "PATCH", json: { verdict: "confirmed_fraud", note: "e2e triage check" } });
  ok("an auditor closes an alert as confirmed fraud", r.status === 200 && r.body.case?.priority === target.priority);
  r = await call(admin, "/cases/summary");
  ok("feedback is reported per priority", Array.isArray(r.body.feedback?.byPriority) && r.body.feedback.byPriority.some((x) => x.priority === target.priority && x.confirmed >= 1));
  const ruled = queue.find((x) => x.ruleHits?.length);
  if (ruled) {
    r = await call(auditor, `/cases/${ruled.jobId}/${ruled.transactionId}/sar`);
    ok("the SAR draft names the AML rules that matched", r.status === 200 && r.body.text.includes("AML scenario rules matched"));
  }

  // ── the audit log page
  r = await call(admin, "/admin/audit?action=triage_settings_changed&limit=5");
  ok("the audit log filters by action and says why", r.body.entries.length > 0 && r.body.entries.every((e) => e.action === "triage_settings_changed") && r.body.entries[0].info.reason?.startsWith("e2e"));
  r = await call(admin, "/admin/audit?action=file_upload&email=auditor@test.dev&limit=5");
  ok("…by person, with the file name", r.body.entries.length > 0 && r.body.entries.every((e) => e.email === "auditor@test.dev") && r.body.entries[0].info.file?.endsWith(".csv"));
  const today = new Date().toISOString().slice(0, 10);
  const [now, old] = [await call(admin, `/admin/audit?from=${today}&to=${today}`), await call(admin, "/admin/audit?to=2020-01-01")];
  ok("…and by date", now.body.total > 0 && old.body.total === 0);
  r = await call(admin, "/admin/audit/filters");
  ok("the filters list people and actions", r.body.emails.includes("auditor@test.dev") && r.body.actions.includes("file_upload"));
  ok("an auditor and an analyst cannot open the audit log (403)", (await call(auditor, "/admin/audit/filters")).status === 403 && (await call(analyst, "/admin/audit")).status === 403);

  // ── turning a rule off and re-applying changes the result
  r = await call(admin, "/triage/settings", { method: "PUT", json: { rules: { STRUCTURING: { enabled: false } }, reason: "e2e: switch structuring off" } });
  r = await call(admin, "/triage/reapply", { method: "POST" });
  ok("re-applying the rules to existing analyses starts", r.status === 202 && r.body.total >= 1);
  for (let i = 0; i < 120; i++) {
    const st = (await call(admin, "/triage/reapply")).body;
    if (st?.finishedAt) break;
    await sleep(1000);
  }
  const after = await allRows(admin, jobId);
  ok("with STRUCTURING switched off, nothing is marked as structuring", after.length > 0 && !after.some((t) => (t.ruleHits || []).includes("STRUCTURING")));
  ok("…while the other rules still work", after.some((t) => (t.ruleHits || []).includes("FAN_OUT")));
  // restore the defaults for other test runs
  await call(admin, "/triage/settings", { method: "PUT", json: { ...before, reason: "e2e: restore settings" } });
  await call(admin, "/triage/reapply", { method: "POST" });
  for (let i = 0; i < 120; i++) {
    const st = (await call(admin, "/triage/reapply")).body;
    if (st?.finishedAt) break;
    await sleep(1000);
  }
  fs.rmSync(csv, { force: true });
  finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
