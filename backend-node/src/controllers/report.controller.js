const puppeteer = require("puppeteer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const axios = require("axios");
const Transaction = require("../models/Transaction.model");
const Job = require("../models/Job.model");
const { jobFilter } = require("../services/jobScope");
const { describeDrift } = require("../services/drift.service");
const { engineGet } = require("../services/engineInfo");
const {
  categoryMeaning,
  explainTransaction,
  loadFlagEvidence,
  summarizeJob,
} = require("../services/flagReasons");

// Everything that comes from an uploaded file (account ids, formats, file name...) is
// untrusted and ends up inside HTML rendered by headless Chromium: escape it.
/** One sentence about the currencies of the file, for the report (null when it was all US Dollar). */
function describeCurrencies(c) {
  if (!c || !c.currencies) return null;
  const names = Object.keys(c.currencies);
  const conv = Object.entries(c.convertedForModel || {});
  const unknown = Object.entries(c.unknown || {});
  if (names.length <= 1 && !conv.length && !unknown.length) return null;
  const parts = [`${names.length} currenc${names.length === 1 ? "y" : "ies"} in this file (${names.slice(0, 8).join(", ")}${names.length > 8 ? ", …" : ""}).`];
  if (conv.length)
    parts.push(
      `${conv.map(([k, n]) => `${k} (${n.toLocaleString()} rows)`).join(", ")} ${conv.length === 1 ? "is" : "are"} not among the 15 currencies the AI model was trained with, so these amounts were scored as their US Dollar value (rates: ${conv.map(([k]) => `1 ${k} = ${c.rates?.[k] ?? "?"} USD`).join(", ")}).`,
    );
  if (unknown.length)
    parts.push(`No rate is known for ${unknown.map(([k, n]) => `${k} (${n.toLocaleString()} rows)`).join(", ")}: those amounts are left out of US Dollar totals and amount rules.`);
  parts.push(`Amounts are compared in US Dollar at approximate reference rates; totals are shown in ${c.base || "USD"}.`);
  return parts.join(" ");
}

const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const money = (n) =>
  (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// Small shares keep their significant digits (80 of 1,015,669 is 0.0079%, not "0.0%").
const pct = (a, b) => {
  if (!(b > 0) || !a) return "0.0";
  const v = (a / b) * 100;
  return v >= 0.1 ? v.toFixed(1) : String(Number(v.toPrecision(2)));
};

const SHIELD = `<svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><path d="M16 3l11 4v8c0 7-4.700 11.800-11 14C9.700 26.800 5 22 5 15V7z" stroke="#fff" stroke-width="2" stroke-linejoin="round"/><path d="M11 12h10M11 16h10M13 20h6" stroke="#7cc4f5" stroke-width="1.800" stroke-linecap="round"/></svg>`;

// HMAC key: a server-side secret, so a signature can't be forged by someone who can only edit the DB.
const SIGNING_KEY =
  process.env.REPORT_SIGNING_KEY ||
  process.env.SUPABASE_SERVICE_KEY ||
  "deepguard-dev-signing-key";
const sign = (hash, at) =>
  crypto
    .createHmac("sha256", SIGNING_KEY)
    .update(`${hash}|${new Date(at).toISOString()}`)
    .digest("hex");

// Chromium is heavy: render one PDF at a time, queue the rest.
let pdfChain = Promise.resolve();
const exclusive = (fn) => {
  const run = pdfChain.then(fn, fn);
  pdfChain = run.catch(() => {});
  return run;
};

// How many of the highest-risk flagged transactions get a full "why flagged" case note.
const CASE_NOTES = Math.min(
  Math.max(parseInt(process.env.REPORT_CASE_NOTES, 10) || 20, 1),
  100,
);

const REPORTS_DIR = path.join(__dirname, "../../reports");
if (!fs.existsSync(REPORTS_DIR)) fs.mkdirSync(REPORTS_DIR, { recursive: true });

// ─────────────────────────────────────────────
// Optional LLM narrative: Groq (free tier), Ollama (local) or OpenAI.
// It is only given the verified findings below and asked to explain them, so it can't
// invent numbers. Returns null when no LLM is configured/available — the report's
// "Why were these transactions flagged?" section is rule-based and always present.
// ─────────────────────────────────────────────
async function generateAISummary(job, summary, caseNotes) {
  const examples = caseNotes
    .slice(0, 5)
    .map(
      (c) =>
        `- ${c.transactionId}: ${c.riskLevel}, ${c.riskScore.toFixed(1)}/100, "${c.category}". ${c.why} ${c.facts.join(" ")}`,
    )
    .join("\n");
  const prompt = `You are a financial forensics assistant writing for a bank's audit team.
Using ONLY the facts below (do not invent numbers, accounts or causes), write a concise narrative (max 170 words, 2 short paragraphs, no headings, no bullet points):
paragraph 1 — what was found and WHY the transactions were flagged (the main patterns and model drivers, in plain language);
paragraph 2 — what the auditor should do next.

File: ${job.originalName}
Overall risk rating: ${summary.rating}
Findings:
${summary.findings.map((f) => `- ${f}`).join("\n")}
Highest-risk examples:
${examples || "- none"}
Recommendation: ${summary.recommendation}`;

  const providers = [];
  if (process.env.GROQ_API_KEY)
    providers.push([
      "Groq",
      async () =>
        (
          await axios.post(
            "https://api.groq.com/openai/v1/chat/completions",
            {
              model: process.env.GROQ_MODEL || "llama-3.1-8b-instant",
              messages: [{ role: "user", content: prompt }],
              max_tokens: 320,
              temperature: 0.2,
            },
            {
              headers: {
                Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
                "Content-Type": "application/json",
              },
              timeout: 30000,
            },
          )
        ).data.choices[0].message.content,
    ]);
  if (process.env.OLLAMA_URL)
    providers.push([
      "Ollama",
      async () =>
        (
          await axios.post(
            `${process.env.OLLAMA_URL}/api/generate`,
            {
              model: process.env.OLLAMA_MODEL || "llama3",
              prompt,
              stream: false,
              options: { num_predict: 320, temperature: 0.2 },
            },
            { timeout: 60000 },
          )
        ).data.response,
    ]);
  if (process.env.OPENAI_API_KEY)
    providers.push([
      "OpenAI",
      async () =>
        (
          await axios.post(
            "https://api.openai.com/v1/chat/completions",
            {
              model: process.env.OPENAI_MODEL || "gpt-4o-mini",
              messages: [{ role: "user", content: prompt }],
              max_tokens: 320,
              temperature: 0.2,
            },
            {
              headers: {
                Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
                "Content-Type": "application/json",
              },
              timeout: 30000,
            },
          )
        ).data.choices[0].message.content,
    ]);

  for (const [name, call] of providers) {
    try {
      const text = String((await call()) || "").trim();
      if (text) return { text, source: name };
    } catch (err) {
      console.warn(`${name} summary failed:`, err.message);
    }
  }
  return null;
}

const MODEL_NAMES = { xgboost: "XGBoost", autoencoder: "Autoencoder", isolation_forest: "Isolation Forest", gnn: "GNN" };
/** Where the risk score comes from: XGBoost alone, or the mix of models the organization set. */
function scoreSource(job) {
  const w = Object.entries(job.modelWeights || {}).filter(([k, v]) => v > 0 && MODEL_NAMES[k] && (k !== "gnn" || job.usedGnn));
  if (!w.some(([k]) => k !== "xgboost"))
    return "is the fraud probability from the XGBoost decision model, which also uses Autoencoder features.";
  const total = w.reduce((a, [, v]) => a + v, 0);
  return `is a weighted mix of models set by the organization: ${w.map(([k, v]) => `${MODEL_NAMES[k]} ${Math.round((v / total) * 100)}%`).join(", ")}.`;
}

/** Alert threshold (0-100) the job was scored with, or null if it can't be stated reliably. */
async function getThresholdPct(jobId, evidence, used) {
  if (Number.isFinite(used)) return used * 100; // recorded with the job
  // older jobs did not record it
  try {
    const info = await engineGet("/models/info", { timeoutMs: 4000 });
    const thr = Number(info?.metadata?.ensemble_threshold);
    if (!Number.isFinite(thr)) return null;
    const pctThr = thr * 100;
    // The admin can change the threshold later: only quote it if it still matches this job's results.
    const minFlagged = evidence.patterns?.minScore;
    if (minFlagged != null && minFlagged < pctThr - 0.05) return null;
    const topClean = await Transaction.findOne({ jobId, isFraud: false })
      .sort({ riskScore: -1 })
      .select("riskScore")
      .lean();
    if (topClean && topClean.riskScore >= pctThr + 0.05) return null;
    return pctThr;
  } catch {
    return null; // engine offline — the report simply doesn't quote a number
  }
}

/**
 * ─────────────────────────────────────────────
 * FR-11 (Generate Forensic Report) — the SRS's own business rule reads:
 * "Reports include digital signatures and timestamps to ensure
 * non-editability." A plain PDF can't literally be made uneditable, but we
 * CAN give it a verifiable, tamper-evident fingerprint: a SHA-256 hash of
 * the exact evidence data (job summary + every flagged transaction listed
 * in the report), computed BEFORE the PDF is rendered, printed in the PDF
 * footer, AND stored server-side against the job. Anyone holding a copy of
 * the report can call GET /api/reports/verify/:jobId and compare — a
 * mismatch proves the evidence was altered after the fact (or that the PDF
 * they're holding wasn't actually produced by DeepGuard for this job).
 * ─────────────────────────────────────────────
 */
function computeEvidenceHash(job, topFrauds) {
  const evidence = {
    jobId: job.jobId,
    originalName: job.originalName,
    totalTransactions: job.totalTransactions,
    flaggedCount: job.flaggedCount,
    criticalCount: job.criticalCount,
    averageRiskScore: job.averageRiskScore,
    topFrauds: topFrauds.map((t) => ({
      id: t.transactionId,
      risk: t.riskScore,
      level: t.riskLevel,
      category: t.fraudCategory,
    })),
  };
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(evidence))
    .digest("hex");
}

/**
 * Build the report's HTML. Everything that came from the uploaded file is escaped.
 *
 * extras: { summary, caseNotes, evidence, thresholdPct, narrative, accounts, reciprocal,
 *           signature, generatedAtIso, generatedBy }
 */
function buildReportHTML(job, categoryCounts, topFrauds, evidenceHash, extras = {}) {
  const date = new Date().toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const summary = extras.summary || { rating: "—", findings: [], recommendation: "" };
  const caseNotes = extras.caseNotes || [];
  const evidence = extras.evidence || { topDrivers: [], explainedCount: 0 };
  const thr = extras.thresholdPct;
  const lvlClass = (l) => esc(String(l || "low").toLowerCase());

  // ── 1. Why flagged: findings ──
  const findingsHtml = summary.findings.length
    ? `<ol class="findings">${summary.findings.map((f) => `<li>${esc(f)}</li>`).join("")}</ol>`
    : "";

  // ── 2. Typologies, with what each one means ──
  const categoryRows = categoryCounts
    .map(
      ({ _id: cat, count }) => `
      <tr>
        <td><strong>${esc(cat)}</strong></td>
        <td class="num">${count.toLocaleString()}</td>
        <td class="num">${pct(count, job.flaggedCount)}%</td>
        <td class="muted">${esc(categoryMeaning(cat))}</td>
      </tr>`,
    )
    .join("");

  // ── 3. Risk drivers across ALL flagged transactions (signed SHAP) ──
  const explained = evidence.explainedCount || 0;
  const maxCount = evidence.topDrivers[0]?.count || 1;
  const driverBars =
    evidence.topDrivers
      .map(
        (d) => `
      <div class="driver">
        <div class="driver-head">
          <span><strong>${esc(d.label)}</strong> <span class="muted">· ${esc(d.groupLabel)}</span></span>
          <span>${pct(d.count, explained)}% of flagged</span>
        </div>
        <div class="bar"><div style="width:${((d.count / maxCount) * 100).toFixed(1)}%"></div></div>
        ${d.desc ? `<div class="muted small">${esc(d.desc)}</div>` : ""}
      </div>`,
      )
      .join("") ||
    `<p class="muted">No per-feature explanation was stored for this analysis.</p>`;

  // ── 4. Case notes: why each top transaction was flagged ──
  const caseHtml = caseNotes
    .map(
      (c, i) => `
    <div class="case case-${lvlClass(c.riskLevel)}">
      <div class="case-head">
        <div class="case-id">${i + 1}. ${esc(c.transactionId)}</div>
        <div>
          <span class="badge badge-${lvlClass(c.riskLevel)}">${esc(c.riskLevel)} ${c.riskScore.toFixed(1)}/100</span>
          <span class="badge badge-cat">${esc(c.category)}</span>
        </div>
      </div>
      <div class="case-meta">
        ${esc(c.tx.account) || "—"} → ${esc(c.tx.toAccount) || "—"} ·
        ${money(c.tx.amountPaid)} ${esc(c.tx.paymentCurrency)} via ${esc(c.tx.paymentFormat) || "—"}
        ${c.tx.timestamp ? ` · ${esc(new Date(c.tx.timestamp).toISOString().replace("T", " ").slice(0, 16))} UTC` : ""}
      </div>
      <p class="case-why"><strong>Why flagged:</strong> ${esc(c.why)}</p>
      ${
        c.drivers.length
          ? `<ul class="case-list">${c.drivers
              .map(
                (d) =>
                  `<li><span class="up">${c.directional ? "Raised risk" : "Key factor"}</span><span><strong>${esc(d.display)}</strong>${d.desc ? `: ${esc(d.desc)}` : ""}</span></li>`,
              )
              .join("")}${c.mitigators
              .map(
                (d) => `<li><span class="down">Lowered risk</span><span><strong>${esc(d.display)}</strong></span></li>`,
              )
              .join("")}</ul>`
          : ""
      }
      ${
        c.facts.length
          ? `<p class="case-facts"><strong>Red flags in the data:</strong> ${c.facts.map(esc).join(" ")}</p>`
          : ""
      }
      <p class="case-cat"><strong>Typology:</strong> ${esc(c.categoryMeaning)}</p>
      <p class="case-next"><strong>Next step:</strong> ${esc(c.nextStep)}</p>
    </div>`,
    )
    .join("");

  // ── 5. Top-50 table, with the main driver for each row ──
  const transactionRows = topFrauds
    .slice(0, 50)
    .map((tx, i) => {
      const e = explainTransaction(tx, thr);
      return `
    <tr>
      <td class="num">${i + 1}</td>
      <td class="id">${esc(tx.transactionId)}</td>
      <td class="id">${esc(tx.account) || "—"}</td>
      <td class="id">${esc(tx.toAccount) || "—"}</td>
      <td class="num">${money(tx.amountPaid)} <span class="muted">${esc(tx.paymentCurrency)}</span></td>
      <td>${esc(tx.paymentFormat) || "—"}</td>
      <td class="num">${(tx.riskScore || 0).toFixed(1)}<br><span class="badge badge-${lvlClass(tx.riskLevel)}">${esc(tx.riskLevel)}</span></td>
      <td>${esc(tx.fraudCategory)}</td>
      <td>${e.drivers.length ? esc(e.drivers.map((d) => d.display).slice(0, 2).join(", ")) : "—"}</td>
    </tr>`;
    })
    .join("");

  // ── 6. Network ──
  const netRows = (extras.accounts || [])
    .map(
      (a) => `
    <tr><td class="id">${esc(a._id) || "—"}</td><td class="num">${a.flaggedCount.toLocaleString()}</td><td class="num">${a.counterparties.toLocaleString()}</td><td class="num">${money(a.totalAmount)}</td></tr>`,
    )
    .join("");
  const recip = (extras.reciprocal || [])
    .map((r) => `<tr><td class="id">${esc(r[0])}</td><td class="id">${esc(r[1])}</td></tr>`)
    .join("");

  // ── 7. Risk bands, exactly as the engine computes them ──
  const bands =
    thr != null
      ? (() => {
          const crit = Math.max(thr * 1.3, thr + 15);
          const f = (x) => x.toFixed(x < 1 ? 2 : 1);
          return `Low &lt; ${f(thr * 0.5)} · Medium ${f(thr * 0.5)}–${f(thr)} · <strong>High ≥ ${f(thr)} (alert threshold)</strong> · Critical ≥ ${Math.min(crit, 100).toFixed(1)}`;
        })()
      : "Low &lt; ½ × threshold · Medium ½ × threshold – threshold · <strong>High ≥ alert threshold</strong> · Critical ≥ max(1.3 × threshold, threshold + 15)";

  const driftNotes = describeDrift(job.drift);
  const currencyNote = describeCurrencies(job.currency);
  // low thresholds (chosen by cost) keep their decimals instead of becoming "0.4"
  const score = (x) => x.toFixed(x > 0 && x < 1 ? 2 : 1);

  const ratingClass = { HIGH: "critical", MEDIUM: "high", LOW: "low" }[summary.rating] || "medium";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>DeepGuard Forensic Audit Report</title>
<style>
  /* Page margins, the running header and the page numbers are set in renderPdf(). */
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', 'Liberation Sans', 'Noto Sans', Arial, sans-serif; color: #1e293b; background: #fff;
    font-size: 10.5px; line-height: 1.5; counter-reset: section; overflow-wrap: anywhere;
    -webkit-print-color-adjust: exact; }
  p, li { orphans: 3; widows: 3; }

  .header { background: #0f2747; color: #fff; padding: 20px 24px; border-radius: 6px; margin-bottom: 22px; }
  .logo { display: flex; align-items: center; gap: 12px; }
  .logo svg { width: 32px; height: 32px; flex-shrink: 0; }
  .logo h1 { font-size: 20px; font-weight: 700; letter-spacing: 0.5px; line-height: 1.2; }
  .logo p { font-size: 10px; color: #b6c4d8; }
  .confidential { margin-left: auto; border: 1px solid #fca5a5; color: #fecaca; border-radius: 4px; padding: 3px 9px;
    font-size: 9px; font-weight: 700; letter-spacing: 1px; white-space: nowrap; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 7px 24px; margin-top: 16px; padding-top: 14px; border-top: 1px solid #34507a; }
  .meta div { display: grid; grid-template-columns: 78px minmax(0, 1fr); font-size: 10px; }
  .meta span { color: #b6c4d8; }
  .meta strong { font-weight: 600; }

  .section { margin-bottom: 22px; }
  .section-title { counter-increment: section; font-size: 13px; font-weight: 700; color: #0f2747; line-height: 1.3;
    padding-bottom: 5px; margin-bottom: 10px; border-bottom: 1.5px solid #0f2747; break-after: avoid; }
  .section-title::before { content: counter(section) ". "; }
  .lead { margin-bottom: 9px; color: #334155; break-after: avoid; }
  .note { margin-bottom: 8px; color: #334155; }
  .muted { color: #64748b; }
  .small { font-size: 9.5px; line-height: 1.45; }

  .stats-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin-bottom: 10px; break-inside: avoid; }
  .stat-card { border: 1px solid #dbe2ea; border-top: 3px solid #64748b; border-radius: 5px; padding: 11px 12px; }
  .stat-card.danger { border-top-color: #dc2626; } .stat-card.warning { border-top-color: #d97706; }
  .stat-card.success { border-top-color: #16a34a; } .stat-card.info { border-top-color: #2563eb; }
  .stat-value { font-size: 20px; font-weight: 700; line-height: 1.25; color: #0f172a; font-variant-numeric: tabular-nums; }
  .stat-label { font-size: 9.5px; color: #64748b; margin-top: 2px; }
  .rating { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; padding: 8px 12px; border: 1px solid #dbe2ea; border-radius: 5px; background: #f8fafc; }

  .findings { padding-left: 18px; }
  .findings li { margin-bottom: 5px; padding-left: 3px; }
  .reco { margin-top: 10px; padding: 9px 12px; border-left: 3px solid #0e7490; background: #f0f9fb; color: #164e63; break-inside: avoid; }

  .ai-summary { background: #f8fafc; border: 1px solid #dbe2ea; border-radius: 5px; padding: 12px 14px; }
  .ai-badge { display: inline-block; background: #0f2747; color: #fff; padding: 2px 8px; border-radius: 3px; font-size: 9px; margin-bottom: 7px; font-weight: 600; }

  .driver { margin-bottom: 9px; break-inside: avoid; }
  .driver-head { display: flex; justify-content: space-between; gap: 16px; margin-bottom: 2px; }
  .driver-head span:last-child { white-space: nowrap; font-variant-numeric: tabular-nums; }
  .bar { background: #e5e9ef; height: 7px; border-radius: 2px; }
  .bar div { background: #c2570c; height: 7px; border-radius: 2px; }

  .case { border: 1px solid #dbe2ea; border-left: 3px solid #2563eb; border-radius: 5px; padding: 8px 12px; margin-bottom: 8px; line-height: 1.38; break-inside: avoid; }
  .case-critical { border-left-color: #dc2626; } .case-high { border-left-color: #d97706; }
  .case-head { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; }
  .case-head > div:last-child { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 5px; flex-shrink: 0; max-width: 60%; }
  .case-id { font-weight: 700; font-size: 11px; color: #0f172a; }
  .case-meta { font-size: 9.5px; color: #64748b; margin: 1px 0 4px; }
  .case p { margin-top: 3px; }
  .case-list { margin: 4px 0 0; padding: 0; list-style: none; }
  .case-list li { display: grid; grid-template-columns: 78px minmax(0, 1fr); margin-bottom: 1px; }
  .up { color: #b91c1c; font-weight: 600; }
  .down { color: #15803d; font-weight: 600; }

  table { width: 100%; border-collapse: collapse; table-layout: fixed; font-size: 9.5px; line-height: 1.4; }
  thead { display: table-header-group; } /* repeat the column names on every page */
  th { background: #0f2747; color: #fff; padding: 6px 7px; text-align: left; font-weight: 600; vertical-align: bottom; }
  td { padding: 5px 7px; border-bottom: 1px solid #e5e9ef; vertical-align: top; }
  tr { break-inside: avoid; }
  tbody tr:nth-child(even) td { background: #f8fafc; }
  th.num, td.num { text-align: right; font-variant-numeric: tabular-nums; }
  td.num .muted { display: block; font-size: 9px; }
  th.id, td.id { overflow-wrap: anywhere; }

  .badge { display: inline-block; padding: 1px 7px; border-radius: 3px; font-weight: 600; font-size: 9px; }
  .badge-critical { background: #fee2e2; color: #b91c1c; }
  .badge-high { background: #fef3c7; color: #92400e; }
  .badge-medium { background: #dbeafe; color: #1d4ed8; }
  .badge-low { background: #dcfce7; color: #166534; }
  .badge-cat { background: #eef2f6; color: #334155; }
  .mono { font-family: 'Consolas', 'Liberation Mono', 'Courier New', monospace; font-size: 9.5px; }

  .closing { break-inside: avoid; }
  .box { border: 1px solid #dbe2ea; border-radius: 5px; background: #f8fafc; padding: 11px 14px; margin-bottom: 10px; font-size: 9.5px; color: #334155; }
  .kv { display: grid; grid-template-columns: 118px minmax(0, 1fr); gap: 3px 10px; margin: 6px 0; }
</style>
</head>
<body>

<div class="header">
  <div class="logo">
    ${SHIELD}
    <div>
      <h1>DeepGuard</h1>
      <p>Forensic audit report: financial transaction anomaly detection</p>
    </div>
    <span class="confidential">CONFIDENTIAL</span>
  </div>
  <div class="meta">
    <div><span>File</span><strong>${esc(job.originalName)}</strong></div>
    <div><span>Generated</span><strong>${date}</strong></div>
    <div><span>Job ID</span><strong>${esc(job.jobId)}</strong></div>
    <div><span>Prepared by</span><strong>${esc(extras.generatedBy) || "—"}</strong></div>
    <div><span>Processing</span><strong>${job.processingTimeMs ? (job.processingTimeMs / 1000).toFixed(1) + " s" : "—"}</strong></div>
    <div><span>Models</span><strong>Autoencoder + XGBoost, Isolation Forest signal${job.usedGnn ? ", GNN" : ""}</strong></div>
  </div>
</div>

<div class="content">

  <div class="section">
    <div class="section-title">Executive summary</div>
    <div class="stats-grid">
      <div class="stat-card info"><div class="stat-value">${(job.totalTransactions || 0).toLocaleString()}</div><div class="stat-label">Transactions analysed</div></div>
      <div class="stat-card danger"><div class="stat-value">${(job.flaggedCount || 0).toLocaleString()}</div><div class="stat-label">Flagged (${pct(job.flaggedCount, job.totalTransactions)}%)</div></div>
      <div class="stat-card warning"><div class="stat-value">${(job.criticalCount || 0).toLocaleString()}</div><div class="stat-label">Critical risk</div></div>
      <div class="stat-card success"><div class="stat-value">${(job.averageRiskScore || 0).toFixed(1)}/100</div><div class="stat-label">Average risk score (all)</div></div>
    </div>
    <div class="rating">
      <span>Overall risk rating:</span>
      <span class="badge badge-${ratingClass}">${esc(summary.rating)}</span>
      ${thr != null ? `<span class="muted">Alert threshold ${score(thr)}/100</span>` : ""}
    </div>
    ${currencyNote ? `<div class="reco"><strong>Currencies.</strong> ${esc(currencyNote)}</div>` : ""}
    ${driftNotes.length ? `<div class="reco"><strong>Results may be less reliable for this file.</strong> It differs strongly from the data the AI model was trained on. ${driftNotes.map((n) => esc(n) + ".").join(" ")}</div>` : ""}
  </div>

  <div class="section">
    <div class="section-title">Why were these transactions flagged?</div>
    <div>
      ${findingsHtml}
      ${summary.recommendation ? `<div class="reco"><strong>Recommended action:</strong> ${esc(summary.recommendation)}</div>` : ""}
    </div>
  </div>

  ${
    extras.narrative
      ? `<div class="section">
    <div class="section-title">Investigator narrative</div>
    <div class="ai-summary">
      <div class="ai-badge">AI-generated · ${esc(extras.narrative.source)}</div>
      <p>${esc(extras.narrative.text).replace(/\n/g, "<br/>")}</p>
      <p class="muted small" style="margin-top:8px;">Written by a language model from the findings in section 2 only. If anything here conflicts with section 2 or the tables, the tables are authoritative.</p>
    </div>
  </div>`
      : ""
  }

  <div class="section">
    <div class="section-title">Fraud typologies found</div>
    <table>
      <thead><tr><th style="width:24%">Typology</th><th class="num" style="width:9%">Count</th><th class="num" style="width:13%">% of flagged</th><th>What it means</th></tr></thead>
      <tbody>${categoryRows || '<tr><td colspan="4">No flagged transactions.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="section">
    <div class="section-title">Main risk drivers (SHAP)</div>
    <p class="lead">How often each factor <strong>pushed the risk score up</strong>, counted over ${explained.toLocaleString()} flagged transactions with a stored explanation.</p>
    ${driverBars}
  </div>

  ${
    caseHtml
      ? `<div class="section">
    <div class="section-title">Case notes: why each top transaction was flagged</div>
    <p class="lead">The ${caseNotes.length} highest-risk flagged transactions, each with the factors that drove its score, the red flags visible in the raw data, and a suggested next step.</p>
    ${caseHtml}
  </div>`
      : ""
  }

  <div class="section">
    <div class="section-title">Highest-risk transactions (top ${Math.min(topFrauds.length, 50)})</div>
    <table>
      <thead>
        <tr><th class="num" style="width:4.5%">#</th><th style="width:10%">Transaction</th><th style="width:10.5%">Sender</th><th style="width:10.5%">Receiver</th><th class="num" style="width:14.5%">Amount</th><th style="width:11.5%">Format</th><th class="num" style="width:8.5%">Risk</th><th style="width:12%">Typology</th><th>Main drivers</th></tr>
      </thead>
      <tbody>${transactionRows || '<tr><td colspan="9">No flagged transactions.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="section">
    <div class="section-title">Connected accounts</div>
    <table>
      <thead><tr><th style="width:31%">Sender account</th><th class="num" style="width:19%">Flagged transfers</th><th class="num" style="width:19%">Different receivers</th><th class="num">Total amount (mixed currencies)</th></tr></thead>
      <tbody>${netRows || '<tr><td colspan="4">No flagged accounts.</td></tr>'}</tbody>
    </table>
    ${
      recip
        ? `<p class="lead" style="margin-top:12px;"><strong>Two-way flows</strong>: account pairs that sent flagged funds to each other (possible round-tripping):</p>
    <table><thead><tr><th>Account A</th><th>Account B</th></tr></thead><tbody>${recip}</tbody></table>`
        : ""
    }
    <p class="muted" style="margin-top:6px;">Use the Network Graph view in DeepGuard to explore the full multi-hop trail for any transaction.</p>
  </div>

  <div class="section">
    <div class="section-title">How to read this report</div>
    <p class="note"><strong>Risk score (0–100)</strong> ${scoreSource(job)} A transaction is <strong>flagged</strong> when its score reaches the alert threshold. Risk levels: ${bands}.</p>
    <p class="note"><strong>Risk drivers</strong> come from SHAP, which splits each score into the contribution of every input feature: some factors raise the risk, others lower it. <strong>Red flags in the data</strong> are facts read directly from the transaction and can be checked by hand. <strong>Typology</strong> is a rule-based label from the score and payment details.</p>
  </div>

  <div class="section closing">
    <div class="section-title">Evidence integrity and disclaimer</div>
    <div class="box">
      This fingerprint covers the job summary and the highest-risk flagged transactions (up to 100), as they were when this report was generated.
      <div class="kv">
        <strong>SHA-256 hash</strong><span class="mono">${esc(evidenceHash)}</span>
        <strong>Server signature</strong><span class="mono">${esc(extras.signature)}</span>
        <strong>Generated (UTC)</strong><span class="mono">${esc(extras.generatedAtIso)}</span>
      </div>
      To check it, open this analysis in DeepGuard and press Verify. A different hash means the evidence has changed since this report was made.
    </div>
    <div class="box">
      <strong>Disclaimer.</strong> This report was produced by machine learning models (Autoencoder and XGBoost, with an Isolation Forest
      anomaly signal). It is for investigation only: a flagged transaction is not proof of fraud. A qualified financial forensics
      professional must review the findings before any legal action. DeepGuard, Iqra University final year project, 2026.
    </div>
  </div>

</div>

</body>
</html>`;
}

// Text repeated at the top / bottom of every page. Chromium needs the font size spelled out here.
const running = (inner) =>
  `<div style="width:100%;margin:0 14mm;display:flex;justify-content:space-between;gap:12px;font-family:'Segoe UI','Liberation Sans',Arial,sans-serif;font-size:8px;color:#64748b">${inner}</div>`;

/** Render HTML → PDF with a locked-down headless Chromium. Always closes the browser. */
async function renderPdf(html, reportPath, footerText = "") {
  const browser = await puppeteer.launch({
    headless: "new",
    args: [
      "--no-sandbox",
      "--disable-setuid-sandbox",
      "--disable-dev-shm-usage",
    ],
  });
  try {
    const page = await browser.newPage();
    // The report is static HTML: no scripts, and no network / file access at all.
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (r) =>
      r.url().startsWith("data:") || r.url() === "about:blank"
        ? r.continue()
        : r.abort(),
    );
    await page.setContent(html, { waitUntil: "load", timeout: 60000 });
    await page.pdf({
      path: reportPath,
      format: "A4",
      printBackground: true,
      // Real margins on EVERY page (they used to be 0, so text on page 2+ touched the paper's edge).
      margin: { top: "18mm", right: "14mm", bottom: "16mm", left: "14mm" },
      displayHeaderFooter: true,
      headerTemplate: running(
        `<span>DeepGuard forensic audit report</span><span>Confidential</span>`,
      ),
      footerTemplate: running(
        `<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:75%">${esc(footerText)}</span><span>Page <span class="pageNumber"></span> of <span class="totalPages"></span></span>`,
      ),
    });
  } finally {
    await browser.close().catch(() => {});
  }
}

/** Data the report needs beyond the top-N table, computed in the database (not in Node memory). */
async function loadReportData(jobId) {
  const [categoryCounts, accounts, edges] = await Promise.all([
    Transaction.aggregate([
      { $match: { jobId, isFraud: true } },
      { $group: { _id: "$fraudCategory", count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    Transaction.aggregate([
      { $match: { jobId, isFraud: true } },
      {
        $group: {
          _id: "$account",
          flaggedCount: { $sum: 1 },
          receivers: { $addToSet: "$toAccount" },
          totalAmount: { $sum: "$amountPaid" },
        },
      },
      {
        $project: {
          flaggedCount: 1,
          totalAmount: 1,
          counterparties: { $size: "$receivers" },
        },
      },
      { $sort: { flaggedCount: -1, totalAmount: -1 } },
      { $limit: 10 },
    ]).allowDiskUse(true),
    Transaction.find({ jobId, isFraud: true })
      .sort({ riskScore: -1 })
      .limit(5000)
      .select("account toAccount")
      .lean(),
  ]);
  // Reciprocal pairs (A→B and B→A) among the riskiest flagged edges
  const seen = new Set();
  const reciprocal = [];
  const done = new Set();
  for (const e of edges) {
    if (!e.account || !e.toAccount || e.account === e.toAccount) continue;
    if (seen.has(`${e.toAccount}>${e.account}`)) {
      const key = [e.account, e.toAccount].sort().join("|");
      if (!done.has(key)) {
        done.add(key);
        reciprocal.push([e.account, e.toAccount]);
      }
    }
    seen.add(`${e.account}>${e.toAccount}`);
    if (reciprocal.length >= 10) break;
  }
  return { categoryCounts, accounts, reciprocal };
}

/**
 * Generate PDF report for a completed job
 */
const generateReport = async (req, res) => {
  let reportPath;
  try {
    const jobId = String(req.params.jobId);

    // Same visibility rule as the rest of the app (services/jobScope.js).
    const f = jobFilter(req);
    const job = f ? await Job.findOne({ ...f, jobId }) : null;
    if (!job) return res.status(404).json({ error: "Job not found" });
    if (job.status !== "completed") {
      return res
        .status(400)
        .json({ error: `Job status is ${job.status}, not completed` });
    }

    const [topFrauds, data, evidence] = await Promise.all([
      Transaction.find({ jobId, isFraud: true })
        .sort({ riskScore: -1 })
        .limit(100)
        .lean(),
      loadReportData(jobId),
      loadFlagEvidence(Transaction, jobId),
    ]);
    const thresholdPct = await getThresholdPct(jobId, evidence, job.threshold);

    // "Why flagged" — job-level findings + per-transaction case notes (rule-based, always present)
    const summary = summarizeJob(
      job,
      evidence,
      data.categoryCounts,
      data,
      thresholdPct,
    );
    const caseNotes = topFrauds.slice(0, CASE_NOTES).map((tx) => ({
      ...explainTransaction(tx, thresholdPct),
      tx,
    }));
    // Optional LLM narrative on top of those findings (null if no LLM is configured)
    const narrative = job.flaggedCount
      ? await generateAISummary(job, summary, caseNotes)
      : null;

    // FR-11 — evidence hash (data) + server HMAC signature over hash and timestamp
    const evidenceHash = computeEvidenceHash(job, topFrauds);
    // A superadmin viewing the organization must not replace its seal: their copy carries the existing one, so both
    // PDFs stay verifiable. If the data changed since, the record is left alone too (that difference is the evidence).
    const keepSeal = !!req.viewingOrg && !!job.reportHash;
    const sameSeal =
      keepSeal &&
      job.reportHash === evidenceHash &&
      !!job.reportGeneratedAt &&
      sign(evidenceHash, job.reportGeneratedAt) === job.reportSignature;
    const reportGeneratedAt = sameSeal ? job.reportGeneratedAt : new Date();
    const signature = sign(evidenceHash, reportGeneratedAt);

    const html = buildReportHTML(
      job,
      data.categoryCounts,
      topFrauds,
      evidenceHash,
      {
        summary,
        caseNotes,
        evidence,
        thresholdPct,
        narrative,
        accounts: data.accounts,
        reciprocal: data.reciprocal,
        signature,
        generatedAtIso: reportGeneratedAt.toISOString(),
        generatedBy: `${req.user?.email || req.userId} (${req.viewingOrg ? "superadmin" : req.userRole})`,
      },
    );

    const reportFileName = `deepguard_report_${jobId.replace(/[^A-Za-z0-9_-]/g, "")}_${Date.now()}.pdf`;
    reportPath = path.join(REPORTS_DIR, reportFileName);
    await exclusive(() =>
      renderPdf(html, reportPath, `${job.originalName || ""} · ${jobId}`),
    );

    if (!keepSeal)
      await Job.findOneAndUpdate(
        { jobId },
        {
          reportUrl: reportFileName,
          reportHash: evidenceHash,
          reportGeneratedAt,
          reportSignature: signature,
        },
      );

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="DeepGuard_Forensic_Report_${jobId.replace(/[^A-Za-z0-9_-]/g, "")}.pdf"`,
    );
    res.setHeader("X-Report-Evidence-SHA256", evidenceHash);
    res.setHeader("X-Report-Signature", signature);
    const stream = fs.createReadStream(reportPath);
    const cleanup = () => fs.unlink(reportPath, () => {});
    stream.on("end", cleanup);
    stream.on("error", cleanup);
    res.on("close", cleanup);
    stream.pipe(res);
  } catch (err) {
    console.error("Report generation error:", err);
    if (reportPath) fs.unlink(reportPath, () => {});
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
};

/**
 * FR-11 (continued) — GET /api/reports/verify/:jobId[?hash=...&signature=...]
 *  - recomputes the evidence hash from the CURRENT data and compares it with what was recorded when
 *    the report was generated (detects tampering with the stored findings);
 *  - if the caller passes the hash/signature printed in their PDF copy, also checks those against the
 *    server's records (detects an edited or forged PDF).
 */
const verifyReport = async (req, res) => {
  try {
    const jobId = String(req.params.jobId);
    const f = jobFilter(req);
    const job = f ? await Job.findOne({ ...f, jobId }).lean() : null;
    if (!job) return res.status(404).json({ error: "Job not found" });
    if (!job.reportHash) {
      return res
        .status(404)
        .json({ error: "No report has been generated for this job yet" });
    }
    const topFrauds = await Transaction.find({ jobId, isFraud: true })
      .sort({ riskScore: -1 })
      .limit(100)
      .lean();
    const currentHash = computeEvidenceHash(job, topFrauds);
    const signatureValid =
      !!job.reportSignature &&
      sign(job.reportHash, job.reportGeneratedAt) === job.reportSignature;
    const out = {
      jobId,
      evidenceHash: job.reportHash,
      reportGeneratedAt: job.reportGeneratedAt,
      dataUnchangedSinceReport: currentHash === job.reportHash,
      serverSignatureValid: signatureValid,
    };
    if (typeof req.query.hash === "string")
      out.pdfHashMatches =
        req.query.hash.trim().toLowerCase() === job.reportHash;
    if (typeof req.query.signature === "string")
      out.pdfSignatureMatches =
        req.query.signature.trim().toLowerCase() === job.reportSignature;
    out.note =
      "dataUnchangedSinceReport=false means the stored findings differ from what the report was generated from. pdfHashMatches / pdfSignatureMatches compare the values printed in your PDF copy with the server record.";
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
};

module.exports = {
  generateReport,
  verifyReport,
  _internals: { scoreSource, buildReportHTML, esc, loadReportData, renderPdf, getThresholdPct },
};
