/**
 * Counts a transfer once, even when the same data was uploaded more than once.
 *
 * Two rows are the same transfer when date, both banks and accounts, both amounts and currencies, payment method and
 * transaction ID are all equal AND they come from different uploads. Equal rows inside ONE file are all kept: they can
 * be real, separate payments. So a transfer counts as often as the file that holds it most often.
 *
 * IDs like "TX-15" are only row numbers, given when a file has no ID column (upload.controller.js). They change when a
 * row is added to the file, so they are not compared.
 */
const FIELDS = ["timestamp", "fromBank", "account", "toBank", "toAccount", "amountPaid", "paymentCurrency", "amountReceived", "receivingCurrency", "paymentFormat"];
const ROW_NUMBER = /^TX-\d+$/;
// US Dollar values come along but are not part of the key: two uploads of one transfer may have used other rates
const USD = ["amountPaidUsd", "amountReceivedUsd"];

const oneAnalysis = (scope) => typeof scope.jobId === "string" || scope.jobId?.$in?.length === 1;

/**
 * Aggregation stages that turn transactions into one document per transfer: FIELDS plus
 *   n        how many times it counts          flagged  how many of those were flagged
 *   maxRisk  its highest risk score            avgRisk  its average risk score
 *   rows     stored rows it stands for (more than n when it was uploaded again)
 * When uploads disagree (scored with other settings), the riskier result counts, so an alert never disappears.
 */
function distinctTransfers(scope) {
  if (oneAnalysis(scope))
    return [
      {
        $project: {
          ...Object.fromEntries(FIELDS.map((f) => [f, 1])),
          ...Object.fromEntries(USD.map((f) => [f, 1])),
          n: { $literal: 1 },
          rows: { $literal: 1 },
          flagged: { $cond: ["$isFraud", 1, 0] },
          maxRisk: "$riskScore",
          avgRisk: "$riskScore",
        },
      },
    ];
  const key = Object.fromEntries(FIELDS.map((f) => [f, `$${f}`]));
  const id = { $cond: [{ $regexMatch: { input: "$transactionId", regex: ROW_NUMBER } }, null, "$transactionId"] };
  return [
    {
      $group: {
        _id: { ...key, id, jobId: "$jobId" },
        ...Object.fromEntries(USD.map((f) => [f, { $max: `$${f}` }])),
        n: { $sum: 1 },
        flagged: { $sum: { $cond: ["$isFraud", 1, 0] } },
        maxRisk: { $max: "$riskScore" },
        avgRisk: { $avg: "$riskScore" },
      },
    },
    {
      $group: {
        _id: { ...Object.fromEntries(FIELDS.map((f) => [f, `$_id.${f}`])), id: "$_id.id" },
        ...Object.fromEntries(USD.map((f) => [f, { $max: `$${f}` }])),
        n: { $max: "$n" },
        rows: { $sum: "$n" },
        flagged: { $max: "$flagged" },
        maxRisk: { $max: "$maxRisk" },
        avgRisk: { $avg: "$avgRisk" },
      },
    },
    {
      $replaceRoot: {
        newRoot: {
          $mergeObjects: [
            "$_id",
            { n: "$n", rows: "$rows", flagged: "$flagged", maxRisk: "$maxRisk", avgRisk: "$avgRisk" },
            Object.fromEntries(USD.map((f) => [f, `$${f}`])),
          ],
        },
      },
    },
  ];
}

/** The same for rows already loaded: keeps one upload's copy of each transfer, a reviewed copy first. Riskiest first. */
function keepDistinct(rows) {
  const transfers = new Map(); // transfer → jobId → its rows
  for (const t of rows) {
    const key = JSON.stringify([...FIELDS.map((f) => t[f] ?? null), ROW_NUMBER.test(t.transactionId) ? null : t.transactionId]);
    if (!transfers.has(key)) transfers.set(key, new Map());
    const jobs = transfers.get(key);
    if (!jobs.has(t.jobId)) jobs.set(t.jobId, []);
    jobs.get(t.jobId).push(t);
  }
  const reviewed = (list) => list.filter((t) => t.reviewStatus).length;
  const risk = (list) => Math.max(...list.map((t) => t.riskScore || 0));
  return [...transfers.values()]
    .flatMap((jobs) => [...jobs.values()].sort((a, b) => b.length - a.length || reviewed(b) - reviewed(a) || risk(b) - risk(a))[0])
    .sort((a, b) => (b.riskScore || 0) - (a.riskScore || 0));
}

module.exports = { distinctTransfers, keepDistinct };
