/**
 * Risk score of a whole account (0–100), and the list of the riskiest accounts.
 *
 * The model scores single transfers. An account's score is built from its transfers, in a way an investigator can check:
 *   70%  its riskiest transfer
 *   20%  the share of its transfers that were flagged
 *   +5   more than one flagged transfer
 *   +10  an investigator already confirmed fraud on it
 * A transfer that was uploaded more than once counts once (distinctTransfers.js).
 * The account profile and the list use the same function, so they always show the same number.
 */
const Transaction = require("../models/Transaction.model");
const Case = require("../models/Case.model");
const { usdExpr } = require("./money");
const { distinctTransfers } = require("./distinctTransfers");

const LEVELS = ["Critical", "High", "Medium", "Low"];
const MAX_ACCOUNTS = 5000; // accounts scored for one list: the ones with the riskiest alerts

function rateAccount({ maxRisk, flagged, total, confirmed }) {
  const flaggedShare = flagged / Math.max(total, 1);
  const score = Math.min(100, Math.round((maxRisk || 0) * 0.7 + Math.min(flaggedShare * 100, 100) * 0.2 + (confirmed ? 10 : 0) + (flagged > 1 ? 5 : 0)));
  const level = score >= 80 ? "Critical" : score >= 60 ? "High" : score >= 35 ? "Medium" : "Low";
  return { score, level, flaggedShare };
}

/** Every account that sent or received an alert, riskiest first. scope: { jobId: { $in: [...] } } from jobScope. */
async function riskyAccounts(scope, { page = 1, limit = 25, level, q } = {}) {
  // 1. accounts on either side of an alert. Naming every review status lets MongoDB use the small triage_queue index.
  const alerts = { ...scope, priority: { $gte: 2 }, reviewStatus: { $in: [null, ...Case.STATUSES] } };
  const sides = await Promise.all(
    ["account", "toAccount"].map((side) =>
      Transaction.aggregate([
        { $match: alerts },
        { $group: { _id: `$${side}`, maxRisk: { $max: "$riskScore" }, alerts: { $sum: 1 }, rules: { $push: { $ifNull: ["$ruleHits", []] } } } },
        { $project: { maxRisk: 1, alerts: 1, rules: { $reduce: { input: "$rules", initialValue: [], in: { $setUnion: ["$$value", "$$this"] } } } } },
      ]).allowDiskUse(true),
    ),
  );
  const found = new Map();
  for (const rows of sides)
    for (const r of rows) {
      if (!r._id) continue;
      const a = found.get(r._id) || { account: r._id, maxAlert: 0, rules: new Set() };
      a.maxAlert = Math.max(a.maxAlert, r.maxRisk || 0);
      r.rules.forEach((x) => a.rules.add(x));
      found.set(r._id, a);
    }
  const picked = [...found.values()].sort((a, b) => b.maxAlert - a.maxAlert).slice(0, MAX_ACCOUNTS);
  const ids = picked.map((a) => a.account);
  if (!ids.length) return { items: [], total: 0, page, limit, levels: {}, capped: false };

  // 2. all transfers of those accounts, both directions, and confirmed cases
  const stats = (side, amount, currency) =>
    Transaction.aggregate([
      { $match: { ...scope, [side]: { $in: ids } } },
      ...distinctTransfers(scope),
      {
        $group: {
          _id: `$${side}`,
          n: { $sum: "$n" },
          flagged: { $sum: "$flagged" },
          flaggedUsd: { $sum: { $multiply: [usdExpr(amount, currency), "$flagged"] } },
          maxRisk: { $max: "$maxRisk" },
          last: { $max: "$timestamp" },
        },
      },
    ]).allowDiskUse(true);
  const confirmedOn = (side) =>
    Case.aggregate([{ $match: { ...scope, verdict: "confirmed_fraud", [side]: { $in: ids } } }, { $group: { _id: `$${side}`, n: { $sum: 1 } } }]);
  const [sent, received, c1, c2] = await Promise.all([
    stats("account", "amountPaid", "paymentCurrency"),
    stats("toAccount", "amountReceived", "receivingCurrency"),
    confirmedOn("account"),
    confirmedOn("toAccount"),
  ]);
  const byId = (rows) => new Map(rows.map((r) => [r._id, r]));
  const [S, R, C1, C2] = [byId(sent), byId(received), byId(c1), byId(c2)];
  const none = { n: 0, flagged: 0, flaggedUsd: 0, maxRisk: 0, last: null };
  const rows = picked.map(({ account, rules }) => {
    const s = S.get(account) || none;
    const r = R.get(account) || none;
    const total = s.n + r.n;
    const flagged = s.flagged + r.flagged;
    const maxRisk = Math.max(s.maxRisk || 0, r.maxRisk || 0);
    const confirmed = (C1.get(account)?.n || 0) + (C2.get(account)?.n || 0);
    return {
      account,
      ...rateAccount({ maxRisk, flagged, total, confirmed }),
      maxRisk: Math.round(maxRisk * 10) / 10,
      flagged,
      total,
      sent: s.n,
      received: r.n,
      flaggedUsd: Math.round(s.flaggedUsd + r.flaggedUsd),
      confirmedCases: confirmed,
      rules: [...rules],
      last: s.last > r.last ? s.last : r.last || s.last,
    };
  });
  rows.sort((a, b) => b.score - a.score || b.flagged - a.flagged || b.flaggedUsd - a.flaggedUsd || (a.account < b.account ? -1 : 1));
  rows.forEach((r, i) => (r.rank = i + 1));
  const levels = Object.fromEntries(LEVELS.map((l) => [l, rows.filter((r) => r.level === l).length]));
  const needle = (q || "").toLowerCase();
  const shown = rows.filter((r) => (!level || r.level === level) && (!needle || r.account.toLowerCase().includes(needle)));
  return { items: shown.slice((page - 1) * limit, page * limit), total: shown.length, page, limit, levels, capped: found.size > picked.length };
}

module.exports = { rateAccount, riskyAccounts, LEVELS };
