/**
 * Per-job summaries — what makes the Dashboard instant.
 *
 * PROBLEM: the dashboard needs "how many Critical/High/Medium/Low", "which typologies", "score histogram" and "top
 * alerts" across ALL analyses. Computing that from the Transaction collection means scanning every transaction ever
 * saved (hundreds of thousands of fat documents) on each load — 5-7 s, and it grows with every file.
 *
 * FIX: the numbers are tiny, and the upload pipeline already looks at every result while it runs. So it adds them up
 * as it goes (addResults) and stores ONE small summary on the Job. The dashboard then merges a few hundred bytes per
 * job (mergeSummaries) instead of scanning transactions. Jobs analysed before this change get their summary computed
 * once, in the background (backfillMissingSummaries), then are instant too.
 */
const Job = require('../models/Job.model');
const Transaction = require('../models/Transaction.model');
const overviewCache = require('./overviewCache');
const { usdExpr } = require('./money');

const LEVELS = ['Critical', 'High', 'Medium', 'Low'];
const TOP_ALERTS = 10;
const BUCKETS = 10; // risk-score deciles: 0-10 … 90-100

const TOP_ACCOUNTS = 8;
// Stored timestamps are the file's wall-clock times parsed in the server's time zone, so hours are read back in that zone.
const SERVER_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
const MAX_TRACKED_ACCOUNTS = 20000; // flagged rows are rare; this only bounds memory on a pathological file

function createAccumulator() {
  return {
    risk: { Critical: 0, High: 0, Medium: 0, Low: 0 }, categories: {}, scores: new Array(BUCKETS).fill(0), topAlerts: [],
    // v2 — "where / when / who" insights for the dashboard
    formats: {},                                   // payment format -> { total, flagged }
    hours: Array.from({ length: 24 }, () => ({ total: 0, flagged: 0 })),
    accounts: new Map(),                           // sender account -> { flagged, amount, maxScore }
    flaggedAmount: 0,
  };
}

function hourOf(ts) {
  if (!ts) return -1;
  const m = /[ T](\d{1,2}):\d{2}/.exec(String(ts));
  if (m) return Math.min(23, parseInt(m[1], 10));
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? -1 : d.getHours();
}

/**
 * Add one batch of engine results (snake_case fields as returned by the AI engine).
 * `batch` (optional) holds the matching input transactions, same order — used for the payment-method / hour / account views.
 */
function addResults(acc, results, jobId, batch) {
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const tx = batch ? batch[i] : null;
    if (tx) {
      const fmt = tx.payment_format || 'Unknown';
      const f = acc.formats[fmt] || (acc.formats[fmt] = { total: 0, flagged: 0 });
      f.total++;
      const h = hourOf(tx.timestamp);
      if (h >= 0) acc.hours[h].total++;
      if (r.is_fraud) {
        f.flagged++;
        if (h >= 0) acc.hours[h].flagged++;
        // US Dollar value, so amounts in different currencies add up (a currency with no rate counts 0)
        const amt = Number(tx.amount_paid_usd ?? (tx.amount_paid_usd === undefined ? tx.amount_paid : 0)) || 0;
        acc.flaggedAmount += amt;
        if (tx.account && (acc.accounts.has(tx.account) || acc.accounts.size < MAX_TRACKED_ACCOUNTS)) {
          const a = acc.accounts.get(tx.account) || { flagged: 0, amount: 0, maxScore: 0 };
          a.flagged++; a.amount += amt; a.maxScore = Math.max(a.maxScore, Number(r.risk_score) || 0);
          acc.accounts.set(tx.account, a);
        }
      }
    }
    if (acc.risk[r.risk_level] !== undefined) acc.risk[r.risk_level]++;
    const score = Number(r.risk_score) || 0;
    acc.scores[Math.max(0, Math.min(BUCKETS - 1, Math.floor(score / 10)))]++;
    if (r.is_fraud) {
      const cat = r.fraud_category || 'Unknown';
      acc.categories[cat] = (acc.categories[cat] || 0) + 1;
      const top = acc.topAlerts;
      if (top.length < TOP_ALERTS || score > top[top.length - 1].riskScore) {
        top.push({ jobId, transactionId: r.transaction_id, riskScore: score, riskLevel: r.risk_level, fraudCategory: r.fraud_category, isFraud: true,
          account: tx?.account, toAccount: tx?.to_account, amount: tx ? Number(tx.amount_paid) || 0 : undefined, paymentFormat: tx?.payment_format });
        top.sort((a, b) => b.riskScore - a.riskScore);
        if (top.length > TOP_ALERTS) top.length = TOP_ALERTS;
      }
    }
  }
}

function topAccounts(map, jobId) {
  return [...map.entries()]
    .sort((a, b) => b[1].flagged - a[1].flagged || b[1].amount - a[1].amount)
    .slice(0, TOP_ACCOUNTS)
    .map(([account, v]) => ({ account, flagged: v.flagged, amount: Math.round(v.amount * 100) / 100, maxScore: v.maxScore, jobId }));
}

const finalize = (acc, jobId) => ({
  v: 2, risk: acc.risk, categories: acc.categories, scores: acc.scores, topAlerts: acc.topAlerts,
  formats: acc.formats, hours: acc.hours, flaggedAmount: Math.round(acc.flaggedAmount * 100) / 100,
  topAccounts: topAccounts(acc.accounts, jobId ?? acc.topAlerts[0]?.jobId),
});

/** Merge the stored summaries of many jobs into the shapes the dashboard UI already consumes. */
function mergeSummaries(jobs) {
  const risk = { Critical: 0, High: 0, Medium: 0, Low: 0 };
  const cats = {};
  const scores = new Array(BUCKETS).fill(0);
  let alerts = [];
  let withSummary = 0, withInsights = 0, flaggedAmount = 0;
  const formats = {};
  const hours = Array.from({ length: 24 }, () => ({ total: 0, flagged: 0 }));
  const accounts = new Map();
  for (const j of jobs) {
    const s = j.summary;
    if (!s) continue;
    withSummary++;
    for (const l of LEVELS) risk[l] += (s.risk && s.risk[l]) || 0;
    for (const [k, v] of Object.entries(s.categories || {})) cats[k] = (cats[k] || 0) + v;
    (s.scores || []).forEach((c, i) => { if (i < BUCKETS) scores[i] += c || 0; });
    alerts = alerts.concat(s.topAlerts || []);
    if (s.v >= 2) {
      withInsights++;
      flaggedAmount += s.flaggedAmount || 0;
      for (const [k, v] of Object.entries(s.formats || {})) {
        const f = formats[k] || (formats[k] = { total: 0, flagged: 0 });
        f.total += v.total || 0; f.flagged += v.flagged || 0;
      }
      (s.hours || []).forEach((h, i) => { if (i < 24) { hours[i].total += h.total || 0; hours[i].flagged += h.flagged || 0; } });
      for (const a of s.topAccounts || []) {
        const cur = accounts.get(a.account);
        if (cur) { cur.flagged += a.flagged; cur.amount += a.amount; cur.maxScore = Math.max(cur.maxScore, a.maxScore); }
        else accounts.set(a.account, { ...a });
      }
    }
  }
  alerts.sort((a, b) => b.riskScore - a.riskScore);
  return {
    withSummary,
    riskBreakdown: LEVELS.map((l) => ({ _id: l, count: risk[l] })).filter((r) => r.count > 0),
    categoryBreakdown: Object.entries(cats).map(([_id, count]) => ({ _id, count })).sort((a, b) => b.count - a.count).slice(0, 8),
    scoreDistribution: scores.map((count, i) => ({ _id: i * 10, count })),
    recentAlerts: alerts.slice(0, TOP_ALERTS),
    insights: withInsights ? {
      jobs: withInsights,
      flaggedAmount: Math.round(flaggedAmount * 100) / 100,
      byFormat: Object.entries(formats).map(([format, v]) => ({ format, ...v, rate: v.total ? v.flagged / v.total : 0 }))
        .sort((a, b) => b.flagged - a.flagged || b.total - a.total),
      byHour: hours.map((h, hour) => ({ hour, ...h })),
      topAccounts: [...accounts.values()].sort((a, b) => b.flagged - a.flagged || b.amount - a.amount).slice(0, TOP_ACCOUNTS),
    } : null,
  };
}

/** One-off computation from the database for a job that has no stored summary (older jobs). Uses the jobId indexes. */
async function computeSummaryFromDb(jobId) {
  const [facet, top] = await Promise.all([
    Transaction.aggregate([
      { $match: { jobId } },
      { $facet: {
        risk: [{ $group: { _id: '$riskLevel', count: { $sum: 1 } } }],
        categories: [{ $match: { isFraud: true } }, { $group: { _id: '$fraudCategory', count: { $sum: 1 } } }],
        scores: [{ $bucket: { groupBy: '$riskScore', boundaries: [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 101], default: 'other', output: { count: { $sum: 1 } } } }],
        formats: [{ $group: { _id: '$paymentFormat', total: { $sum: 1 }, flagged: { $sum: { $cond: ['$isFraud', 1, 0] } } } }],
        hours: [{ $match: { timestamp: { $type: 'date' } } },
          { $group: { _id: { $hour: { date: '$timestamp', timezone: SERVER_TZ } }, total: { $sum: 1 }, flagged: { $sum: { $cond: ['$isFraud', 1, 0] } } } }],
        accounts: [{ $match: { isFraud: true } },
          { $group: { _id: '$account', flagged: { $sum: 1 }, amount: { $sum: { $ifNull: [usdExpr('amountPaid', 'paymentCurrency'), 0] } }, maxScore: { $max: '$riskScore' } } },
          { $sort: { flagged: -1, amount: -1 } }, { $limit: TOP_ACCOUNTS }],
        flaggedAmount: [{ $match: { isFraud: true } }, { $group: { _id: null, sum: { $sum: { $ifNull: [usdExpr('amountPaid', 'paymentCurrency'), 0] } } } }],
      } },
    ]).allowDiskUse(true),
    Transaction.find({ jobId, isFraud: true }).sort({ riskScore: -1 }).limit(TOP_ALERTS)
      .select('transactionId riskScore riskLevel fraudCategory account toAccount amountPaid paymentFormat').lean(),
  ]);
  const f = (facet && facet[0]) || { risk: [], categories: [], scores: [] };
  const acc = createAccumulator();
  for (const r of f.risk) if (acc.risk[r._id] !== undefined) acc.risk[r._id] = r.count;
  for (const c of f.categories) acc.categories[c._id || 'Unknown'] = c.count;
  for (const b of f.scores) {
    if (b._id === 'other') continue;
    const i = Math.min(BUCKETS - 1, Math.floor(b._id / 10));
    acc.scores[i] += b.count; // the 100-101 bucket folds into 90-100
  }
  acc.topAlerts = top.map((t) => ({ jobId, transactionId: t.transactionId, riskScore: t.riskScore, riskLevel: t.riskLevel, fraudCategory: t.fraudCategory, isFraud: true,
    account: t.account, toAccount: t.toAccount, amount: t.amountPaid, paymentFormat: t.paymentFormat }));
  for (const fm of f.formats || []) acc.formats[fm._id || 'Unknown'] = { total: fm.total, flagged: fm.flagged };
  for (const h of f.hours || []) if (h._id >= 0 && h._id < 24) acc.hours[h._id] = { total: h.total, flagged: h.flagged };
  for (const a of f.accounts || []) if (a._id) acc.accounts.set(a._id, { flagged: a.flagged, amount: a.amount || 0, maxScore: a.maxScore || 0 });
  acc.flaggedAmount = f.flaggedAmount?.[0]?.sum || 0;
  return finalize(acc, jobId);
}

let backfillRunning = false;
// jobs with no summary, or a v1 summary (no where/when/who insights yet), are (re)built once in the background
const pendingFilter = { status: 'completed', $or: [{ summary: { $exists: false } }, { 'summary.v': { $lt: 2 } }] };
const countPending = () => Job.countDocuments(pendingFilter);

/** Compute missing summaries one job at a time (single-flight). Safe to call often; returns how many were built. */
async function backfillMissingSummaries({ limit = 25 } = {}) {
  if (backfillRunning) return 0;
  backfillRunning = true;
  let built = 0;
  try {
    const jobs = await Job.find(pendingFilter).select('jobId').limit(limit).lean();
    for (const j of jobs) {
      try {
        const summary = await computeSummaryFromDb(j.jobId);
        await Job.updateOne({ jobId: j.jobId }, { $set: { summary } });
        built++;
        overviewCache.clear();
      } catch (err) {
        console.warn(`⚠️  summary backfill failed for job ${j.jobId}: ${err.message}`);
      }
    }
    if (built) console.log(`📊 Built dashboard summaries for ${built} earlier job(s)`);
  } finally {
    backfillRunning = false;
  }
  return built;
}

module.exports = { createAccumulator, addResults, finalize, mergeSummaries, computeSummaryFromDb, backfillMissingSummaries, countPending };
