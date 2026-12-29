const mongoose = require("mongoose");

/**
 * A customer organization (bank, compliance team …). Every analysis belongs to exactly one organization and only its
 * members can see it. The platform superadmin creates organizations and their first admin.
 */
const OrganizationSchema = new mongoose.Schema(
  {
    orgId: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true },
    status: { type: String, enum: ["active", "suspended"], default: "active" },
    isDefault: { type: Boolean, default: false }, // the organization that took over the data from before organizations existed
    createdBy: { id: String, email: String },
    legacyMigratedAt: { type: Date }, // set once the users that existed before organizations were moved in
    // alert-triage settings of this organization (team capacity, escalation cut-off, AML rule parameters);
    // missing keys fall back to config/triage.js DEFAULTS
    triage: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true, versionKey: false },
);

module.exports = mongoose.model("Organization", OrganizationSchema);
