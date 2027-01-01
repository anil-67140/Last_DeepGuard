/**
 * Alert triage: how an organization turns model scores + AML rules into a review workload its team can handle.
 *
 *   P1  escalate   model score ≥ escalateScore, or the model flagged it AND ≥ 2 AML rules matched
 *                  → always on today's worklist, can never be suppressed
 *   P2  review     the model flagged it (score ≥ the validated threshold), or the model gave it a Medium score
 *                  AND at least one AML rule matched, or the CYCLE rule matched at any score ("rule alert")
 *   P3  monitor    Medium score, no rule matched → not queued, kept for look-back
 *
 * Today's worklist = every P1 + the highest P2 alerts up to the team's daily capacity. The rest stays in the backlog
 * (still visible, nothing is dropped). Every number here is a setting of the organization, changed only by its admin
 * and written to the audit log.
 */
const RULES = {
  FAN_OUT: {
    label: "Fan-out",
    desc: "One account sends money to many different accounts within the time window (spreading / layering).",
  },
  FAN_IN: {
    label: "Fan-in",
    desc: "One account receives money from many different accounts within the time window (collection / funnel account).",
  },
  STRUCTURING: {
    label: "Structuring",
    desc: "Several payments just below the reporting limit from the same account within the time window (smurfing). The limit is in the organization's base currency; payments in every currency count.",
  },
  ROUND_TRIP: {
    label: "Round trip",
    desc: "Money goes from A to B and comes back from B to A in the same analysis.",
  },
  CYCLE: {
    label: "Cycle",
    desc: "Money travels through three or more accounts and returns to where it started (A → B → C → A), in time order and in similar amounts.",
    raisesAlone: true, // so specific that a match is an alert whatever the model's score
  },
  PASS_THROUGH: {
    label: "Pass-through",
    desc: "An account sends out roughly what it received within the time window (mule / transit account), also when money comes in and leaves in different currencies.",
  },
};
const RULE_CODES = Object.keys(RULES);

const DEFAULTS = {
  dailyCapacity: 50, // alerts the team can review per day
  // P1 cut-off (risk score 0–100). On the held-out test period, scores ≥ ~98 were 98% precise; 90 leaves a margin.
  escalateScore: 90,
  windowHours: 24,
  rules: {
    FAN_OUT: { enabled: true, minCounterparties: 5 },
    FAN_IN: { enabled: true, minCounterparties: 5 },
    STRUCTURING: { enabled: true, limit: 10000, band: 0.1, minCount: 3 },
    ROUND_TRIP: { enabled: true },
    // Measured on all of HI-Small: finds 34 of its 40 laundering cycles of 3+ accounts, and 98% of the transfers it marks
    // are laundering. Real cycles take days, so this rule has its own, longer time window.
    CYCLE: { enabled: true, windowHours: 96, maxAccounts: 12, tolerance: 0.2 },
    PASS_THROUGH: { enabled: true, tolerance: 0.1, minAmount: 1000 },
  },
};

class TriageError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const num = (v, min, max, name, integer = false) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n)))
    throw new TriageError(`${name} must be ${integer ? "a whole number " : "a number "}between ${min} and ${max}`);
  return n;
};

/** Stored settings merged over the defaults (always complete). */
function resolve(stored) {
  const s = stored || {};
  const rules = {};
  for (const code of RULE_CODES) rules[code] = { ...DEFAULTS.rules[code], ...(s.rules?.[code] || {}) };
  return {
    dailyCapacity: s.dailyCapacity ?? DEFAULTS.dailyCapacity,
    escalateScore: s.escalateScore ?? DEFAULTS.escalateScore,
    windowHours: s.windowHours ?? DEFAULTS.windowHours,
    rules,
  };
}

/** Validate a full or partial update; returns the complete settings to store. Throws TriageError (400). */
function validate(update, current) {
  const base = resolve(current);
  const u = update && typeof update === "object" ? update : {};
  const out = { ...base, rules: { ...base.rules } };
  if (u.dailyCapacity !== undefined) out.dailyCapacity = num(u.dailyCapacity, 1, 100000, "dailyCapacity", true);
  if (u.escalateScore !== undefined) out.escalateScore = num(u.escalateScore, 50, 100, "escalateScore");
  if (u.windowHours !== undefined) out.windowHours = num(u.windowHours, 1, 24 * 30, "windowHours", true);
  if (u.rules !== undefined) {
    if (typeof u.rules !== "object" || Array.isArray(u.rules)) throw new TriageError("rules must be an object");
    for (const [code, r] of Object.entries(u.rules)) {
      if (!RULES[code]) throw new TriageError(`unknown rule ${code}`);
      const next = { ...out.rules[code] };
      if (r.enabled !== undefined) next.enabled = !!r.enabled;
      if (r.minCounterparties !== undefined) next.minCounterparties = num(r.minCounterparties, 2, 1000, `${code}.minCounterparties`, true);
      if (r.limit !== undefined) next.limit = num(r.limit, 1, 1e12, `${code}.limit`);
      if (r.band !== undefined) next.band = num(r.band, 0.01, 0.5, `${code}.band`);
      if (r.minCount !== undefined) next.minCount = num(r.minCount, 2, 1000, `${code}.minCount`, true);
      if (r.tolerance !== undefined) next.tolerance = num(r.tolerance, 0.01, 0.5, `${code}.tolerance`);
      if (r.windowHours !== undefined) next.windowHours = num(r.windowHours, 1, 24 * 30, `${code}.windowHours`, true);
      if (r.maxAccounts !== undefined) next.maxAccounts = num(r.maxAccounts, 3, 15, `${code}.maxAccounts`, true);
      if (r.minAmount !== undefined) next.minAmount = num(r.minAmount, 0, 1e12, `${code}.minAmount`);
      out.rules[code] = next;
    }
  }
  return out;
}

const PRIORITY = { ESCALATE: 3, REVIEW: 2, MONITOR: 1 };
const PRIORITY_LABEL = { 3: "P1", 2: "P2", 1: "P3" };

module.exports = { RULES, RULE_CODES, DEFAULTS, PRIORITY, PRIORITY_LABEL, resolve, validate, TriageError };
