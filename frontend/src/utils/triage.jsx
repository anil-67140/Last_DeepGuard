// Display names for alert triage (the policy itself lives in backend-node/src/config/triage.js).
export const PRIORITY = {
  3: { label: "P1", name: "Escalate", color: "#ef4444", hint: "Very high score, or the model and two AML rules agree. Always on today's list." },
  2: { label: "P2", name: "Review", color: "#f59e0b", hint: "Flagged by the model, a Medium score backed by an AML rule, or part of a money cycle." },
  1: { label: "P3", name: "Monitor", color: "#64748b", hint: "Medium score, no rule matched. Not queued." },
};

export const RULE_LABELS = {
  FAN_OUT: { label: "Fan-out", desc: "One account sends money to many different accounts within the time window." },
  FAN_IN: { label: "Fan-in", desc: "One account receives money from many different accounts within the time window." },
  STRUCTURING: { label: "Structuring", desc: "Several payments just below the reporting limit from one account within the window." },
  ROUND_TRIP: { label: "Round trip", desc: "Money goes from A to B and comes back from B to A." },
  CYCLE: { label: "Cycle", desc: "Money travels through three or more accounts and returns to where it started (A → B → C → A), in similar amounts." },
  PASS_THROUGH: { label: "Pass-through", desc: "The account sends out roughly what it received within the window." },
};

export function PriorityChip({ p, small = false }) {
  const m = PRIORITY[p];
  if (!m) return <span className="text-slate-600">—</span>;
  return (
    <span
      className={`chip font-semibold tabular-nums ${small ? "!px-1.5 !py-0 text-[10px]" : ""}`}
      style={{ color: m.color, borderColor: `${m.color}66`, background: `${m.color}1a` }}
      title={`${m.label} · ${m.name}: ${m.hint}`}
    >
      {m.label}
    </span>
  );
}

export function RuleChips({ rules, max = 3 }) {
  const list = rules || [];
  if (!list.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {list.slice(0, max).map((r) => (
        <span key={r} className="chip !px-1.5 !py-0 text-[10px] text-sky-300 border-sky-500/30 bg-sky-500/10" title={RULE_LABELS[r]?.desc || r}>
          {RULE_LABELS[r]?.label || r}
        </span>
      ))}
      {list.length > max && <span className="text-[10px] text-slate-500">+{list.length - max}</span>}
    </span>
  );
}
