const mongoose = require("mongoose");

const TransactionSchema = new mongoose.Schema(
  {
    // No standalone index on jobId: it is the prefix of the three compound indexes below, so a separate one only
    // slowed every insert (each index costs one B-tree write per document).
    jobId: { type: String, required: true },
    transactionId: { type: String, required: true, index: true },

    // IBM AML fields
    timestamp: { type: Date, default: Date.now },
    fromBank: { type: String }, // never used as a filter, so no index
    account: { type: String }, // sender account — indexed through the compound { account, toAccount } below
    toBank: { type: String },
    toAccount: { type: String, index: true }, // receiver account (for graphLookup)
    amountPaid: { type: Number, default: 0 },
    paymentCurrency: { type: String, default: "USD" },
    amountReceived: { type: Number, default: 0 },
    receivingCurrency: { type: String, default: "USD" },
    // US Dollar values at the organization's rate when the file was analysed (null: no rate for the currency)
    amountPaidUsd: { type: Number, default: null },
    amountReceivedUsd: { type: Number, default: null },
    paymentFormat: { type: String, default: "Wire" },
    isLaundering: { type: Number, default: 0 }, // original label (if available)

    // AI Results
    riskScore: { type: Number, default: 0 }, // 0-100
    riskLevel: {
      type: String,
      enum: ["Low", "Medium", "High", "Critical"],
      default: "Low",
    },
    isFraud: { type: Boolean, default: false },
    isolationForestScore: { type: Number, default: 0 },
    autoencoderScore: { type: Number, default: 0 },
    gnnScore: { type: Number, default: null }, // 0-100, only when the job was run with the GNN option
    fraudCategory: { type: String, default: "Clean" },
    shapValues: { type: mongoose.Schema.Types.Mixed, default: {} }, // unsigned share of influence (sums to 1) — kept for older UI/exports
    shapSigned: { type: mongoose.Schema.Types.Mixed, default: {} }, // signed TreeSHAP (log-odds): + pushed risk UP, − pulled it DOWN

    // Investigation status mirrored from the Case collection (absent = nobody has looked at this alert yet).
    // Kept here so the alert queue can list "untriaged" alerts with one indexed query.
    reviewStatus: { type: String },
    reviewVerdict: { type: String },

    // Alert triage (services/triage.service.js), written after the model has scored the whole analysis.
    // ruleHits: AML scenario rules this transfer matched (FAN_OUT, FAN_IN, STRUCTURING, ROUND_TRIP, CYCLE, PASS_THROUGH).
    //   default undefined (not []) so the millions of rows that match nothing store no extra field.
    ruleHits: { type: [String], default: undefined },
    // ruleAlert: the model alone did not flag it (Medium score), but AML rules did → it goes to the alert queue too
    ruleAlert: { type: Boolean },
    // priority: 3 = P1 escalate now, 2 = P2 review, 1 = P3 monitor (not queued); absent = not an alert
    priority: { type: Number },

    // Graph metadata
    graphLinks: [{ type: String }], // list of connected account IDs

    createdAt: { type: Date, default: Date.now },
  },
  // minimize: false keeps empty objects such as shapSigned: {} (rows scored without SHAP), so a backup restore
  // writes back exactly what was stored
  { timestamps: false, minimize: false },
);

// Compound index for graph traversal
TransactionSchema.index({ account: 1, toAccount: 1 });
TransactionSchema.index({ jobId: 1, riskScore: -1 });
TransactionSchema.index({ jobId: 1, isFraud: 1 });
// Alert queue across ALL analyses ("not reviewed yet", highest risk first). PARTIAL: only flagged rows (~0.1%) are
// in it, so it costs almost nothing on insert, yet the queue and its count are an index walk, not a collection scan.
TransactionSchema.index(
  { reviewStatus: 1, riskScore: -1 },
  { name: "alert_queue", partialFilterExpression: { isFraud: true } },
);
// The alert queue (P1/P2 = model alerts + rule alerts) is a small share of all rows: a partial index holds only them,
// in queue order, so the worklist, counts and per-account views never scan the whole collection.
TransactionSchema.index(
  { reviewStatus: 1, priority: -1, riskScore: -1, jobId: 1 },
  { name: "triage_queue", partialFilterExpression: { priority: { $gte: 2 } } },
);
// Uniqueness is scoped to (jobId, transactionId) rather than transactionId
// alone — transactionId is often an auto-generated "TX-1, TX-2, ..." sequence
// (see upload.controller.js's parseIBMAMLRow) when the source file has no
// real ID column, which is true of the real IBM-AML dataset. A global unique
// constraint on transactionId meant the SECOND job ever uploaded without a
// real ID column would collide with the first and silently fail to insert
// ANY transactions (masked further by upload.controller.js's old
// `.catch(() => {})`). Scoping to the pair fixes this while still preventing
// true duplicate rows within the same job.
TransactionSchema.index({ jobId: 1, transactionId: 1 }, { unique: true });

module.exports = mongoose.model("Transaction", TransactionSchema);
