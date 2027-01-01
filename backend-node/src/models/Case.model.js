const mongoose = require("mongoose");

/**
 * Investigation case for one flagged transaction (case management + investigator feedback).
 *
 * A case is created the first time someone acts on an alert (takes it, writes a note, changes its status or closes it).
 * Alerts nobody has touched yet are "untriaged" — they live only in the Transaction collection.
 *
 *   status:  open → in_review → escalated → closed      (any step can be reopened)
 *   verdict: set when a case is closed — confirmed_fraud | false_positive
 *
 * The verdicts are the feedback loop: they measure how precise the model is on real work, and they can be exported
 * as labelled data to retrain it. Key fields of the transaction are copied in, so a case stays readable even if the
 * analysis it came from is deleted.
 */
const STATUSES = ["open", "in_review", "escalated", "closed"];
const VERDICTS = ["confirmed_fraud", "false_positive"];

const person = { id: String, email: String, _id: false };

const CaseSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true },
    transactionId: { type: String, required: true },
    fileName: String,

    // snapshot of the alert
    account: String,
    toAccount: String,
    amount: Number,
    currency: String,
    amountUsd: Number, // US Dollar value at the rate of the analysis
    paymentFormat: String,
    timestamp: Date,
    riskScore: Number,
    riskLevel: String,
    fraudCategory: String,
    priority: Number, // triage priority when the case was opened (3 = P1, 2 = P2, 1 = P3)
    ruleHits: { type: [String], default: undefined },

    status: { type: String, enum: STATUSES, default: "open" },
    verdict: { type: String, enum: [...VERDICTS, null], default: null },
    assignee: { type: person, default: null },
    createdBy: { type: person, default: null },
    closedAt: { type: Date, default: null },
    closedBy: { type: person, default: null },

    notes: [
      {
        _id: false,
        at: { type: Date, default: Date.now },
        userId: String,
        email: String,
        text: { type: String, maxlength: 4000 },
      },
    ],
    history: [
      {
        _id: false,
        at: { type: Date, default: Date.now },
        userId: String,
        email: String,
        action: String, // created | status | verdict | assigned | unassigned | note
        from: String,
        to: String,
      },
    ],
  },
  { timestamps: true, versionKey: false },
);

CaseSchema.index({ jobId: 1, transactionId: 1 }, { unique: true });
CaseSchema.index({ status: 1, riskScore: -1 });
CaseSchema.index({ "assignee.id": 1, status: 1 });
CaseSchema.index({ account: 1 });
CaseSchema.index({ toAccount: 1 });
CaseSchema.index({ verdict: 1, closedAt: -1 });

module.exports = mongoose.model("Case", CaseSchema);
module.exports.STATUSES = STATUSES;
module.exports.VERDICTS = VERDICTS;
