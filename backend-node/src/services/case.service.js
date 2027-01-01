const Case = require("../models/Case.model");
const Transaction = require("../models/Transaction.model");
const Job = require("../models/Job.model");
const { features: FEATURE_LABELS } = require("./featureLabels.json");

const { STATUSES, VERDICTS } = Case;
const { can } = require("../config/permissions");
const { canSeeJob } = require("./jobScope");

// A case may only be handed to someone of the SAME organization whose role can work cases (admin / auditor) and who can
// open the file. If that cannot be confirmed, the assignment is refused (fail closed).
async function assertCanWorkCases(id, orgId, jobId) {
  const { caseWorkerRole } = require("./org.service"); // lazy: avoids a require cycle at start-up
  let role = null;
  try {
    role = orgId ? await caseWorkerRole(orgId, id) : null;
  } catch {
    role = null;
  }
  if (!role)
    throw new CaseError(400, "This person cannot work cases (only admins and auditors of your organization can be assigned)");
  // auditors only see their own uploads, so they can't be given a case from somebody else's file
  if (!(await canSeeJob({ orgId, userId: id, userRole: role }, jobId)))
    throw new CaseError(409, "This auditor cannot see this file, so the case can't be assigned to them");
}

const who = (req) => ({ id: req.user?.id, email: req.user?.email });

// The fields copied from the transaction into the case (see Case.model.js).
function snapshot(tx, fileName) {
  return {
    jobId: tx.jobId,
    transactionId: tx.transactionId,
    fileName,
    account: tx.account,
    toAccount: tx.toAccount,
    amount: tx.amountPaid,
    currency: tx.paymentCurrency,
    amountUsd: tx.amountPaidUsd ?? null,
    paymentFormat: tx.paymentFormat,
    timestamp: tx.timestamp,
    riskScore: tx.riskScore,
    riskLevel: tx.riskLevel,
    fraudCategory: tx.fraudCategory,
    priority: tx.priority,
    ruleHits: tx.ruleHits,
    ruleAlert: tx.ruleAlert || undefined,
  };
}

// Mirror the case state onto the transaction (the alert queue reads it from there).
async function mirror(c) {
  await Transaction.updateOne(
    { jobId: c.jobId, transactionId: c.transactionId },
    { $set: { reviewStatus: c.status, reviewVerdict: c.verdict || null } },
  );
}

/**
 * Re-apply case state after a job's transactions were rewritten (a retried upload deletes and re-inserts them).
 */
async function syncMirrorForJob(jobId) {
  const cases = await Case.find({ jobId }, { transactionId: 1, status: 1, verdict: 1 }).lean();
  if (!cases.length) return 0;
  await Transaction.bulkWrite(
    cases.map((c) => ({
      updateOne: {
        filter: { jobId, transactionId: c.transactionId },
        update: { $set: { reviewStatus: c.status, reviewVerdict: c.verdict || null } },
      },
    })),
    { ordered: false },
  );
  return cases.length;
}

class CaseError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Apply one change to the case of (jobId, transactionId), creating the case on first touch.
 *   change = { status?, verdict?, assignee? ("me" | "none" | {id,email}), note? }
 * Rules: closing needs a verdict; a verdict closes the case; reopening clears the verdict.
 */
// Edits to the same case are queued one after another (read → change → save), so two people saving the same alert at
// the same moment cannot overwrite each other's note or status. The backend runs as a single process (see
// docker-compose.yml); every case write goes through applyChange.
const caseLocks = new Map(); // "jobId:transactionId" -> tail of the queue

function withCaseLock(key, fn) {
  const prev = caseLocks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.catch(() => {});
  caseLocks.set(key, tail);
  tail.then(() => { if (caseLocks.get(key) === tail) caseLocks.delete(key); });
  return run;
}

function applyChange(jobId, transactionId, change, req) {
  return withCaseLock(`${jobId}:${transactionId}`, () => applyChangeUnlocked(jobId, transactionId, change, req));
}

async function applyChangeUnlocked(jobId, transactionId, change, req) {
  try {
    return await applyChangeOnce(jobId, transactionId, change, req);
  } catch (err) {
    // two people opened the same alert's case at the same moment: the second insert hits the unique index —
    // the case exists now, so apply the change to it
    if (err?.code === 11000) return applyChangeOnce(jobId, transactionId, change, req);
    throw err;
  }
}

async function applyChangeOnce(jobId, transactionId, change, req) {
  const actor = who(req);
  let c = await Case.findOne({ jobId, transactionId });
  if (!c) {
    const tx = await Transaction.findOne({ jobId, transactionId }).lean();
    if (!tx) throw new CaseError(404, "Transaction not found");
    const job = await Job.findOne({ jobId }, { fileName: 1, originalName: 1 }).lean();
    c = new Case({
      ...snapshot(tx, job?.originalName || job?.fileName),
      createdBy: actor,
      history: [{ ...hist(actor), action: "created", to: "open" }],
    });
  }

  const { status, verdict, assignee, note } = change;

  if (status !== undefined && !STATUSES.includes(status))
    throw new CaseError(400, `status must be one of ${STATUSES.join(", ")}`);
  if (verdict !== undefined && verdict !== null && !VERDICTS.includes(verdict))
    throw new CaseError(400, `verdict must be one of ${VERDICTS.join(", ")}`);
  if (status === "closed" && !verdict && !c.verdict)
    throw new CaseError(400, "Closing a case needs a verdict: confirmed_fraud or false_positive");
  if (note !== undefined && (typeof note !== "string" || !note.trim()))
    throw new CaseError(400, "note must be non-empty text");

  if (assignee !== undefined) {
    const next =
      assignee === "me"
        ? actor
        : assignee === "none" || assignee === null
          ? null
          : typeof assignee === "object" && typeof assignee.id === "string"
            ? { id: assignee.id.slice(0, 64), email: String(assignee.email || "").slice(0, 200) }
            : undefined;
    if (next === undefined) throw new CaseError(400, "assignee must be 'me', 'none' or {id, email}");
    if (next && next.id !== actor.id && next.id !== c.assignee?.id) await assertCanWorkCases(next.id, req.orgId, jobId);
    if ((c.assignee?.id || null) !== (next?.id || null)) {
      c.history.push({
        ...hist(actor),
        action: next ? "assigned" : "unassigned",
        from: c.assignee?.email || "",
        to: next?.email || "",
      });
      c.assignee = next;
      if (next && c.status === "open" && status === undefined) {
        c.history.push({ ...hist(actor), action: "status", from: "open", to: "in_review" });
        c.status = "in_review"; // taking a case starts the review
      }
    }
  }

  if (verdict !== undefined && verdict !== c.verdict) {
    c.history.push({ ...hist(actor), action: "verdict", from: c.verdict || "", to: verdict || "" });
    c.verdict = verdict;
    if (verdict && status === undefined) change = { ...change, status: "closed" };
  }

  const nextStatus = change.status;
  if (nextStatus !== undefined && nextStatus !== c.status) {
    c.history.push({ ...hist(actor), action: "status", from: c.status, to: nextStatus });
    c.status = nextStatus;
  }
  if (c.status === "closed" && !c.verdict)
    throw new CaseError(400, "A closed case needs a verdict — reopen it instead of clearing the verdict");
  if (c.status === "closed") {
    if (!c.closedAt) {
      c.closedAt = new Date();
      c.closedBy = actor;
    }
  } else {
    if (c.verdict) c.history.push({ ...hist(actor), action: "verdict", from: c.verdict, to: "" });
    c.verdict = null; // reopened
    c.closedAt = null;
    c.closedBy = null;
  }

  if (note !== undefined) {
    c.notes.push({ ...hist(actor), text: note.trim().slice(0, 4000) });
    c.history.push({ ...hist(actor), action: "note" });
  }
  if (c.history.length > 500) c.history = c.history.slice(-500);

  await c.save();
  await mirror(c);
  return c.toObject();
}

const hist = (actor) => ({ at: new Date(), userId: actor.id, email: actor.email });

// ── reasons (from the stored signed SHAP values) ─────────────────────────────
function topReasons(tx, n = 5) {
  const signed = tx.shapSigned && Object.keys(tx.shapSigned).length ? tx.shapSigned : null;
  const src = signed || tx.shapValues || {};
  return Object.entries(src)
    .filter(([, v]) => Number.isFinite(v) && (signed ? v > 0 : v > 0))
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([feature, value]) => ({
      feature,
      label: FEATURE_LABELS[feature]?.label || feature,
      desc: FEATURE_LABELS[feature]?.desc || "",
      value: Math.round(value * 1000) / 1000,
    }));
}

// ── SAR (Suspicious Activity Report) draft ───────────────────────────────────
const fmtMoney = (n, cur) =>
  `${Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${cur || ""}`.trim();
const fmtDate = (d) => (d ? new Date(d).toISOString().replace("T", " ").slice(0, 16) + " UTC" : "unknown");

async function buildSar(jobId, transactionId, req) {
  const tx = await Transaction.findOne({ jobId, transactionId }).lean();
  if (!tx) throw new CaseError(404, "Transaction not found");
  const [c, job] = await Promise.all([
    Case.findOne({ jobId, transactionId }).lean(),
    Job.findOne({ jobId }, { originalName: 1, fileName: 1, completedAt: 1 }).lean(),
  ]);

  // Activity of the two accounts in the same analysis, for the "pattern" section.
  const [senderOut, receiverIn, related] = await Promise.all([
    Transaction.aggregate([
      { $match: { jobId, account: tx.account } },
      { $group: { _id: null, n: { $sum: 1 }, amount: { $sum: "$amountPaid" }, flagged: { $sum: { $cond: ["$isFraud", 1, 0] } }, to: { $addToSet: "$toAccount" }, cur: { $addToSet: "$paymentCurrency" } } },
      { $project: { n: 1, amount: 1, flagged: 1, cur: 1, counterparties: { $size: "$to" } } },
    ]),
    Transaction.aggregate([
      { $match: { jobId, toAccount: tx.toAccount } },
      { $group: { _id: null, n: { $sum: 1 }, amount: { $sum: "$amountReceived" }, flagged: { $sum: { $cond: ["$isFraud", 1, 0] } }, from: { $addToSet: "$account" }, cur: { $addToSet: "$receivingCurrency" } } },
      { $project: { n: 1, amount: 1, flagged: 1, cur: 1, counterparties: { $size: "$from" } } },
    ]),
    Transaction.find(
      { jobId, isFraud: true, $or: [{ account: { $in: [tx.account, tx.toAccount] } }, { toAccount: { $in: [tx.account, tx.toAccount] } }], transactionId: { $ne: transactionId } },
      { transactionId: 1, timestamp: 1, account: 1, toAccount: 1, amountPaid: 1, paymentCurrency: 1, riskScore: 1, paymentFormat: 1 },
    )
      .sort({ riskScore: -1 })
      .limit(10)
      .lean(),
  ]);
  const s = senderOut[0] || { n: 0, amount: 0, flagged: 0, counterparties: 0 };
  const r = receiverIn[0] || { n: 0, amount: 0, flagged: 0, counterparties: 0 };
  const reasons = topReasons(tx, 5);

  const sections = {
    subject: {
      sender: { account: tx.account, bank: tx.fromBank },
      receiver: { account: tx.toAccount, bank: tx.toBank },
    },
    transaction: {
      id: tx.transactionId,
      date: tx.timestamp,
      amountPaid: tx.amountPaid,
      paymentCurrency: tx.paymentCurrency,
      amountReceived: tx.amountReceived,
      receivingCurrency: tx.receivingCurrency,
      paymentFormat: tx.paymentFormat,
    },
    detection: {
      riskScore: tx.riskScore,
      riskLevel: tx.riskLevel,
      typology: tx.fraudCategory,
      priority: tx.priority ?? null,
      ruleHits: tx.ruleHits || [],
      anomalyScore: tx.autoencoderScore,
      reasons,
    },
    pattern: { senderActivity: s, receiverActivity: r, relatedFlagged: related },
    review: c
      ? { status: c.status, verdict: c.verdict, assignee: c.assignee, notes: c.notes.slice(-5) }
      : null,
    source: { jobId, file: job?.originalName || job?.fileName, analysedAt: job?.completedAt },
  };

  const lines = [];
  lines.push("SUSPICIOUS ACTIVITY REPORT — DRAFT");
  lines.push(`Prepared with DeepGuard on ${fmtDate(new Date())} by ${req.user?.email || "unknown"}`);
  lines.push("Status: DRAFT for investigator review. Not filed. Verify every fact before submission.");
  lines.push("");
  lines.push("1. SUBJECTS");
  lines.push(`   Originator account:  ${tx.account} (bank ${tx.fromBank || "n/a"})`);
  lines.push(`   Beneficiary account: ${tx.toAccount} (bank ${tx.toBank || "n/a"})`);
  lines.push("");
  lines.push("2. SUSPICIOUS TRANSACTION");
  lines.push(`   Reference:  ${tx.transactionId}`);
  lines.push(`   Date/time:  ${fmtDate(tx.timestamp)}`);
  lines.push(`   Amount:     ${fmtMoney(tx.amountPaid, tx.paymentCurrency)} sent, ${fmtMoney(tx.amountReceived, tx.receivingCurrency)} received`);
  lines.push(`   Channel:    ${tx.paymentFormat || "n/a"}`);
  lines.push("");
  lines.push("3. WHY IT WAS FLAGGED");
  lines.push(`   DeepGuard risk score ${tx.riskScore}/100 (${tx.riskLevel}). Suspected typology: ${tx.fraudCategory || "n/a"}.`);
  if (tx.priority) lines.push(`   Triage priority: P${4 - tx.priority}${tx.ruleAlert ? ` (raised by AML rules; the model alone scored it ${tx.riskLevel})` : ""}.`);
  if (tx.ruleHits?.length) {
    const { RULES } = require("../config/triage");
    lines.push("   AML scenario rules matched:");
    tx.ruleHits.forEach((r) => lines.push(`   - ${RULES[r]?.label || r}: ${RULES[r]?.desc || ""}`));
  }
  if (reasons.length) {
    lines.push("   Main factors that raised the risk (SHAP explanation of the model's decision):");
    reasons.forEach((x, i) => lines.push(`   ${i + 1}) ${x.label}${x.desc ? ` — ${x.desc}` : ""}`));
  }
  lines.push("");
  lines.push("4. ACTIVITY PATTERN (same analysis)");
  // amounts are only added up when every transfer is in one currency
  const total = (x) =>
    (x.cur || []).filter(Boolean).length === 1
      ? ` totalling ${fmtMoney(x.amount, x.cur.find(Boolean))}`
      : (x.cur || []).length > 1
        ? ` in ${x.cur.length} currencies`
        : "";
  lines.push(`   Originator sent ${s.n} transfer(s)${total(s)} to ${s.counterparties} account(s); ${s.flagged} were flagged.`);
  lines.push(`   Beneficiary received ${r.n} transfer(s)${total(r)} from ${r.counterparties} account(s); ${r.flagged} were flagged.`);
  if (related.length) {
    lines.push(`   Other flagged transfers involving these accounts (${related.length} shown):`);
    related.forEach((t) =>
      lines.push(`   - ${t.transactionId}  ${fmtDate(t.timestamp)}  ${t.account} → ${t.toAccount}  ${fmtMoney(t.amountPaid, t.paymentCurrency)}  risk ${t.riskScore}`),
    );
  }
  lines.push("");
  lines.push("5. INVESTIGATION");
  if (c) {
    lines.push(`   Case status: ${c.status.replace("_", " ")}${c.verdict ? `, verdict: ${c.verdict.replace("_", " ")}` : ""}${c.assignee?.email ? `, investigator: ${c.assignee.email}` : ""}.`);
    c.notes.slice(-5).forEach((n) => lines.push(`   Note (${n.email || "user"}, ${fmtDate(n.at)}): ${n.text}`));
  } else {
    lines.push("   No investigation recorded yet.");
  }
  lines.push("");
  lines.push("6. SOURCE");
  lines.push(`   Analysis ${jobId}${job?.originalName || job?.fileName ? ` of file "${job.originalName || job.fileName}"` : ""}${job?.completedAt ? `, completed ${fmtDate(job.completedAt)}` : ""}.`);

  return { generatedAt: new Date(), sections, text: lines.join("\n") };
}

// ── summary for the Cases page / model-performance feedback ──────────────────
// jobIds: null = every analysis, else only these (an auditor's own)
async function summary(userId, jobIds = null, { untriaged: untriagedQuery } = {}) {
  const scope = jobIds ? { jobId: { $in: jobIds } } : {};
  const [byStatus, byVerdict, untriaged, mine, closeTimes, byCategory, scoreBands, byPriority, byRule] = await Promise.all([
    Case.aggregate([{ $match: scope }, { $group: { _id: "$status", n: { $sum: 1 } } }]),
    Case.aggregate([{ $match: { verdict: { $ne: null }, ...scope } }, { $group: { _id: "$verdict", n: { $sum: 1 } } }]),
    Transaction.countDocuments(untriagedQuery || { isFraud: true, reviewStatus: null, ...scope }),
    Case.countDocuments({ "assignee.id": userId, status: { $ne: "closed" }, ...scope }),
    Case.aggregate([
      { $match: { closedAt: { $ne: null }, ...scope } },
      { $group: { _id: null, avgMs: { $avg: { $subtract: ["$closedAt", "$createdAt"] } } } },
    ]),
    Case.aggregate([
      { $match: { verdict: { $ne: null }, ...scope } },
      { $group: { _id: { c: "$fraudCategory", v: "$verdict" }, n: { $sum: 1 } } },
    ]),
    Case.aggregate([
      { $match: { verdict: { $ne: null }, ...scope } },
      {
        $bucket: {
          groupBy: "$riskScore",
          boundaries: [0, 50, 60, 70, 80, 90, 101],
          default: "other",
          output: {
            confirmed: { $sum: { $cond: [{ $eq: ["$verdict", "confirmed_fraud"] }, 1, 0] } },
            falsePositive: { $sum: { $cond: [{ $eq: ["$verdict", "false_positive"] }, 1, 0] } },
          },
        },
      },
    ]),
    // feedback per triage priority and per AML rule: is P1 really more precise than P2, which rules are worth it?
    Case.aggregate([
      { $match: { verdict: { $ne: null }, ...scope } },
      { $group: { _id: { p: "$priority", v: "$verdict" }, n: { $sum: 1 } } },
    ]),
    Case.aggregate([
      { $match: { verdict: { $ne: null }, "ruleHits.0": { $exists: true }, ...scope } },
      { $unwind: "$ruleHits" },
      { $group: { _id: { r: "$ruleHits", v: "$verdict" }, n: { $sum: 1 } } },
    ]),
  ]);
  const fb = (rows, key, label) => {
    const m = {};
    for (const x of rows) {
      const k = x._id[key] ?? "none";
      m[k] = m[k] || { [label]: k, confirmed: 0, falsePositive: 0 };
      m[k][x._id.v === "confirmed_fraud" ? "confirmed" : "falsePositive"] += x.n;
    }
    // most reviewed first, then by name, so the order never depends on the database's grouping
    return Object.values(m)
      .map((x) => ({ ...x, precision: x.confirmed / Math.max(x.confirmed + x.falsePositive, 1) }))
      .sort((a, b) => b.confirmed + b.falsePositive - (a.confirmed + a.falsePositive) || String(a[label]).localeCompare(String(b[label])));
  };
  const st = Object.fromEntries(byStatus.map((x) => [x._id, x.n]));
  const vd = Object.fromEntries(byVerdict.map((x) => [x._id, x.n]));
  const confirmed = vd.confirmed_fraud || 0;
  const falsePositive = vd.false_positive || 0;
  const reviewed = confirmed + falsePositive;

  const cats = {};
  for (const x of byCategory) {
    const k = x._id.c || "Unknown";
    cats[k] = cats[k] || { category: k, confirmed: 0, falsePositive: 0 };
    cats[k][x._id.v === "confirmed_fraud" ? "confirmed" : "falsePositive"] += x.n;
  }
  const labels = { 0: "<50", 50: "50–59", 60: "60–69", 70: "70–79", 80: "80–89", 90: "90–100" };

  return {
    untriaged,
    open: st.open || 0,
    in_review: st.in_review || 0,
    escalated: st.escalated || 0,
    closed: st.closed || 0,
    mine,
    feedback: {
      reviewed,
      confirmed,
      falsePositive,
      precision: reviewed ? confirmed / reviewed : null, // precision of the model on alerts people actually checked
      avgHoursToClose: closeTimes[0] ? closeTimes[0].avgMs / 3.6e6 : null,
      byCategory: Object.values(cats)
        .map((x) => ({ ...x, precision: x.confirmed / Math.max(x.confirmed + x.falsePositive, 1) }))
        .sort((a, b) => b.confirmed + b.falsePositive - (a.confirmed + a.falsePositive)),
      byScore: scoreBands
        .filter((b) => b._id !== "other")
        .map((b) => ({
          band: labels[b._id] || String(b._id),
          confirmed: b.confirmed,
          falsePositive: b.falsePositive,
          precision: b.confirmed / Math.max(b.confirmed + b.falsePositive, 1),
        })),
      byPriority: fb(byPriority, "p", "priority").sort((a, b) => (b.priority === "none" ? -1 : b.priority) - (a.priority === "none" ? -1 : a.priority)),
      byRule: fb(byRule, "r", "rule"),
    },
  };
}

module.exports = { applyChange, buildSar, summary, syncMirrorForJob, topReasons, snapshot, CaseError, STATUSES, VERDICTS };
