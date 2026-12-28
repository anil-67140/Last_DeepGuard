/**
 * superadmin.js — make an existing account a platform superadmin (or take it away).
 *
 * The superadmin creates organizations and their first admin from the "Organizations" page. The account must exist in
 * Supabase Auth already (sign up on the login page, or any admin can create it).
 *
 * USAGE (from backend-node/):
 *   node scripts/superadmin.js you@example.com          grant
 *   node scripts/superadmin.js you@example.com --remove take away
 *   node scripts/superadmin.js --list                   show who has it
 *
 * Alternative without a script: put the email in SUPERADMIN_EMAILS=a@x.com,b@y.com in backend-node/.env.
 */
require("dotenv").config();
const mongoose = require("mongoose");
const { createClient } = require("@supabase/supabase-js");
const Membership = require("../src/models/Membership.model");

(async () => {
  const [arg, flag] = process.argv.slice(2);
  if (!arg) {
    console.log("usage: node scripts/superadmin.js <email> [--remove] | --list");
    process.exit(1);
  }
  await mongoose.connect(process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/deepguard");
  try {
    if (arg === "--list") {
      const list = await Membership.find({ superadmin: true }, { email: 1 }).lean();
      const env = String(process.env.SUPERADMIN_EMAILS || "").split(",").map((e) => e.trim()).filter(Boolean);
      console.log("Superadmins (console):", list.map((m) => m.email).join(", ") || "none");
      console.log("Superadmins (SUPERADMIN_EMAILS):", env.join(", ") || "none");
      return;
    }
    const email = arg.trim().toLowerCase();
    const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    let user = null;
    for (let page = 1; page <= 20 && !user; page++) {
      const { data, error } = await supabase.auth.admin.listUsers({ page, perPage: 1000 });
      if (error) throw new Error(`Supabase: ${error.message}`);
      user = (data?.users || []).find((u) => String(u.email).toLowerCase() === email) || null;
      if ((data?.users || []).length < 1000) break;
    }
    if (!user) throw new Error(`No Supabase account with the email ${email}. Sign up first, then run this again.`);
    const on = flag !== "--remove";
    await Membership.findOneAndUpdate(
      { userId: user.id },
      { $set: { superadmin: on, email }, $setOnInsert: { userId: user.id, orgId: null, role: null } },
      { upsert: true },
    );
    console.log(on ? `✅ ${email} is now a platform superadmin (sign out and in again).` : `✅ ${email} is no longer a superadmin.`);
  } catch (e) {
    console.error("❌", e.message);
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
})();
