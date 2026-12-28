const mongoose = require("mongoose");

/**
 * Who belongs to which organization, with which role. One organization per account.
 *
 *   orgId + role   the account's organization and its role there (admin | auditor | analyst)
 *   superadmin     platform operator: manages organizations (may also belong to an organization)
 *
 * An account with no organization and no superadmin flag can sign in but sees nothing until an admin adds it.
 * The role is mirrored into the Supabase `profiles` table for display; this collection is what permissions use.
 */
const ORG_ROLES = ["admin", "auditor", "analyst"];

const MembershipSchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, unique: true },
    email: { type: String, lowercase: true, trim: true, index: true },
    orgId: { type: String, default: null, index: true },
    role: { type: String, enum: [...ORG_ROLES, null], default: null },
    superadmin: { type: Boolean, default: false, index: true },
  },
  { timestamps: true, versionKey: false },
);

MembershipSchema.statics.ORG_ROLES = ORG_ROLES;
module.exports = mongoose.model("Membership", MembershipSchema);
