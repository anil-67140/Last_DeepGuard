const mongoose = require("mongoose");

/**
 * Suppression (whitelist) rule of one organization: alerts of a known, legitimate pattern (salary runs, a supplier the
 * bank has already vetted …) are kept out of the review queue until the rule expires.
 *
 *   account only            → every alert SENT by that account
 *   account + toAccount     → only alerts on that exact pair
 *
 * A suppression never hides a P1 (escalate) alert, it always expires (max 180 days) and it needs a written reason;
 * who added it is recorded. Matching happens when the queue is read, so adding or removing one works at once.
 */
const SuppressionSchema = new mongoose.Schema(
  {
    orgId: { type: String, required: true, index: true },
    account: { type: String, required: true, trim: true, maxlength: 64 },
    toAccount: { type: String, trim: true, maxlength: 64, default: null },
    reason: { type: String, required: true, maxlength: 500 },
    expiresAt: { type: Date, required: true },
    createdBy: { id: String, email: String },
  },
  { timestamps: true, versionKey: false },
);
SuppressionSchema.index({ orgId: 1, expiresAt: 1 });

module.exports = mongoose.model("Suppression", SuppressionSchema);
