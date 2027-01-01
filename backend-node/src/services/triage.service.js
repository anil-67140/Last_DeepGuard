const mongoose = require("mongoose");
const Transaction = require("../models/Transaction.model");
const Job = require("../models/Job.model");
const Case = require("../models/Case.model");
const Organization = require("../models/Organization.model");
const Suppression = require("../models/Suppression.model");
const { findCycles } = require("./cycles");
const { toUsd, expectedLossExpr } = require("./money");
const { RULES, RULE_CODES, PRIORITY, resolve, validate, DEFAULTS } = require("../config/triage");

/**
 * Alert triage (see config/triage.js for the policy):
 *   1. AML scenario rules run over one whole analysis (MongoDB aggregations; CYCLE needs path search: services/cycles.js)
 *   2. every alert gets a priority (P1 escalate / P2 review / P3 monitor)
 *   3. the review queue is read through suppressions and cut to the team's daily capacity (worklist)
 *
 * The model's own decision (isFraud, riskScore, riskLevel) is never changed: model metrics stay comparable, and a
 * rule-raised alert is marked separately (ruleAlert).
 */

const MAX_IDS_PER_GROUP = 5000; // a single account's matches in one window; keeps every aggregation document small
const CHUNK = 5000;

// ── settings ─────────────────────────────────────────────────────────────────
async function getSettings(orgId) {
  if (!orgId) return resolve(null);
  const org = await Organization.findOne({ orgId }, { triage: 1 }).lean();
  return resolve(org?.triage);
}

async function saveSettings(orgId, update) {
  const org = await Organization.findOne({ orgId }, { triage: 1 }).lean();
  const next = validate(update, org?.triage);
  await Organization.updateOne({ orgId }, { $set: { triage: next } });
  return next;
}

// ── rules ────────────────────────────────────────────────────────────────────
const notSelf = { $expr: { $ne: ["$account", "$toAccount"] } };
const bucketOf = (windowMs) => ({ $floor: { $divide: [{ $toLong: "$timestamp" }, windowMs] } });

// baseRate: US Dollars for one unit of the organization's base currency. The amount limits of STRUCTURING and
// PASS_THROUGH are written in the base currency and compared with each transfer's US Dollar value, so transfers in
// different currencies are measured on one scale (10,000 Yen is not 10,000 Dollars).
function rulePipelines(jobId, s, baseRate = 1) {
  const W = s.windowHours * 3600 * 1000;
  const r = s.rules;
  const p = {};
  if (r.FAN_OUT.enabled)
    p.FAN_OUT = [
      { $match: { jobId, ...notSelf } },
      { $group: { _id: { a: "$account", b: bucketOf(W) }, to: { $addToSet: "$toAccount" }, ids: { $push: "$_id" } } },
      { $match: { $expr: { $gte: [{ $size: "$to" }, r.FAN_OUT.minCounterparties] } } },
      { $project: { _id: 0, ids: { $slice: ["$ids", MAX_IDS_PER_GROUP] } } },
    ];
  if (r.FAN_IN.enabled)
    p.FAN_IN = [
      { $match: { jobId, ...notSelf } },
      { $group: { _id: { a: "$toAccount", b: bucketOf(W) }, from: { $addToSet: "$account" }, ids: { $push: "$_id" } } },
      { $match: { $expr: { $gte: [{ $size: "$from" }, r.FAN_IN.minCounterparties] } } },
      { $project: { _id: 0, ids: { $slice: ["$ids", MAX_IDS_PER_GROUP] } } },
    ];
  if (r.STRUCTURING.enabled) {
    const { band, minCount } = r.STRUCTURING;
    const limit = r.STRUCTURING.limit * baseRate; // in US Dollar
    p.STRUCTURING = [
      { $match: { jobId, amountPaidUsd: { $gte: limit * (1 - band), $lt: limit } } },
      { $group: { _id: { a: "$account", b: bucketOf(W) }, n: { $sum: 1 }, ids: { $push: "$_id" } } },
      { $match: { n: { $gte: minCount } } },
      { $project: { _id: 0, ids: { $slice: ["$ids", MAX_IDS_PER_GROUP] } } },
    ];
  }
  if (r.ROUND_TRIP.enabled)
    p.ROUND_TRIP = [
      { $match: { jobId, ...notSelf } },
      {
        $group: {
          _id: {
            x: { $cond: [{ $lt: ["$account", "$toAccount"] }, "$account", "$toAccount"] },
            y: { $cond: [{ $lt: ["$account", "$toAccount"] }, "$toAccount", "$account"] },
          },
          dirs: { $addToSet: { $lt: ["$account", "$toAccount"] } },
          ids: { $push: "$_id" },
        },
      },
      { $match: { "dirs.1": { $exists: true } } }, // both directions seen
      { $project: { _id: 0, ids: { $slice: ["$ids", MAX_IDS_PER_GROUP] } } },
    ];
  if (r.PASS_THROUGH.enabled) {
    const { tolerance } = r.PASS_THROUGH;
    const minAmount = r.PASS_THROUGH.minAmount * baseRate; // in US Dollar
    // $literal: a bare 0 in $project would mean "drop this field". Money in and out is compared in US Dollar, so
    // Euros coming in and Dollars going out count as passing through too.
    const side = (acct, amt, dir) => ({
      _id: dir === "out" ? "$_id" : { $literal: null },
      acct,
      b: bucketOf(W),
      out: dir === "out" ? { $ifNull: [amt, 0] } : { $literal: 0 },
      inn: dir === "in" ? { $ifNull: [amt, 0] } : { $literal: 0 },
    });
    p.PASS_THROUGH = [
      { $match: { jobId, ...notSelf } },
      { $project: side("$account", "$amountPaidUsd", "out") },
      {
        $unionWith: {
          coll: Transaction.collection.name,
          pipeline: [{ $match: { jobId, ...notSelf } }, { $project: side("$toAccount", "$amountReceivedUsd", "in") }],
        },
      },
      {
        $group: {
          _id: { a: "$acct", b: "$b" },
          out: { $sum: "$out" },
          inn: { $sum: "$inn" },
          ids: { $push: { $cond: [{ $gt: ["$out", 0] }, "$_id", "$$REMOVE"] } },
        },
      },
      {
        $match: {
          inn: { $gte: minAmount },
          $expr: {
            $and: [
              { $gte: ["$out", { $multiply: ["$inn", 1 - tolerance] }] },
              { $lte: ["$out", { $multiply: ["$inn", 1 + tolerance] }] },
            ],
          },
        },
      },
      { $project: { _id: 0, ids: { $slice: ["$ids", MAX_IDS_PER_GROUP] } } },
    ];
  }
  return p;
}

/** _ids of the transfers that are part of a circle of 3+ accounts. */
async function cycleIds(jobId, { windowHours, maxAccounts, tolerance }) {
  const edges = [];
  const cursor = Transaction.collection
    .find({ jobId }, { projection: { account: 1, toAccount: 1, timestamp: 1, amountPaid: 1, paymentCurrency: 1, amountPaidUsd: 1 } })
    .batchSize(10000);
  for await (const t of cursor)
    if (t.account && t.toAccount && t.account !== t.toAccount && t.timestamp)
      edges.push({ id: t._id, from: t.account, to: t.toAccount, t: t.timestamp.getTime(), usd: toUsd(t.amountPaid, t.paymentCurrency, t.amountPaidUsd) });
  const r = findCycles(edges, { windowMs: windowHours * 3600 * 1000, maxAccounts, tolerance });
  return { ids: r.hits.map((i) => edges[i].id), cycles: r.cycles };
}

async function markRule(code, ids) {
  for (let i = 0; i < ids.length; i += CHUNK)
    await Transaction.updateMany({ _id: { $in: ids.slice(i, i + CHUNK) } }, { $addToSet: { ruleHits: code } });
}

async function updateIds(ids, filter, update) {
  for (let i = 0; i < ids.length; i += CHUNK)
    await Transaction.updateMany({ _id: { $in: ids.slice(i, i + CHUNK) }, ...filter }, update);
}

/**
 * Run the AML rules and set priorities for one analysis. Safe to run again (it first clears its own fields).
 * Returns { ruleHits: {CODE: n}, p1, p2, p3, ruleAlerts, ms }.
 */
async function runTriage(jobId, settings, { fresh = false } = {}) {
  const t0 = Date.now();
  const orgId = (await Job.findOne({ jobId }, { orgId: 1 }).lean())?.orgId;
  const s = settings || (await getSettings(orgId));
  const cur = await require("./currency.service").getSettings(orgId);
  const baseRate = cur.rates[cur.base] || 1;

  if (!fresh) {
    // re-run: clear the earlier result and set the model priorities again (a fresh upload writes them on insert)
    await Transaction.updateMany(
      { jobId, $or: [{ ruleHits: { $exists: true } }, { ruleAlert: { $exists: true } }, { priority: { $exists: true } }] },
      { $unset: { ruleHits: 1, ruleAlert: 1, priority: 1 } },
    );
    await Transaction.updateMany({ jobId, isFraud: true }, { $set: { priority: PRIORITY.REVIEW } });
    await Transaction.updateMany({ jobId, isFraud: true, riskScore: { $gte: s.escalateScore } }, { $set: { priority: PRIORITY.ESCALATE } });
    await Transaction.updateMany({ jobId, isFraud: false, riskLevel: "Medium" }, { $set: { priority: PRIORITY.MONITOR } });
  }

  const hits = {};
  const timings = { clear: Date.now() - t0 };
  const ruleCount = new Map(); // transaction _id → number of rules it matched
  const alone = []; // matched by a rule that raises an alert whatever the model's score
  let cycles = 0;
  const pipelines = rulePipelines(jobId, s, baseRate);
  if (s.rules.CYCLE.enabled) pipelines.CYCLE = null;
  for (const [code, pipeline] of Object.entries(pipelines)) {
    const tr = Date.now();
    let ids = [];
    if (code === "CYCLE") ({ ids, cycles } = await cycleIds(jobId, s.rules.CYCLE));
    else {
    const cursor = Transaction.aggregate(pipeline).allowDiskUse(true).cursor({ batchSize: 500 });
    for await (const g of cursor) for (const id of g.ids) ids.push(id);
    }
    if (RULES[code].raisesAlone) alone.push(...ids);
    hits[code] = ids.length;
    for (const id of ids) ruleCount.set(String(id), (ruleCount.get(String(id)) || 0) + 1);
    if (ids.length) await markRule(code, ids);
    timings[code] = Date.now() - tr;
  }
  const tp = Date.now();

  // The model priorities are already on the rows (P1/P2 flagged, P3 Medium). The rules only refine them, so only
  // the matched rows are touched, by _id:
  const oid = (k) => new mongoose.Types.ObjectId(k);
  const anyRule = [...ruleCount.keys()].map(oid);
  const twoRules = [...ruleCount].filter(([, n]) => n >= 2).map(([k]) => oid(k));
  //   a model alert backed by two AML rules → P1
  await updateIds(twoRules, { isFraud: true }, { $set: { priority: PRIORITY.ESCALATE } });
  //   the model said Medium and an AML rule matched → a rule alert in the queue as P2
  await updateIds(anyRule, { isFraud: false, riskLevel: "Medium" }, { $set: { ruleAlert: true, priority: PRIORITY.REVIEW } });

  //   a rule that raises alone: an alert (P2) even when the model scored the transfer Low
  await updateIds(alone, { isFraud: false }, { $set: { ruleAlert: true, priority: PRIORITY.REVIEW } });

  timings.priorities = Date.now() - tp;
  const counts = await Transaction.aggregate([
    { $match: { jobId, priority: { $exists: true } } },
    { $group: { _id: "$priority", n: { $sum: 1 }, rule: { $sum: { $cond: ["$ruleAlert", 1, 0] } } } },
  ]);
  const by = Object.fromEntries(counts.map((c) => [c._id, c]));
  const result = {
    ruleHits: hits,
    cycles, // complete circles found
    p1: by[3]?.n || 0,
    p2: by[2]?.n || 0,
    p3: by[1]?.n || 0,
    ruleAlerts: by[2]?.rule || 0,
    escalateScore: s.escalateScore,
    ms: Date.now() - t0,
    timings,
    at: new Date(),
  };
  await Job.updateOne({ jobId }, { $set: { triage: result } });
  return result;
}

/** Alerts that existed before triage: give them a priority from the score, once (idempotent). */
async function backfillPriorities() {
  const [a, b] = [
    await Transaction.updateMany(
      { isFraud: true, priority: { $exists: false }, riskScore: { $gte: DEFAULTS.escalateScore } },
      { $set: { priority: PRIORITY.ESCALATE } },
    ),
    await Transaction.updateMany({ isFraud: true, priority: { $exists: false } }, { $set: { priority: PRIORITY.REVIEW } }),
  ];
  const n = (a.modifiedCount || 0) + (b.modifiedCount || 0);
  if (n) console.log(`🧭 Gave ${n} earlier alert(s) a triage priority (P1/P2)`);
  return n;
}

// re-run triage over all of an organization's analyses (after its settings changed); one run per organization at a time
const reapplying = new Map(); // orgId -> { done, total, startedAt, error }
function reapplyStatus(orgId) {
  return reapplying.get(orgId) || null;
}
async function reapply(orgId) {
  const cur = reapplying.get(orgId);
  if (cur && !cur.finishedAt) return cur;
  const jobs = await Job.find({ orgId, status: "completed" }, { jobId: 1 }).sort({ createdAt: -1 }).lean();
  const state = { done: 0, total: jobs.length, startedAt: new Date(), finishedAt: null, error: null };
  reapplying.set(orgId, state);
  (async () => {
    const s = await getSettings(orgId);
    for (const j of jobs) {
      try {
        await runTriage(j.jobId, s);
      } catch (e) {
        state.error = e.message;
      }
      state.done += 1;
    }
    state.finishedAt = new Date();
  })();
  return state;
}

// ── suppressions ─────────────────────────────────────────────────────────────
async function activeSuppressions(orgId) {
  if (!orgId) return [];
  return Suppression.find({ orgId, expiresAt: { $gt: new Date() } }, { account: 1, toAccount: 1 }).lean();
}

/** Mongo filter that hides suppressed alerts (never P1). null when nothing is suppressed. */
function suppressionFilter(list) {
  if (!list.length) return null;
  const accounts = list.filter((x) => !x.toAccount).map((x) => x.account);
  const pairs = list.filter((x) => x.toAccount).map((x) => ({ account: x.account, toAccount: x.toAccount }));
  const or = [];
  if (accounts.length) or.push({ account: { $in: accounts } });
  for (const p of pairs) or.push(p);
  return { $nor: [{ priority: { $ne: PRIORITY.ESCALATE }, $or: or }] };
}

// ── the queue ────────────────────────────────────────────────────────────────
// An alert = the model flagged it, or a rule raised it. Untriaged = nobody has opened a case on it yet.
// An alert is anything with priority P2 or P1: every model alert (isFraud) gets one when it is saved, and a rule alert
// is P2. Filtering on priority (not on isFraud OR ruleAlert) lets the queue use one partial index ("triage_queue").
const ALERT = { priority: { $gte: PRIORITY.REVIEW } };

/** Filter for untriaged alerts in scope (jobScope already applied by the caller), minus suppressions. */
async function untriagedFilter(orgId, scope, extra = {}) {
  const supp = suppressionFilter(await activeSuppressions(orgId));
  const and = [ALERT, { reviewStatus: null, ...scope, ...extra }];
  if (supp) and.push(supp);
  return { $and: and };
}

const ROW = {
  jobId: 1, transactionId: 1, account: 1, toAccount: 1, amountPaid: 1, paymentCurrency: 1, amountPaidUsd: 1, paymentFormat: 1,
  timestamp: 1, riskScore: 1, riskLevel: 1, fraudCategory: 1, priority: 1, ruleHits: 1, ruleAlert: 1,
};

/** Alerts with the largest expected loss (amount in USD × risk score) first; unknown currencies come last. */
const findByLoss = (query, skip, limit) =>
  Transaction.aggregate([
    { $match: query },
    { $project: { ...ROW, loss: expectedLossExpr("amountPaid", "paymentCurrency") } },
    { $sort: { loss: -1, riskScore: -1, _id: 1 } },
    { $skip: skip },
    { $limit: limit },
  ]).allowDiskUse(true);

/**
 * Today's worklist: every P1 + the highest P2 alerts until the daily capacity is used.
 * byLoss: the largest expected loss first instead of the highest score (every P1 is still included).
 * "Reviewed today" counts cases closed since 00:00 UTC; as alerts are worked on they leave the list and the next come in.
 */
async function worklist(orgId, scope, caseScope, { byLoss = false } = {}) {
  const s = await getSettings(orgId);
  const base = await untriagedFilter(orgId, scope);
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const [p1Total, total, reviewedToday, suppressed] = await Promise.all([
    Transaction.countDocuments({ $and: [base, { priority: PRIORITY.ESCALATE }] }),
    Transaction.countDocuments(base),
    Case.countDocuments({ ...caseScope, closedAt: { $gte: startOfDay } }),
    (async () => {
      const list = await activeSuppressions(orgId);
      if (!list.length) return 0;
      const all = await Transaction.countDocuments({ ...ALERT, reviewStatus: null, ...scope });
      return all - total;
    })(),
  ]);
  const room = Math.max(s.dailyCapacity - reviewedToday, 0);
  const p1 = byLoss
    ? await findByLoss({ $and: [base, { priority: PRIORITY.ESCALATE }] }, 0, 500)
    : await Transaction.find({ $and: [base, { priority: PRIORITY.ESCALATE }] }, ROW).sort({ riskScore: -1 }).limit(500).lean();
  const p2Slots = Math.max(room - p1.length, 0);
  const p2 = !p2Slots
    ? []
    : byLoss
    ? await findByLoss({ $and: [base, { priority: { $ne: PRIORITY.ESCALATE } }] }, 0, Math.min(p2Slots, 500))
    : await Transaction.find({ $and: [base, { priority: { $ne: PRIORITY.ESCALATE } }] }, ROW)
        .sort({ priority: -1, riskScore: -1 })
        .limit(Math.min(p2Slots, 500))
        .lean();
  const items = [...p1, ...p2];
  return {
    capacity: s.dailyCapacity,
    reviewedToday,
    remainingToday: room,
    p1Total,
    total,
    shown: items.length,
    backlog: Math.max(total - items.length, 0),
    suppressed,
    // the lowest score that still made it onto today's list (the "threshold" the capacity sets today)
    cutoffScore: p2.length && !byLoss ? p2[p2.length - 1].riskScore : null,
    escalateScore: s.escalateScore,
    items,
  };
}

/** Alerts grouped per sender account: one investigation instead of many single alerts. */
async function byAccount(orgId, scope, { page = 1, limit = 25, q } = {}) {
  const supp = suppressionFilter(await activeSuppressions(orgId));
  const match = { $and: [ALERT, { reviewStatus: { $ne: "closed" }, ...scope }] };
  if (supp) match.$and.push(supp);
  if (q) match.$and.push({ account: { $regex: q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), $options: "i" } });
  const [rows, totalRows] = await Promise.all([
    Transaction.aggregate([
      { $match: match },
      {
        $group: {
          _id: "$account",
          alerts: { $sum: 1 },
          untriaged: { $sum: { $cond: [{ $eq: [{ $ifNull: ["$reviewStatus", null] }, null] }, 1, 0] } },
          maxScore: { $max: "$riskScore" },
          maxPriority: { $max: { $ifNull: ["$priority", PRIORITY.REVIEW] } },
          amount: { $sum: "$amountPaid" },
          currencies: { $addToSet: "$paymentCurrency" },
          receivers: { $addToSet: "$toAccount" },
          rules: { $push: { $ifNull: ["$ruleHits", []] } },
          categories: { $addToSet: "$fraudCategory" },
          jobs: { $addToSet: "$jobId" },
          first: { $min: "$timestamp" },
          last: { $max: "$timestamp" },
        },
      },
      { $sort: { maxPriority: -1, maxScore: -1, alerts: -1 } },
      { $skip: (page - 1) * limit },
      { $limit: limit },
      {
        $project: {
          _id: 0, account: "$_id", alerts: 1, untriaged: 1, maxScore: 1, maxPriority: 1, amount: 1, currencies: 1,
          receivers: { $size: "$receivers" }, categories: 1, jobs: 1, first: 1, last: 1,
          rules: { $reduce: { input: "$rules", initialValue: [], in: { $setUnion: ["$$value", "$$this"] } } },
        },
      },
    ]).allowDiskUse(true),
    Transaction.aggregate([{ $match: match }, { $group: { _id: "$account" } }, { $count: "n" }]),
  ]);
  return { items: rows, total: totalRows[0]?.n || 0, page, limit };
}

module.exports = {
  RULES,
  RULE_CODES,
  ALERT,
  getSettings,
  saveSettings,
  runTriage,
  backfillPriorities,
  reapply,
  reapplyStatus,
  activeSuppressions,
  suppressionFilter,
  untriagedFilter,
  findByLoss,
  worklist,
  byAccount,
};
