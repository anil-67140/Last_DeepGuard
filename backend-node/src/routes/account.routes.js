const router = require("express").Router();
const { authenticate, requirePermission } = require("../middleware/auth.middleware");
const { visibleJobIds, jobScope } = require("../services/jobScope");
const { rateAccount, riskyAccounts, LEVELS } = require("../services/accountRisk.service");
const { distinctTransfers, keepDistinct } = require("../services/distinctTransfers");
const Transaction = require("../models/Transaction.model");
const Case = require("../models/Case.model");
const Job = require("../models/Job.model");
const { features: FEATURE_LABELS } = require("../services/featureLabels.json");

/**
 * The riskiest accounts: everyone who sent or received an alert, ranked by account risk score.
 *
 *   GET /api/accounts?level=&q=&jobId=&page=&limit=
 */
router.get("/", authenticate, requirePermission("cases:view"), async (req, res) => {
  try {
    const int = (v, def, max) => Math.min(Math.max(parseInt(v, 10) || def, 1), max);
    const page = int(req.query.page, 1, 1e5);
    const limit = int(req.query.limit, 25, 100);
    const jobId = str(req.query.jobId) || undefined;
    let ids = await visibleJobIds(req); // auditors: only their own analyses
    if (jobId) ids = ids.filter((x) => x === jobId);
    const level = LEVELS.includes(str(req.query.level)) ? str(req.query.level) : undefined;
    res.json(await riskyAccounts(jobScope(ids), { page, limit, level, q: str(req.query.q)?.slice(0, 100) }));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Account profile: everything DeepGuard knows about one account — money in / out, who it deals with, how its risk
 * changed over time, what typically made its transfers suspicious, and any investigation cases. A transfer that was
 * uploaded more than once counts once (services/distinctTransfers.js); `repeated` says how many extra copies there were.
 *
 *   GET /api/accounts/:account?jobId=<optional, limit to one analysis>
 */
const str = (v) => (typeof v === "string" ? v.trim() : v === undefined ? undefined : String(Array.isArray(v) ? v[0] : ""));
const r1 = (n) => Math.round((n || 0) * 10) / 10;

router.get("/:account", authenticate, requirePermission("cases:view"), async (req, res) => {
  try {
    const account = str(req.params.account)?.slice(0, 200);
    if (!account) return res.status(400).json({ error: "account is required" });
    const jobId = str(req.query.jobId) || undefined;
    const ids = await visibleJobIds(req); // auditors: only their own analyses
    if (jobId && ids && !ids.includes(jobId)) return res.status(404).json({ error: "No transactions found for this account" });
    const scope = jobId ? { jobId } : ids ? { jobId: { $in: ids } } : {};
    const outM = { ...scope, account };
    const inM = { ...scope, toAccount: account };

    const sideStats = (amountField) => ({
      $group: {
        _id: null,
        n: { $sum: "$n" },
        rows: { $sum: "$rows" },
        amount: { $sum: { $multiply: [`$${amountField}`, "$n"] } },
        flagged: { $sum: "$flagged" },
        flaggedAmount: { $sum: { $multiply: [`$${amountField}`, "$flagged"] } },
        maxRisk: { $max: "$maxRisk" },
        riskSum: { $sum: { $multiply: ["$avgRisk", "$n"] } },
        first: { $min: "$timestamp" },
        last: { $max: "$timestamp" },
      },
    });
    const counterparties = (field, amountField) => [
      { $group: { _id: `$${field}`, n: { $sum: "$n" }, amount: { $sum: { $multiply: [`$${amountField}`, "$n"] } }, flagged: { $sum: "$flagged" }, maxRisk: { $max: "$maxRisk" } } },
      { $sort: { flagged: -1, n: -1 } },
      { $limit: 8 },
    ];
    const daily = [
      {
        $group: {
          _id: { $dateToString: { format: "%Y-%m-%d", date: "$timestamp" } },
          n: { $sum: "$n" },
          flagged: { $sum: "$flagged" },
          maxRisk: { $max: "$maxRisk" },
        },
      },
    ];
    const formats = [{ $group: { _id: "$paymentFormat", n: { $sum: "$n" }, flagged: { $sum: "$flagged" } } }];

    const [outAgg, inAgg, flaggedRows, caseDocs, outJobs, inJobs] = await Promise.all([
      Transaction.aggregate([
        { $match: outM },
        ...distinctTransfers(scope),
        { $facet: { stats: [sideStats("amountPaid")], parties: counterparties("toAccount", "amountPaid"), daily, formats } },
      ]).allowDiskUse(true),
      Transaction.aggregate([
        { $match: inM },
        ...distinctTransfers(scope),
        { $facet: { stats: [sideStats("amountReceived")], parties: counterparties("account", "amountReceived"), daily, formats } },
      ]).allowDiskUse(true),
      Transaction.find(
        { ...scope, isFraud: true, $or: [{ account }, { toAccount: account }] },
        { jobId: 1, transactionId: 1, timestamp: 1, fromBank: 1, account: 1, toBank: 1, toAccount: 1, amountPaid: 1, paymentCurrency: 1, amountReceived: 1, receivingCurrency: 1, amountPaidUsd: 1, amountReceivedUsd: 1, paymentFormat: 1, riskScore: 1, riskLevel: 1, fraudCategory: 1, shapSigned: 1, shapValues: 1, reviewStatus: 1, reviewVerdict: 1 },
      )
        .sort({ riskScore: -1 })
        .limit(300)
        .lean(),
      Case.find({ ...scope, $or: [{ account }, { toAccount: account }] }, { history: 0 }).sort({ updatedAt: -1 }).limit(50).lean(),
      Transaction.distinct("jobId", outM),
      Transaction.distinct("jobId", inM),
    ]);
    const flaggedTx = keepDistinct(flaggedRows);

    const o = outAgg[0];
    const i = inAgg[0];
    const none = { n: 0, rows: 0, amount: 0, flagged: 0, flaggedAmount: 0, maxRisk: 0, riskSum: 0 };
    const so = o.stats[0] || none;
    const si = i.stats[0] || none;
    if (!so.n && !si.n) return res.status(404).json({ error: "No transactions found for this account" });

    // timeline: merge both directions per day
    const days = new Map();
    for (const d of [...o.daily, ...i.daily]) {
      const cur = days.get(d._id) || { day: d._id, n: 0, flagged: 0, maxRisk: 0 };
      cur.n += d.n;
      cur.flagged += d.flagged;
      cur.maxRisk = Math.max(cur.maxRisk, d.maxRisk || 0);
      days.set(d._id, cur);
    }
    const timeline = [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));

    const fmts = new Map();
    for (const f of [...o.formats, ...i.formats]) {
      const cur = fmts.get(f._id) || { format: f._id || "Unknown", n: 0, flagged: 0 };
      cur.n += f.n;
      cur.flagged += f.flagged;
      fmts.set(f._id, cur);
    }

    // What usually pushed this account's transfers into "suspicious": average positive SHAP over its flagged rows.
    const sums = {};
    let explained = 0;
    for (const t of flaggedTx) {
      const signed = t.shapSigned && Object.keys(t.shapSigned).length ? t.shapSigned : null;
      const src = signed || t.shapValues;
      if (!src || !Object.keys(src).length) continue;
      explained++;
      for (const [k, v] of Object.entries(src)) if (Number.isFinite(v) && v > 0) sums[k] = (sums[k] || 0) + v;
    }
    const reasons = Object.entries(sums)
      .map(([feature, total]) => ({ feature, label: FEATURE_LABELS[feature]?.label || feature, desc: FEATURE_LABELS[feature]?.desc || "", value: total / Math.max(explained, 1) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 6);

    const jobIds = new Set([...outJobs, ...inJobs]);
    const jobs = await Job.find({ jobId: { $in: [...jobIds] } }, { jobId: 1, originalName: 1, fileName: 1, completedAt: 1, createdAt: 1 })
      .sort({ createdAt: -1 })
      .limit(20)
      .lean();

    const total = so.n + si.n;
    const flagged = so.flagged + si.flagged;
    const maxRisk = Math.max(so.maxRisk || 0, si.maxRisk || 0);
    const confirmed = caseDocs.filter((c) => c.verdict === "confirmed_fraud").length;
    const { score: accountRisk, level, flaggedShare } = rateAccount({ maxRisk, flagged, total, confirmed });

    const side = (s) => ({ n: s.n, amount: s.amount, flagged: s.flagged, flaggedAmount: s.flaggedAmount, maxRisk: r1(s.maxRisk), avgRisk: r1(s.riskSum / Math.max(s.n, 1)), first: s.first, last: s.last });
    const party = (p) => ({ account: p._id, n: p.n, amount: p.amount, flagged: p.flagged, maxRisk: r1(p.maxRisk) });

    res.json({
      account,
      jobId: jobId || null,
      repeated: so.rows + si.rows - total,
      risk: { score: accountRisk, level, maxRisk: r1(maxRisk), flagged, total, flaggedShare, confirmedCases: confirmed },
      sent: side(so),
      received: side(si),
      passThrough: so.amount && si.amount ? Math.min(so.amount, si.amount) / Math.max(so.amount, si.amount) : 0,
      topReceivers: o.parties.map(party),
      topSenders: i.parties.map(party),
      timeline,
      formats: [...fmts.values()].sort((a, b) => b.n - a.n),
      reasons,
      flaggedTransactions: flaggedTx.slice(0, 25).map(({ shapSigned, shapValues, ...t }) => t),
      cases: caseDocs.map(({ notes, ...c }) => ({ ...c, noteCount: notes?.length || 0 })),
      jobs: jobs.map((j) => ({ jobId: j.jobId, fileName: j.originalName || j.fileName, completedAt: j.completedAt })),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
