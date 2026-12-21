const puppeteer = require("puppeteer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const axios = require("axios");
const Transaction = require("../models/Transaction.model");
const Job = require("../models/Job.model");
const { can } = require("../config/permissions");
const { engineGet } = require("../services/engineInfo");
const {
  categoryMeaning,
  explainTransaction,
  loadFlagEvidence,
  summarizeJob,
} = require("../services/flagReasons");

const SHARED_HISTORY = process.env.SHARED_HISTORY !== "false";

// Everything that comes from an uploaded file (account ids, formats, file name...) is
// untrusted and ends up inside HTML rendered by headless Chromium: escape it.
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const money = (n) =>
  (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });
// Small shares keep their significant digits (80 of 1,015,669 is 0.0079%, not "0.0%").
const pct = (a, b) => {
  if (!(b > 0) || !a) return "0.0";
  const v = (a / b) * 100;
  return v >= 0.1 ? v.toFixed(1) : String(Number(v.toPrecision(2)));
};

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

/** Alert threshold (0-100) the job was scored with, or null if it can't be stated reliably. */
async function getThresholdPct(jobId, evidence) {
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
        <td>${count.toLocaleString()}</td>
        <td>${pct(count, job.flaggedCount)}%</td>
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
        <div><span class="case-no">#${i + 1}</span> <span class="mono">${esc(c.transactionId)}</span></div>
        <div>
          <span class="badge badge-${lvlClass(c.riskLevel)}">${esc(c.riskLevel)} · ${c.riskScore.toFixed(1)}/100</span>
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
                  `<li><span class="up">${c.directional ? "▲ raised risk" : "● key factor"}</span> <strong>${esc(d.display)}</strong>${d.desc ? ` — ${esc(d.desc)}` : ""}</li>`,
              )
              .join("")}${c.mitigators
              .map(
                (d) => `<li><span class="down">▼ lowered risk</span> <strong>${esc(d.display)}</strong></li>`,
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
    <tr class="${tx.riskLevel === "Critical" ? "critical" : tx.riskLevel === "High" ? "high" : ""}">
      <td>${i + 1}</td>
      <td class="mono">${esc(tx.transactionId)}</td>
      <td class="mono">${esc(tx.account) || "—"}</td>
      <td class="mono">${esc(tx.toAccount) || "—"}</td>
      <td>${money(tx.amountPaid)} ${esc(tx.paymentCurrency)}</td>
      <td>${esc(tx.paymentFormat) || "—"}</td>
      <td><span class="badge badge-${lvlClass(tx.riskLevel)}">${(tx.riskScore || 0).toFixed(1)} · ${esc(tx.riskLevel)}</span></td>
      <td>${esc(tx.fraudCategory)}</td>
      <td>${e.drivers.length ? esc(e.drivers.map((d) => d.display).slice(0, 2).join(", ")) : "—"}</td>
    </tr>`;
    })
    .join("");

  // ── 6. Network ──
  const netRows = (extras.accounts || [])
    .map(
      (a) => `
    <tr><td class="mono">${esc(a._id)}</td><td>${a.flaggedCount}</td><td>${a.counterparties}</td><td>${money(a.totalAmount)}</td></tr>`,
    )
    .join("");
  const recip = (extras.reciprocal || [])
    .map((r) => `<tr><td class="mono">${esc(r[0])}</td><td class="mono">${esc(r[1])}</td></tr>`)
    .join("");

  // ── 7. Risk bands, exactly as the engine computes them ──
  const bands =
    thr != null
      ? (() => {
          const crit = Math.max(thr * 1.3, thr + 15);
          return `Low &lt; ${(thr * 0.5).toFixed(1)} · Medium ${(thr * 0.5).toFixed(1)}–${thr.toFixed(1)} · <strong>High ≥ ${thr.toFixed(1)} (alert threshold)</strong> · Critical ≥ ${Math.min(crit, 100).toFixed(1)}`;
        })()
      : "Low &lt; ½ × threshold · Medium ½ × threshold – threshold · <strong>High ≥ alert threshold</strong> · Critical ≥ max(1.3 × threshold, threshold + 15)";

  const ratingClass = { HIGH: "critical", MEDIUM: "high", LOW: "low" }[summary.rating] || "medium";

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>DeepGuard Forensic Audit Report</title>
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { font-family: 'Segoe UI', Arial, sans-serif; color: #1a1a2e; background: #fff; font-size: 12px; }

  .header { background: linear-gradient(135deg, #0f172a 0%, #1e3a5f 100%); color: white; padding: 32px 40px; }
  .header-top { display: flex; justify-content: space-between; align-items: flex-start; }
  .logo { display: flex; align-items: center; gap: 12px; }
  .logo-shield { font-size: 36px; }
  .logo-text h1 { font-size: 28px; font-weight: 800; letter-spacing: 1px; color: #38bdf8; }
  .logo-text p { font-size: 12px; color: #94a3b8; margin-top: 2px; }
  .report-meta { text-align: right; }
  .report-meta p { font-size: 11px; color: #94a3b8; margin-bottom: 3px; }
  .report-meta strong { color: white; }
  .header-divider { border-top: 1px solid #334155; margin: 20px 0; }
  .header h2 { font-size: 16px; color: #e2e8f0; font-weight: 500; }

  .watermark { position: fixed; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-45deg);
    font-size: 80px; font-weight: 900; color: rgba(56, 189, 248, 0.04); z-index: 0; white-space: nowrap; }

  .content { padding: 30px 40px; position: relative; z-index: 1; }
  .section { margin-bottom: 26px; }
  .section-title { font-size: 14px; font-weight: 700; color: #0f172a;
    border-left: 4px solid #38bdf8; padding-left: 10px; margin-bottom: 12px;
    text-transform: uppercase; letter-spacing: 0.5px; page-break-after: avoid; }
  .lead { margin-bottom: 10px; color: #334155; line-height: 1.55; }
  .muted { color: #64748b; }
  .small { font-size: 10px; line-height: 1.45; }

  .stats-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 14px; }
  .stat-card { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; text-align: center; }
  .stat-card.danger { border-color: #fca5a5; background: #fff5f5; }
  .stat-card.warning { border-color: #fcd34d; background: #fffbeb; }
  .stat-card.success { border-color: #86efac; background: #f0fdf4; }
  .stat-card.info { border-color: #93c5fd; background: #eff6ff; }
  .stat-value { font-size: 28px; font-weight: 800; }
  .stat-value.red { color: #dc2626; } .stat-value.yellow { color: #d97706; }
  .stat-value.green { color: #16a34a; } .stat-value.blue { color: #2563eb; }
  .stat-label { font-size: 10px; color: #64748b; margin-top: 4px; text-transform: uppercase; letter-spacing: 0.5px; }
  .rating { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border: 1px solid #e2e8f0; border-radius: 8px; background: #f8fafc; }

  .why-box { background: #fff7ed; border: 1px solid #fed7aa; border-radius: 8px; padding: 16px 18px; }
  .findings { padding-left: 18px; }
  .findings li { margin: 0 0 7px; line-height: 1.55; color: #431407; }
  .reco { margin-top: 12px; padding: 10px 12px; border-radius: 6px; background: #ecfeff; border: 1px solid #a5f3fc; color: #164e63; line-height: 1.5; }

  .ai-summary { background: #f0f9ff; border: 1px solid #bae6fd; border-radius: 8px; padding: 18px; }
  .ai-summary p { line-height: 1.7; color: #0c4a6e; font-size: 11.5px; }
  .ai-badge { display: inline-block; background: #0ea5e9; color: white; padding: 2px 8px;
    border-radius: 4px; font-size: 9px; margin-bottom: 8px; font-weight: 600; letter-spacing: 1px; }

  .driver { margin: 0 0 9px; page-break-inside: avoid; }
  .driver-head { display: flex; justify-content: space-between; font-size: 11px; margin-bottom: 3px; }
  .bar { background: #e5e7eb; height: 9px; border-radius: 3px; }
  .bar div { background: #f97316; height: 9px; border-radius: 3px; }

  .case { border: 1px solid #e2e8f0; border-left: 4px solid #3b82f6; border-radius: 6px; padding: 10px 12px; margin-bottom: 10px; page-break-inside: avoid; }
  .case-critical { border-left-color: #dc2626; } .case-high { border-left-color: #d97706; }
  .case-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 4px; }
  .case-no { font-weight: 700; color: #64748b; }
  .case-meta { font-size: 10px; color: #64748b; margin-bottom: 6px; font-family: 'Courier New', monospace; }
  .case p { line-height: 1.5; margin-top: 4px; font-size: 11px; }
  .case-list { margin: 4px 0 0 16px; font-size: 10.5px; line-height: 1.5; }
  .up { color: #dc2626; font-weight: 600; font-size: 9.5px; }
  .down { color: #16a34a; font-weight: 600; font-size: 9.5px; }
  .case-facts { color: #7c2d12; }
  .case-next { color: #0c4a6e; }

  table { width: 100%; border-collapse: collapse; font-size: 10px; }
  th { background: #1e3a5f; color: white; padding: 7px 8px; text-align: left; font-weight: 600; font-size: 9.5px; text-transform: uppercase; }
  td { padding: 6px 8px; border-bottom: 1px solid #f1f5f9; vertical-align: top; }
  tr { page-break-inside: avoid; }
  tr:nth-child(even) { background: #f8fafc; }
  tr.critical td { background: #fff1f2 !important; }
  tr.high td { background: #fffbeb !important; }

  .badge { display: inline-block; padding: 2px 7px; border-radius: 10px; font-weight: 600; font-size: 9.5px; white-space: nowrap; }
  .badge-critical { background: #fee2e2; color: #dc2626; }
  .badge-high { background: #fef3c7; color: #d97706; }
  .badge-medium { background: #dbeafe; color: #2563eb; }
  .badge-low { background: #dcfce7; color: #16a34a; }
  .badge-cat { background: #f1f5f9; color: #334155; }
  .mono { font-family: 'Courier New', monospace; font-size: 9.5px; }

  .footer { background: #0f172a; color: #64748b; padding: 18px 40px; margin-top: 30px;
    display: flex; justify-content: space-between; align-items: center; font-size: 10px; }
  .footer-logo { color: #38bdf8; font-weight: 700; font-size: 12px; }
  .disclaimer { background: #fefce8; border: 1px solid #fde68a; border-radius: 6px;
    padding: 12px 16px; font-size: 10px; color: #92400e; margin-top: 16px; line-height: 1.5; }
</style>
</head>
<body>

<div class="watermark">CONFIDENTIAL</div>

<div class="header">
  <div class="header-top">
    <div class="logo">
      <div class="logo-shield">🛡️</div>
      <div class="logo-text">
        <h1>DEEPGUARD</h1>
        <p>AI-Driven Financial Forensics Platform</p>
      </div>
    </div>
    <div class="report-meta">
      <p>Report Type: <strong>Forensic Audit Report</strong></p>
      <p>Generated: <strong>${date}</strong></p>
      ${extras.generatedBy ? `<p>Prepared by: <strong>${esc(extras.generatedBy)}</strong></p>` : ""}
      <p>File: <strong>${esc(job.originalName)}</strong></p>
      <p>Job ID: <strong>${esc(job.jobId)}</strong></p>
      <p>Classification: <strong style="color:#f87171">CONFIDENTIAL</strong></p>
    </div>
  </div>
  <div class="header-divider"></div>
  <h2>Financial Transaction Anomaly Detection — Automated Forensic Report</h2>
</div>

<div class="content">

  <div class="section">
    <div class="section-title">1. Executive Summary</div>
    <div class="stats-grid">
      <div class="stat-card info"><div class="stat-value blue">${(job.totalTransactions || 0).toLocaleString()}</div><div class="stat-label">Total Transactions</div></div>
      <div class="stat-card danger"><div class="stat-value red">${(job.flaggedCount || 0).toLocaleString()}</div><div class="stat-label">Flagged (${pct(job.flaggedCount, job.totalTransactions)}%)</div></div>
      <div class="stat-card warning"><div class="stat-value yellow">${(job.criticalCount || 0).toLocaleString()}</div><div class="stat-label">Critical Risk</div></div>
      <div class="stat-card success"><div class="stat-value green">${(job.averageRiskScore || 0).toFixed(1)}/100</div><div class="stat-label">Avg Risk Score (all)</div></div>
    </div>
    <div class="rating">
      <span>Overall risk rating:</span>
      <span class="badge badge-${ratingClass}" style="font-size:11px;padding:3px 10px;">${esc(summary.rating)}</span>
      ${thr != null ? `<span class="muted">· Alert threshold ${thr.toFixed(1)}/100</span>` : ""}
    </div>
  </div>

  <div class="section">
    <div class="section-title">2. Why Were These Transactions Flagged?</div>
    <div class="why-box">
      ${findingsHtml}
      ${summary.recommendation ? `<div class="reco"><strong>Recommended action:</strong> ${esc(summary.recommendation)}</div>` : ""}
    </div>
  </div>

  ${
    extras.narrative
      ? `<div class="section">
    <div class="section-title">3. Investigator Narrative</div>
    <div class="ai-summary">
      <div class="ai-badge">✦ AI GENERATED · ${esc(extras.narrative.source)}</div>
      <p>${esc(extras.narrative.text).replace(/\n/g, "<br/>")}</p>
      <p class="muted small" style="margin-top:8px;">Written by a language model from the findings in section 2 only. If anything here conflicts with section 2 or the tables, the tables are authoritative.</p>
    </div>
  </div>`
      : ""
  }

  <div class="section">
    <div class="section-title">Fraud Typologies Found</div>
    <table>
      <thead><tr><th style="width:22%">Typology</th><th style="width:8%">Count</th><th style="width:10%">% of Flagged</th><th>What it means</th></tr></thead>
      <tbody>${categoryRows || '<tr><td colspan="4">No flagged transactions.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="section">
    <div class="section-title">Main Risk Drivers (Explainable AI — SHAP)</div>
    <p class="lead">How often each factor <strong>pushed the risk score up</strong>, counted over ${explained.toLocaleString()} flagged transaction(s) with a stored explanation.</p>
    ${driverBars}
  </div>

  ${
    caseHtml
      ? `<div class="section">
    <div class="section-title">Case Notes — Why Each Top Transaction Was Flagged</div>
    <p class="lead">The ${caseNotes.length} highest-risk flagged transactions, each with the factors that drove its score, the red flags visible in the raw data, and a suggested next step.</p>
    ${caseHtml}
  </div>`
      : ""
  }

  <div class="section">
    <div class="section-title">Top Flagged Transactions (Top ${Math.min(topFrauds.length, 50)})</div>
    <table>
      <thead>
        <tr><th>#</th><th>Transaction ID</th><th>Sender</th><th>Receiver</th><th>Amount</th><th>Format</th><th>Risk</th><th>Typology</th><th>Main drivers</th></tr>
      </thead>
      <tbody>${transactionRows || '<tr><td colspan="9">No flagged transactions.</td></tr>'}</tbody>
    </table>
  </div>

  <div class="section">
    <div class="section-title">Connected Accounts (flagged transactions)</div>
    <table>
      <thead><tr><th>Sender Account</th><th>Flagged Txns</th><th>Distinct Receivers</th><th>Total Amount (mixed currencies)</th></tr></thead>
      <tbody>${netRows || '<tr><td colspan="4">No flagged accounts.</td></tr>'}</tbody>
    </table>
    ${
      recip
        ? `<p style="margin:8px 0 4px;"><strong>Two-way flows</strong> — account pairs that sent flagged funds to each other (possible round-tripping):</p>
    <table><thead><tr><th>Account A</th><th>Account B</th></tr></thead><tbody>${recip}</tbody></table>`
        : ""
    }
    <p class="muted" style="margin-top:6px;">Use the Network Graph view in DeepGuard to explore the full multi-hop trail for any transaction.</p>
  </div>

  <div class="section">
    <div class="section-title">How To Read This Report</div>
    <p class="lead"><strong>Risk score (0–100)</strong> is the fraud probability from the XGBoost decision model, which also uses Autoencoder features. A transaction is <strong>flagged</strong> when its score reaches the alert threshold. Risk levels: ${bands}.</p>
    <p class="lead"><strong>Risk drivers</strong> come from SHAP, which splits each score into the contribution of every input feature: ▲ factors raised the risk, ▼ factors lowered it. <strong>Red flags in the data</strong> are facts read directly from the transaction and can be checked by hand. <strong>Typology</strong> is a rule-based label from the score and payment details.</p>
  </div>

  <div class="disclaimer">
    <strong>⚠️ Disclaimer:</strong> This report is generated by DeepGuard AI using machine learning models
    (Autoencoder + XGBoost, with an Isolation Forest anomaly signal). Results are for investigative purposes only and should be reviewed by
    qualified financial forensics professionals before legal action. AI-detected anomalies are not definitive evidence
    of fraud without human verification. DeepGuard — Iqra University FYP 2026.
  </div>

  <div class="disclaimer" style="background:#f0f9ff;border-color:#bae6fd;color:#0c4a6e;">
    <strong>🔒 Evidence Integrity Hash (SHA-256):</strong><br/>
    <span class="mono" style="word-break:break-all;">${evidenceHash}</span><br/>
    <strong>Server signature (HMAC-SHA256):</strong> <span class="mono" style="word-break:break-all;">${esc(extras.signature)}</span><br/>
    Generated at (UTC): <span class="mono">${esc(extras.generatedAtIso)}</span><br/>
    This fingerprint covers the job summary and every flagged transaction listed above, computed at generation time.
    Verify it via <span class="mono">GET /api/reports/verify/${esc(job.jobId)}?hash=&lt;hash&gt;&amp;signature=&lt;signature&gt;</span> — a mismatch
    means the evidence differs from what DeepGuard originally recorded for this job.
  </div>

</div>

<div class="footer">
  <div>
    <div class="footer-logo">🛡️ DEEPGUARD</div>
    <div>AI Financial Forensics Platform | Iqra University CS Batch 2023</div>
  </div>
  <div style="text-align:right">
    <div>Processing Time: ${job.processingTimeMs ? (job.processingTimeMs / 1000).toFixed(2) + "s" : "N/A"}</div>
    <div>Models: Autoencoder + XGBoost (+ Isolation Forest signal${job.usedGnn ? ", GNN" : ""}) + SHAP XAI</div>
  </div>
</div>

</body>
</html>`;
}

/** Render HTML → PDF with a locked-down headless Chromium. Always closes the browser. */
async function renderPdf(html, reportPath) {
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
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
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

    // Same visibility rule as the rest of the app (SHARED_HISTORY) — reports used to be
    // limited to the uploader even though everybody could see the job on the dashboard.
    const job = await Job.findOne(
      SHARED_HISTORY || can(req.userRole, "jobs:viewAll")
        ? { jobId }
        : { jobId, userId: req.userId },
    );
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
    const thresholdPct = await getThresholdPct(jobId, evidence);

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
    const reportGeneratedAt = new Date();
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
        generatedBy: `${req.user?.email || req.userId} (${req.userRole})`,
      },
    );

    const reportFileName = `deepguard_report_${jobId.replace(/[^A-Za-z0-9_-]/g, "")}_${Date.now()}.pdf`;
    reportPath = path.join(REPORTS_DIR, reportFileName);
    await exclusive(() => renderPdf(html, reportPath));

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
    const job = await Job.findOne({ jobId }).lean();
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
  _internals: { buildReportHTML, esc, loadReportData, renderPdf, getThresholdPct },
};
