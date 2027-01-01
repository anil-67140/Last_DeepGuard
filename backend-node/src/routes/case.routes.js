const router = require("express").Router();
const { authenticate, requirePermission } = require("../middleware/auth.middleware");
const { visibleJobIds, jobScope, canSeeJob, guardJobParam } = require("../services/jobScope");
router.param("jobId", guardJobParam); // any :jobId the caller may not see → 404
const Case = require("../models/Case.model");
const Transaction = require("../models/Transaction.model");
const Job = require("../models/Job.model");
const cases = require("../services/case.service");
const triage = require("../services/triage.service");
const { expectedLoss, expectedLossExpr } = require("../services/money");

/**
 * Case management + investigator feedback.
 *
 *   GET    /api/cases/summary                       counts per queue + feedback (precision on reviewed alerts)
 *   GET    /api/cases/worklist                      today's worklist: every P1 + top P2 alerts up to the team's capacity
 *   GET    /api/cases/accounts                      open alerts grouped per sender account (one investigation each)
 *   GET    /api/cases?queue=untriaged|open|in_review|escalated|closed|active|mine|all   the alert / case list
 *          sort=loss: largest expected loss first (amount in USD × risk score); also for /worklist
 *   GET    /api/cases/assignees                     people a case can be given to (admin / auditor)
 *   GET    /api/cases/labels/export                 reviewed alerts as labelled data for retraining (admin / auditor)
 *   POST   /api/cases/bulk                          one change for up to 200 alerts
 *   GET    /api/cases/:jobId/:transactionId         the case of one alert (null if nobody touched it yet)
 *   PATCH  /api/cases/:jobId/:transactionId         change it: { status, verdict, assignee, note }
 *   GET    /api/cases/:jobId/:transactionId/sar     Suspicious Activity Report draft
 *
 * Viewing needs "cases:view" (every role); changing a case or drafting a SAR needs "cases:work" (admin, auditor);
 * the verdict export needs "data:export". Auditors are limited to their own analyses.
 */
const view = requirePermission("cases:view");
const work = requirePermission("cases:work");

const str = (v) => (typeof v === "string" ? v.trim() : v === undefined ? undefined : String(Array.isArray(v) ? v[0] : ""));
const int = (v, def, min, max) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
};
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const QUEUES = ["untriaged", "open", "in_review", "escalated", "closed", "active", "mine", "all"];
const LEVELS = ["Low", "Medium", "High", "Critical"];

const fail = (res, err) =>
  res.status(err.status || 500).json({ error: err.status ? err.message : `Case operation failed: ${err.message}` });

// One row shape for both untouched alerts (from transactions) and cases.
const fromTx = (t, fileName) => ({
  ...cases.snapshot(t, fileName),
  expectedLoss: expectedLoss(t.amountPaid, t.paymentCurrency, t.riskScore, t.amountPaidUsd),
  case: null,
});
const fromCase = (c) => {
  const { notes, history, ...rest } = c;
  return { ...rest, expectedLoss: expectedLoss(c.amount, c.currency, c.riskScore, c.amountUsd), noteCount: notes?.length || 0, lastNote: notes?.length ? notes[notes.length - 1] : null, case: true };
};

async function fileNames(jobIds) {
  const jobs = await Job.find({ jobId: { $in: [...new Set(jobIds)] } }, { jobId: 1, originalName: 1, fileName: 1 }).lean();
  return new Map(jobs.map((j) => [j.jobId, j.originalName || j.fileName]));
}

router.get("/summary", authenticate, view, async (req, res) => {
  try {
    const ids = await visibleJobIds(req);
    res.json(await cases.summary(req.user.id, ids, { untriaged: await triage.untriagedFilter(req.orgId, jobScope(ids)) }));
  } catch (err) {
    fail(res, err);
  }
});

router.get("/worklist", authenticate, view, async (req, res) => {
  try {
    const ids = await visibleJobIds(req);
    const w = await triage.worklist(req.orgId, jobScope(ids), jobScope(ids), { byLoss: str(req.query.sort) === "loss" });
    const names = await fileNames(w.items.map((r) => r.jobId));
    res.json({ ...w, items: w.items.map((t) => fromTx(t, names.get(t.jobId))) });
  } catch (err) {
    fail(res, err);
  }
});

router.get("/accounts", authenticate, view, async (req, res) => {
  try {
    const ids = await visibleJobIds(req);
    res.json(
      await triage.byAccount(req.orgId, jobScope(ids), {
        page: int(req.query.page, 1, 1, 1e5),
        limit: int(req.query.limit, 25, 1, 100),
        q: str(req.query.q)?.slice(0, 100),
      }),
    );
  } catch (err) {
    fail(res, err);
  }
});

router.get("/", authenticate, view, async (req, res) => {
  try {
    const queue = QUEUES.includes(str(req.query.queue)) ? str(req.query.queue) : "untriaged";
    const page = int(req.query.page, 1, 1, 1e5);
    const limit = int(req.query.limit, 25, 1, 100);
    const jobId = str(req.query.jobId);
    const level = LEVELS.includes(str(req.query.level)) ? str(req.query.level) : undefined;
    const q = str(req.query.q)?.slice(0, 100);
    const rx = q ? { $regex: escapeRegex(q), $options: "i" } : null;
    const account = str(req.query.account)?.slice(0, 64); // exact sender account (the "by account" view)
    const priority = [1, 2, 3].includes(Number(req.query.priority)) ? Number(req.query.priority) : undefined;
    const byLoss = str(req.query.sort) === "loss";
    const ids = await visibleJobIds(req);
    if (jobId && ids && !ids.includes(jobId)) return res.json({ queue, items: [], total: 0, page, limit });

    if (queue === "untriaged") {
      // model alerts + rule alerts nobody has opened yet, minus this organization's suppressions; most urgent first
      const extra = {};
      if (jobId) extra.jobId = jobId;
      if (level) extra.riskLevel = level;
      if (account) extra.account = account;
      if (priority) extra.priority = priority;
      if (rx) extra.$or = [{ transactionId: rx }, { account: rx }, { toAccount: rx }, { fraudCategory: rx }];
      const query = await triage.untriagedFilter(req.orgId, jobScope(ids), extra);
      const [rows, total] = await Promise.all([
        byLoss ? triage.findByLoss(query, (page - 1) * limit, limit) : Transaction.find(query, {
          jobId: 1, transactionId: 1, account: 1, toAccount: 1, amountPaid: 1, paymentCurrency: 1, amountPaidUsd: 1,
          paymentFormat: 1, timestamp: 1, riskScore: 1, riskLevel: 1, fraudCategory: 1, priority: 1, ruleHits: 1, ruleAlert: 1,
        })
          .sort({ priority: -1, riskScore: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        Transaction.countDocuments(query),
      ]);
      const names = await fileNames(rows.map((r) => r.jobId));
      return res.json({ queue, items: rows.map((t) => fromTx(t, names.get(t.jobId))), total, page, limit });
    }

    const query = { ...jobScope(ids) };
    if (["open", "in_review", "escalated", "closed"].includes(queue)) query.status = queue;
    if (queue === "active") query.status = { $ne: "closed" };
    if (queue === "mine") Object.assign(query, { "assignee.id": req.user.id, status: { $ne: "closed" } });
    if (jobId) query.jobId = jobId;
    if (level) query.riskLevel = level;
    if (account) query.account = account;
    if (priority) query.priority = priority;
    if (str(req.query.verdict) && cases.VERDICTS.includes(str(req.query.verdict))) query.verdict = str(req.query.verdict);
    if (rx) query.$or = [{ transactionId: rx }, { account: rx }, { toAccount: rx }, { fraudCategory: rx }, { "assignee.email": rx }];
    const sort = queue === "closed" ? { closedAt: -1 } : { riskScore: -1, updatedAt: -1 };
    const [rows, total] = await Promise.all([
      byLoss
        ? Case.aggregate([
            { $match: query },
            { $project: { history: 0 } },
            { $addFields: { loss: expectedLossExpr("amount", "currency") } },
            { $sort: { loss: -1, riskScore: -1, _id: 1 } },
            { $skip: (page - 1) * limit },
            { $limit: limit },
            { $project: { loss: 0 } },
          ])
        : Case.find(query, { history: 0 }).sort(sort).skip((page - 1) * limit).limit(limit).lean(),
      Case.countDocuments(query),
    ]);
    res.json({ queue, items: rows.map(fromCase), total, page, limit });
  } catch (err) {
    fail(res, err);
  }
});

router.get("/assignees", authenticate, work, async (req, res) => {
  try {
    // only people of this organization who can work cases can be given one
    const { caseWorkers } = require("../services/org.service");
    let people = await caseWorkers(req.orgId);
    // ?jobId=: only people who can open that file (auditors see just their own uploads)
    const jobId = str(req.query.jobId);
    if (jobId) {
      const sees = await Promise.all(
        people.map((p) => canSeeJob({ orgId: req.orgId, userId: p.id, userRole: p.role }, jobId)),
      );
      people = people.filter((_, i) => sees[i]);
    }
    res.json(people);
  } catch (err) {
    fail(res, err);
  }
});

// Reviewed alerts as labelled training data: what the model said vs what the investigator decided.
router.get("/labels/export", authenticate, requirePermission("data:export"), async (req, res) => {
  try {
    const cols = [
      "jobId", "transactionId", "timestamp", "account", "toAccount", "amount", "currency", "paymentFormat",
      "riskScore", "riskLevel", "fraudCategory", "priority", "ruleHits", "verdict", "label", "closedAt", "closedBy",
    ];
    const cell = (v) => {
      if (v === null || v === undefined) return "";
      let s = v instanceof Date ? v.toISOString() : String(v);
      if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
      return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", `attachment; filename="deepguard_investigator_labels.csv"`);
    res.write(cols.join(",") + "\n");
    const scope = jobScope(await visibleJobIds(req));
    const cursor = Case.find({ verdict: { $ne: null }, ...scope }, { notes: 0, history: 0 }).sort({ closedAt: 1 }).lean().cursor();
    for await (const c of cursor) {
      const row = { ...c, label: c.verdict === "confirmed_fraud" ? 1 : 0, closedBy: c.closedBy?.email, ruleHits: (c.ruleHits || []).join("|") };
      res.write(cols.map((k) => cell(row[k])).join(",") + "\n");
    }
    res.end();
  } catch (err) {
    if (!res.headersSent) fail(res, err);
    else res.end();
  }
});

router.post("/bulk", authenticate, work, async (req, res) => {
  try {
    const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 200) : [];
    if (!items.length) return res.status(400).json({ error: "items must be a non-empty list of {jobId, transactionId}" });
    const { status, verdict, assignee, note } = req.body || {};
    const change = Object.fromEntries(Object.entries({ status, verdict, assignee, note }).filter(([, v]) => v !== undefined));
    if (!Object.keys(change).length) return res.status(400).json({ error: "nothing to change" });
    // Rules that hold for every item are checked once, up front, so a bulk change never stops halfway.
    if (status !== undefined && !cases.STATUSES.includes(status)) return res.status(400).json({ error: "invalid status" });
    if (verdict !== undefined && verdict !== null && !cases.VERDICTS.includes(verdict)) return res.status(400).json({ error: "invalid verdict" });
    if (status === "closed" && !verdict) return res.status(400).json({ error: "Closing cases in bulk needs a verdict" });
    const ids = await visibleJobIds(req);
    const done = [];
    const failed = [];
    for (const it of items) {
      const jobId = str(it?.jobId);
      const transactionId = str(it?.transactionId);
      if (!jobId || !transactionId) {
        failed.push({ ...it, error: "jobId and transactionId are required" });
        continue;
      }
      if (ids && !ids.includes(jobId)) {
        failed.push({ jobId, transactionId, error: "Transaction not found" });
        continue;
      }
      try {
        await cases.applyChange(jobId, transactionId, change, req);
        done.push({ jobId, transactionId });
      } catch (e) {
        if (e.status === 400 || e.status === 403) return fail(res, e); // same rule fails for every item
        failed.push({ jobId, transactionId, error: e.message });
      }
    }
    res.json({ updated: done.length, failed });
  } catch (err) {
    fail(res, err);
  }
});

router.get("/:jobId/:transactionId", authenticate, view, async (req, res) => {
  try {
    if (!(await canSeeJob(req, str(req.params.jobId)))) return res.json({ case: null });
    const c = await Case.findOne({ jobId: str(req.params.jobId), transactionId: str(req.params.transactionId) }).lean();
    res.json({ case: c || null });
  } catch (err) {
    fail(res, err);
  }
});

router.patch("/:jobId/:transactionId", authenticate, work, async (req, res) => {
  try {
    if (!(await canSeeJob(req, str(req.params.jobId)))) return res.status(404).json({ error: "Transaction not found" });
    const { status, verdict, assignee, note } = req.body || {};
    const change = Object.fromEntries(Object.entries({ status, verdict, assignee, note }).filter(([, v]) => v !== undefined));
    if (!Object.keys(change).length) return res.status(400).json({ error: "nothing to change" });
    const c = await cases.applyChange(str(req.params.jobId), str(req.params.transactionId), change, req);
    res.json({ case: c });
  } catch (err) {
    fail(res, err);
  }
});

router.get("/:jobId/:transactionId/sar", authenticate, work, async (req, res) => {
  try {
    if (!(await canSeeJob(req, str(req.params.jobId)))) return res.status(404).json({ error: "Transaction not found" });
    res.json(await cases.buildSar(str(req.params.jobId), str(req.params.transactionId), req));
  } catch (err) {
    fail(res, err);
  }
});

module.exports = router;
