// End-to-end test of multi-currency support: every amount gets a US Dollar value, currencies the AI model was not
// trained with are scored in US Dollar, amount rules work across currencies and in the organization's base currency,
// and the currency settings are governed (admin only, reason, audit log, per organization).
// Needs the same running stack as smoke.js (fake Supabase, backend, engine).
//   node tests/e2e/currency.js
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
const near = (a, b, tol = 0.01) => Number.isFinite(a) && Math.abs(a - b) <= Math.abs(b) * tol + 1e-6;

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
async function upload(t, file) {
  const fd = new FormData();
  fd.append("file", new Blob([fs.readFileSync(file)]), path.basename(file));
  fd.append("allowDuplicate", "true");
  return call(t, "/upload", { method: "POST", body: fd });
}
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

// ── a file with payments in many currencies, some the model knows, some it does not, one nobody knows ──
const acct = (p) => `${p}${stamp.slice(-5).toUpperCase()}`.padEnd(9, "0").slice(0, 9);
const A = {
  pk: acct("P1"), pkTo: acct("P2"), ae: acct("U1"), aeTo: acct("U2"), x: acct("X1"), xTo: acct("X2"),
  smallPk: acct("S1"), bigPk: acct("S2"), passIn: acct("T1"), pass: acct("T2"), passOut: acct("T3"), zz: acct("Z1"),
};
const t0 = Date.UTC(2022, 8, 5, 8, 0);
const ts = (min) => {
  const d = new Date(t0 + min * 60000);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}/${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
};
function file(name, extra = []) {
  const lines = [];
  const row = (min, from, to, paid, payCur, recv = paid, recvCur = payCur, fmt = "Wire") =>
    lines.push([min, `${ts(min)},12,${from},34,${to},${recv},${recvCur},${paid},${payCur},${fmt},0`]);
  // background so the file looks like a normal analysis
  for (let i = 0; i < 300; i++) row(i * 7, acct(`B${i % 40}`), acct(`C${(i * 7) % 40}`), 200 + ((i * 37) % 900), "US Dollar");
  row(30, A.pk, A.pkTo, 500000, "PKR"); // 500,000 PKR ≈ 1,800 USD
  row(40, A.ae, A.aeTo, 3672, "UAE Dirham"); // written as a name ≈ 1,000 USD
  row(50, A.x, A.xTo, 1000, "XYZ"); // a currency nobody knows
  row(60, acct("E1"), acct("E2"), 900, "Euro", 972, "US Dollar"); // cross-currency, model currencies
  // 4 payments of 9,500 PKR: far below any reporting limit in US Dollar → must NOT be structuring with base USD
  for (let i = 0; i < 4; i++) row(70 + i * 20, A.smallPk, acct(`R${i}`), 9500, "PKR");
  // 3 payments of 1,900,000 PKR: just below a 2,000,000 PKR limit → structuring when the base is PKR
  for (let i = 0; i < 3; i++) row(200 + i * 20, A.bigPk, acct(`Q${i}`), 1900000, "PKR");
  // pass-through across currencies: 10,000 EUR in (≈ 10,800 USD), 10,700 USD out the same day
  row(300, A.passIn, A.pass, 10000, "Euro");
  row(420, A.pass, A.passOut, 10700, "US Dollar");
  for (const f of extra) f(row);
  lines.sort((a, b) => a[0] - b[0]);
  const p = path.join(os.tmpdir(), `deepguard-${name}-${stamp}.csv`);
  fs.writeFileSync(
    p,
    ["Timestamp,From Bank,Account,To Bank,Account,Amount Received,Receiving Currency,Amount Paid,Payment Currency,Payment Format,Is Laundering", ...lines.map((l) => l[1])].join("\n") + "\n",
  );
  return p;
}
const has = (rows, account, code) => rows.some((t) => t.account === account && (t.ruleHits || []).includes(code));

(async () => {
  const admin = await token("admin@test.dev");
  const auditor = await token("auditor@test.dev");
  const analyst = await token("analyst@test.dev");
  const boss = await token("boss@test.dev");
  const files = [];

  // ── settings and their governance
  let r = await call(analyst, "/currency");
  const list = r.body.currencies || [];
  ok("every role can read the currency settings", r.status === 200 && list.length >= 80, `${list.length} currencies`);
  ok("the model's 15 training currencies are marked", list.filter((c) => c.model).length === 15);
  ok("Pakistani Rupee, UAE Dirham and Taka are known", ["PKR", "AED", "BDT"].every((c) => list.some((x) => x.code === c)));
  const startBase = r.body.base;
  r = await call(analyst, "/currency", { method: "PUT", json: { base: "PKR", reason: "trying it" } });
  ok("an analyst cannot change them (403)", r.status === 403);
  r = await call(auditor, "/currency", { method: "PUT", json: { base: "PKR", reason: "trying it" } });
  ok("an auditor cannot change them (403)", r.status === 403);
  r = await call(admin, "/currency", { method: "PUT", json: { base: "PKR" } });
  ok("a change without a reason is refused (400)", r.status === 400);
  r = await call(admin, "/currency", { method: "PUT", json: { rates: { PKR: -1 }, reason: "test run" } });
  ok("a negative rate is refused (400)", r.status === 400, r.body.error);
  r = await call(admin, "/currency", { method: "PUT", json: { rates: { USD: 2 }, reason: "test run" } });
  ok("US Dollar always stays 1 (400)", r.status === 400);
  r = await call(admin, "/currency", { method: "PUT", json: { base: "NOPE", reason: "test run" } });
  ok("an unknown base currency is refused (400)", r.status === 400);
  r = await call(admin, "/currency", { method: "PUT", json: { rates: { QQQ: 2 }, reason: "test run" } });
  ok("a rate for a currency without a name is refused (400)", r.status === 400);

  // ── 1. base USD: every amount valued in US Dollar, unknown currencies sent to the model as US Dollar
  r = await upload(auditor, files[files.push(file("currency")) - 1]);
  ok("a file with many currencies uploads", r.status === 202, JSON.stringify(r.body).slice(0, 80));
  let job = await waitJob(auditor, r.body.jobId);
  ok("its analysis completes", job?.status === "completed", job?.error);
  if (!job || job.status !== "completed") return finish();
  const c = job.currency || {};
  ok("the job records the file's currencies", c.currencies?.PKR >= 8 && c.currencies?.AED === 1 && c.currencies?.["US Dollar"] > 0, JSON.stringify(c.currencies));
  ok("PKR and AED were scored as US Dollar (the model does not know them)", c.convertedForModel?.PKR >= 8 && c.convertedForModel?.AED === 1);
  ok("Euro was not converted (the model knows it)", !c.convertedForModel?.Euro && !c.convertedForModel?.EUR);
  ok("a currency nobody knows is reported", c.unknown?.XYZ === 1);
  ok("the rates used are recorded", near(c.rates?.PKR, 0.0036) && near(c.rates?.AED, 0.2723));

  let rows = await allRows(admin, job.jobId);
  const pk = rows.find((t) => t.account === A.pk);
  ok("a PKR payment keeps its original amount and currency", pk?.amountPaid === 500000 && pk?.paymentCurrency === "PKR");
  ok("…and gets its US Dollar value", near(pk?.amountPaidUsd, 1800), String(pk?.amountPaidUsd));
  const ae = rows.find((t) => t.account === A.ae);
  ok('"UAE Dirham" written as a name is recognised as AED', ae?.paymentCurrency === "AED" && near(ae?.amountPaidUsd, 1000));
  const x = rows.find((t) => t.account === A.x);
  ok("an unknown currency keeps its name and has no US Dollar value", x?.paymentCurrency === "XYZ" && x?.amountPaidUsd == null);
  const eu = rows.find((t) => t.account === acct("E1"));
  ok("a cross-currency payment has both US Dollar values", near(eu?.amountPaidUsd, 972) && near(eu?.amountReceivedUsd, 972));
  ok("every row got a risk score", rows.every((t) => Number.isFinite(t.riskScore)));
  ok("9,500 PKR payments are not structuring under a 10,000 USD limit", !has(rows, A.smallPk, "STRUCTURING"));
  ok("pass-through is found across currencies (EUR in, USD out)", has(rows, A.pass, "PASS_THROUGH"));

  // ── 2. base PKR: the rule limits are in Pakistani Rupees
  const triageBefore = (await call(admin, "/triage/settings")).body.settings;
  r = await call(admin, "/currency", { method: "PUT", json: { base: "PKR", reason: "e2e: this bank reports in PKR" } });
  ok("the admin sets the base currency to PKR", r.status === 200 && r.body.base === "PKR");
  r = await call(admin, "/triage/settings", {
    method: "PUT",
    json: { rules: { STRUCTURING: { enabled: true, limit: 2000000, band: 0.1, minCount: 3 } }, reason: "e2e: PKR reporting limit" },
  });
  ok("the structuring limit is set to 2,000,000 (PKR)", r.status === 200);
  r = await upload(auditor, files[files.push(file("currency-pkr")) - 1]);
  job = await waitJob(auditor, r.body.jobId);
  ok("the second analysis completes", job?.status === "completed");
  rows = await allRows(admin, job.jobId);
  ok("1,900,000 PKR payments are structuring under a 2,000,000 PKR limit", has(rows, A.bigPk, "STRUCTURING"));
  ok("…and the small PKR payments still are not", !has(rows, A.smallPk, "STRUCTURING"));
  ok("the job records the base currency", job.currency?.base === "PKR");

  // ── 3. an organization's own currency and own rate
  r = await call(admin, "/currency", { method: "PUT", json: { names: { ZZC: "Zed Coin" }, rates: { ZZC: 2.5, PKR: 0.004 }, reason: "e2e: add Zed Coin, new PKR rate" } });
  ok("the admin adds an own currency and changes a rate", r.status === 200 && r.body.currencies.some((x) => x.code === "ZZC" && x.custom && x.usd === 2.5));
  ok("…the changed rate is marked", r.body.currencies.find((x) => x.code === "PKR")?.changed === true);
  r = await upload(auditor, files[files.push(file("currency-own", [(row) => row(500, A.zz, acct("Z2"), 400, "Zed Coin")])) - 1]);
  job = await waitJob(auditor, r.body.jobId);
  rows = await allRows(admin, job.jobId);
  const zz = rows.find((t) => t.account === A.zz);
  ok("a payment in the own currency is recognised by its name", zz?.paymentCurrency === "ZZC" && near(zz?.amountPaidUsd, 1000));
  ok("…and was scored as US Dollar", job.currency?.convertedForModel?.ZZC === 1);
  ok("the new PKR rate is used for new files", near(rows.find((t) => t.account === A.pk)?.amountPaidUsd, 2000));
  const logs = (await call(admin, "/admin/audit?limit=30")).body;
  const entry = (logs.entries || logs.logs || []).find((l) => l.action === "currency_settings_changed");
  ok("currency changes are in the audit log with old and new values", !!entry && (entry.details?.change?.after?.rates?.PKR === 0.004 || JSON.stringify(entry).includes("0.004")));

  // ── 4. another organization is not affected
  const org = (await call(boss, "/platform/organizations", { method: "POST", json: { name: `Currency Bank ${stamp}`, admin: { email: `cur-admin-${stamp}@test.dev`, password: PASS } } })).body;
  const other = await token(`cur-admin-${stamp}@test.dev`);
  r = await call(other, "/currency");
  ok("another organization keeps US Dollar as base and the default rates", r.status === 200 && r.body.base === "USD" && r.body.currencies.find((x) => x.code === "PKR")?.usd === 0.0036);
  ok("…and does not see the own currency", !r.body.currencies.some((x) => x.code === "ZZC"));
  if (org?.orgId) await call(boss, `/platform/organizations/${org.orgId}`, { method: "DELETE" });

  // ── restore
  r = await call(admin, "/currency", { method: "PUT", json: { base: startBase || "USD", rates: { PKR: null, ZZC: null }, names: { ZZC: null }, reason: "e2e: restore the defaults" } });
  ok("the admin puts everything back", r.status === 200 && r.body.base === (startBase || "USD") && !r.body.currencies.some((x) => x.code === "ZZC") && r.body.currencies.find((x) => x.code === "PKR")?.usd === 0.0036);
  await call(admin, "/triage/settings", { method: "PUT", json: { ...triageBefore, reason: "e2e: restore triage settings" } });
  for (const f of files) fs.rmSync(f, { force: true });
  finish();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
