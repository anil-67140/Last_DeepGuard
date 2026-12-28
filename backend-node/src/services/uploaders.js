const { supabase } = require("../middleware/auth.middleware");

/**
 * Adds `uploadedBy: { email, role }` to jobs so admins and analysts can see whose file it is.
 * New jobs store it at upload time; for older ones it is looked up once in the Supabase `profiles` table.
 */
const cache = new Map(); // userId -> { email, role }

async function withUploaders(jobs) {
  const missing = [
    ...new Set(
      jobs.filter((j) => !j.uploadedBy?.email && j.userId && !cache.has(j.userId)).map((j) => j.userId),
    ),
  ];
  if (missing.length) {
    try {
      const { data, error } = await supabase.from("profiles").select("id, email, role").in("id", missing);
      if (error) throw error;
      const found = new Map((data || []).map((p) => [p.id, { email: p.email || "", role: p.role }]));
      for (const id of missing) cache.set(id, found.get(id) || { email: "", role: null }); // deleted account
    } catch (err) {
      console.warn("Could not look up uploaders:", err.message); // names are optional: still return the jobs
    }
  }
  return jobs.map((j) =>
    j.uploadedBy?.email ? j : { ...j, uploadedBy: cache.get(j.userId) || { email: "", role: null } },
  );
}

module.exports = { withUploaders };
