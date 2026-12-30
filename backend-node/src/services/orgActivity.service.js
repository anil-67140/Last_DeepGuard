/**
 * What one organization has been doing, for the platform superadmin: its people, the files they uploaded with their
 * results, and the latest recorded actions. Every query is limited to the ONE organization passed in.
 */
const Job = require("../models/Job.model");
const Case = require("../models/Case.model");
const AuditLog = require("../models/AuditLog.model");
const { listMembers } = require("./org.service");
const { withUploaders } = require("./uploaders");
const { describeActions } = require("./auditView");

const FILES = 200;
const ACTIONS = 100;

async function orgActivity(org) {
  const { orgId } = org;
  const [members, jobs, totals, perUser, lastActions, actions, jobIds] = await Promise.all([
    listMembers(orgId),
    Job.find({ orgId }).select("-summary -timings").sort({ createdAt: -1 }).limit(FILES).lean(),
    Job.aggregate([
      { $match: { orgId } },
      {
        $group: {
          _id: null,
          files: { $sum: 1 },
          transactions: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, "$totalTransactions", 0] } },
          flagged: { $sum: { $cond: [{ $eq: ["$status", "completed"] }, "$flaggedCount", 0] } },
        },
      },
    ]),
    Job.aggregate([{ $match: { orgId } }, { $group: { _id: "$userId", files: { $sum: 1 }, lastUploadAt: { $max: "$createdAt" } } }]),
    // without the superadmin's own visits
    AuditLog.aggregate([{ $match: { orgId, role: { $ne: "superadmin" } } }, { $group: { _id: "$userId", lastActionAt: { $max: "$at" } } }]),
    AuditLog.find({ orgId }).select("at email role action target details.body").sort({ at: -1 }).limit(ACTIONS).lean(),
    Job.distinct("jobId", { orgId }),
  ]);
  const cases = await Case.aggregate([
    { $match: { jobId: { $in: jobIds } } },
    { $group: { _id: { job: "$jobId", closed: { $eq: ["$status", "closed"] } }, n: { $sum: 1 } } },
  ]);

  const uploads = new Map(perUser.map((u) => [u._id, u]));
  const lastAction = new Map(lastActions.map((a) => [a._id, a.lastActionAt]));
  const byJob = {};
  for (const c of cases) (byJob[c._id.job] ||= { open: 0, closed: 0 })[c._id.closed ? "closed" : "open"] = c.n;
  const sum = (k) => Object.values(byJob).reduce((a, c) => a + c[k], 0);
  const files = await withUploaders(jobs);

  return {
    organization: { orgId, name: org.name, status: org.status },
    totals: {
      files: totals[0]?.files || 0,
      transactions: totals[0]?.transactions || 0,
      flagged: totals[0]?.flagged || 0,
      casesOpen: sum("open"),
      casesClosed: sum("closed"),
    },
    people: members.map((m) => ({
      id: m.id,
      email: m.email,
      role: m.role,
      files: uploads.get(m.id)?.files || 0,
      lastUploadAt: uploads.get(m.id)?.lastUploadAt || null,
      lastActionAt: lastAction.get(m.id) || null,
      lastSignInAt: m.lastSignInAt,
    })),
    files: files.map((j) => ({
      jobId: j.jobId,
      name: j.originalName || j.fileName,
      uploadedBy: j.uploadedBy,
      status: j.status,
      progress: j.progress,
      transactions: j.totalTransactions,
      flagged: j.flaggedCount,
      critical: j.criticalCount,
      errorMessage: j.errorMessage,
      cases: byJob[j.jobId] || { open: 0, closed: 0 },
      createdAt: j.createdAt,
    })),
    actions: await describeActions(orgId, actions, members),
  };
}

module.exports = { orgActivity };
