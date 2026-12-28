import React, { useEffect, useState } from "react";
import { graphAPI } from "../utils/api";
import {
  AlertTriangle,
  ArrowRight,
  ChevronLeft,
  Info,
  PanelRightClose,
  PanelRightOpen,
} from "lucide-react";
import {
  levelStyle,
  fmtAmt,
  fmtUsd,
  fmtMoney,
  fmtTime,
  fmtDuration,
  curCode,
  toUsd,
  shortId,
  shapLabel,
  graphColors,
  pathToOrigin,
  moneyStory,
} from "../utils/graphModel";

const CATEGORY_MEANING = {
  "Circular Transaction":
    "Amount paid and amount received are almost identical.",
  "Cryptocurrency Laundering": "A Bitcoin payment with a high score.",
  "High-Risk AML Typology": "Very high score (above 85).",
  "Suspicious Layering":
    "High score (above 70), consistent with moving money in steps.",
  "Unusual Transfer Volume": "Moderately high score (above 50).",
  "Low-Risk Anomaly": "Above the alert threshold, but with a low score.",
  Clean: "Nothing unusual found.",
};
const TONE_COLOR = {
  danger: "#ef4f55",
  warn: "#f0803c",
  get info() {
    return graphColors.origin;
  },
};

export function RiskDial({ score = 0, level = "Low", size = 64 }) {
  const r = 26,
    len = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(score, 100)) / 100;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={`Risk score ${Math.round(score)} out of 100, ${level}`}
    >
      <circle
        cx="32"
        cy="32"
        r={r}
        fill="none"
        stroke="var(--chart-track)"
        strokeWidth="6"
      />
      <circle
        cx="32"
        cy="32"
        r={r}
        fill="none"
        stroke={levelStyle(level).line}
        strokeWidth="6"
        strokeLinecap="round"
        strokeDasharray={`${len * pct} ${len}`}
        transform="rotate(-90 32 32)"
      />
      <text
        x="32"
        y="37"
        textAnchor="middle"
        fontSize="16"
        fontWeight="700"
        fill="var(--fg)"
      >
        {Math.round(score)}
      </text>
    </svg>
  );
}

export function LevelPill({ level }) {
  const s = levelStyle(level);
  return (
    <span
      className="inline-flex items-center gap-1.5 text-xs font-medium rounded-full px-2 py-0.5"
      style={{
        background: s.fill,
        color: s.text,
        border: `1px solid ${s.line}66`,
      }}
    >
      <span
        className="w-1.5 h-1.5 rounded-full"
        style={{ background: s.line }}
      />
      {level || "Low"}
    </span>
  );
}

/** Shared by the graph page and the analysis page: what the model leaned on, in plain words. */
export function ShapBars({ shap, limit = 6 }) {
  const rows = Object.entries(shap || {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit);
  if (!rows.length) return null;
  const max = rows[0][1] || 1;
  return (
    <div>
      <div className="space-y-2.5">
        {rows.map(([key, v]) => (
          <div key={key} title={key}>
            <div className="flex justify-between gap-3 text-xs mb-1">
              <span className="text-slate-300">{shapLabel(key)}</span>
              <span className="text-slate-400 tabular-nums">
                {(v * 100).toFixed(0)}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full rounded-full bg-sky-400/80"
                style={{ width: `${Math.min((v / max) * 100, 100)}%` }}
              />
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500 mt-3 leading-relaxed">
        Each bar is the share of the model's decision that this signal explains
        (SHAP). Hover a label to see the raw feature name.
      </p>
    </div>
  );
}

function ModelScores({ focus }) {
  const rows = [
    {
      name: "Isolation Forest",
      v: focus.isolationForestScore,
      note: "Rare behaviour compared with the rest of the data.",
    },
    {
      name: "Autoencoder",
      v: focus.autoencoderScore,
      note: "A network trained on normal activity. High when it cannot reproduce this transaction.",
    },
    ...(focus.gnnScore != null
      ? [
          {
            name: "Graph network (GNN)",
            v: focus.gnnScore,
            note: "Looks at who the accounts are connected to.",
          },
        ]
      : []),
  ];
  return (
    <div className="space-y-3">
      {rows.map(({ name, v, note }) => (
        <div key={name}>
          <div className="flex justify-between text-xs mb-1">
            <span className="text-slate-300">{name}</span>
            <span className="text-slate-400 tabular-nums">
              {(v || 0).toFixed(0)}/100
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full rounded-full bg-slate-400"
              style={{ width: `${Math.min(v || 0, 100)}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 mt-1">{note}</p>
        </div>
      ))}
    </div>
  );
}

function Section({ title, hint, children }) {
  return (
    <section>
      <h3 className="text-sm font-semibold text-slate-100">{title}</h3>
      {hint && <p className="text-xs text-slate-400 mt-0.5 mb-3">{hint}</p>}
      {!hint && <div className="mb-3" />}
      {children}
    </section>
  );
}

function Verdict({ focus, model }) {
  const cur = model.currencies.size === 1 ? ` ${[...model.currencies][0]}` : "";
  return (
    <div className="flex gap-4 items-start">
      <RiskDial score={focus.riskScore} level={focus.riskLevel} />
      <div className="min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <LevelPill level={focus.riskLevel} />
          <span className="text-sm font-semibold text-slate-100">
            {focus.fraudCategory || "Clean"}
          </span>
        </div>
        <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
          {CATEGORY_MEANING[focus.fraudCategory] || ""}
        </p>
        <p className="text-xs text-slate-300 mt-2 leading-relaxed">
          {fmtAmt(focus.amountPaid)}
          {focus.paymentCurrency ? ` ${focus.paymentCurrency}` : cur}
          {focus.receivingCurrency &&
          focus.paymentCurrency &&
          focus.receivingCurrency !== focus.paymentCurrency
            ? ` (received as ${fmtAmt(focus.amountReceived)} ${focus.receivingCurrency})`
            : ""}{" "}
          by{" "}
          {focus.paymentFormat || "unknown method"},{" "}
          <span className="font-mono">{shortId(focus.account)}</span> to{" "}
          <span className="font-mono">{shortId(focus.toAccount)}</span>
          {focus.timestamp ? `, ${fmtTime(focus.timestamp)}` : ""}.
        </p>
      </div>
    </div>
  );
}

/** The money's path as numbered steps in time order; clicking a step shows that transfer. */
function Story({ model, onSelect, selectedFlow }) {
  const steps = moneyStory(model);
  if (steps.length < 1) return null;
  const onlyFocus = steps.length === 1;
  return (
    <div>
      <ol className="relative space-y-0">
        {steps.map((st, i) => {
          const focus = st.dir === "focus";
          const color = focus ? graphColors.origin : levelStyle(st.level).line;
          return (
            <li key={st.id} className="relative pl-7 pb-3 last:pb-0">
              {i < steps.length - 1 && (
                <span
                  className="absolute left-[9px] top-5 bottom-0 w-px bg-slate-700"
                  aria-hidden="true"
                />
              )}
              <span
                className="absolute left-0 top-0.5 w-[19px] h-[19px] rounded-full flex items-center justify-center text-[10px] font-bold"
                style={{
                  background: focus ? color : "var(--chart-track)",
                  color: focus ? "#fff" : "var(--fg)",
                  border: `2px solid ${color}`,
                }}
              >
                {i + 1}
              </span>
              <button
                onClick={() => onSelect({ kind: "flow", id: st.flow })}
                className={`w-full text-left rounded-md px-2 py-1 -mt-0.5 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${selectedFlow === st.flow ? "bg-slate-800" : ""}`}
              >
                <span className="block text-[11px] text-slate-500">
                  {focus ? `Investigated transfer · ${st.when}` : st.when}
                </span>
                <span className="block text-xs text-slate-100 leading-snug">
                  {st.text}
                </span>
                <span className="block text-[11px] text-slate-500">{st.detail}</span>
              </button>
            </li>
          );
        })}
      </ol>
      {onlyFocus && (
        <p className="text-xs text-slate-400 mt-2 leading-relaxed">
          No other transfer in this trail fits in time before or after it, so the
          money cannot be followed further with the hops shown. Try more hops.
        </p>
      )}
    </div>
  );
}

function Evidence({ patterns, active, onPattern }) {
  if (!patterns.length) {
    return (
      <p className="text-xs text-slate-400 leading-relaxed">
        No unusual pattern in the wider trail. The score comes from this
        transaction's own behaviour, shown below.
      </p>
    );
  }
  return (
    <ul className="space-y-2">
      {patterns.map((p) => {
        const on = active === p.id;
        const Icon = p.tone === "info" ? Info : AlertTriangle;
        return (
          <li key={p.id}>
            <button
              onClick={() => onPattern(on ? null : p.id)}
              aria-pressed={on}
              className={`w-full text-left rounded-lg px-3 py-2.5 border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400
                ${on ? "bg-slate-800 border-slate-600" : "bg-slate-800/40 border-slate-800 hover:bg-slate-800/80"}`}
              style={{ borderLeft: `3px solid ${TONE_COLOR[p.tone]}` }}
            >
              <span className="flex items-start gap-2">
                <Icon
                  className="w-3.5 h-3.5 mt-0.5 flex-shrink-0"
                  style={{ color: TONE_COLOR[p.tone] }}
                />
                <span>
                  <span className="block text-xs font-semibold text-slate-100">
                    {p.title}
                  </span>
                  <span className="block text-xs text-slate-400 mt-1 leading-relaxed">
                    {p.detail}
                  </span>
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Stat({ label, value, sub }) {
  return (
    <div className="rounded-lg bg-slate-800/50 px-3 py-2">
      <p className="text-xs text-slate-400">{label}</p>
      <p className="text-sm font-semibold text-slate-100 tabular-nums">
        {value}
      </p>
      {sub && <p className="text-xs text-slate-500">{sub}</p>}
    </div>
  );
}

/** Whole-file context for an account, loaded when it is selected. */
function AccountProfile({ account, jobId }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    if (!jobId) return setState({ off: true });
    let alive = true;
    setState({ loading: true });
    graphAPI
      .getAccountProfile(account, jobId)
      .then((r) => alive && setState({ data: r.data }))
      .catch(() => alive && setState({ error: true }));
    return () => {
      alive = false;
    };
  }, [account, jobId]);
  if (state.off) return null;
  if (state.loading)
    return <p className="text-xs text-slate-500">Loading this account's full history…</p>;
  if (state.error)
    return <p className="text-xs text-slate-500">Could not load the account's full history.</p>;
  const { sent, received } = state.data;
  const usdOf = (list) =>
    list.reduce((t, c) => t + (toUsd(c.amount, c.currency) ?? 0), 0);
  const byCur = (list) => Object.fromEntries(list.map((c) => [c.currency, c.amount]));
  const total = (sent.count || 0) + (received.count || 0);
  const flagged = (sent.flagged || 0) + (received.flagged || 0);
  const firsts = [sent.first, received.first].filter(Boolean).map((d) => new Date(d).getTime());
  const lasts = [sent.last, received.last].filter(Boolean).map((d) => new Date(d).getTime());
  const cats = {};
  [...sent.categories, ...received.categories].forEach((c) => (cats[c.category] = (cats[c.category] || 0) + c.count));
  const formats = {};
  [...sent.formats, ...received.formats].forEach((f) => (formats[f.format] = (formats[f.format] || 0) + f.count));
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        <Stat
          label="Transactions in file"
          value={total.toLocaleString()}
          sub={`${flagged.toLocaleString()} flagged (${total ? Math.round((flagged / total) * 100) : 0}%)`}
        />
        <Stat
          label="Counterparties"
          value={((sent.counterparties || 0) + (received.counterparties || 0)).toLocaleString()}
          sub={`paid ${sent.counterparties || 0} · paid by ${received.counterparties || 0}`}
        />
        <Stat
          label="Sent in total"
          value={fmtMoney(byCur(sent.byCurrency), usdOf(sent.byCurrency))}
          sub={`${(sent.count || 0).toLocaleString()} transfers`}
        />
        <Stat
          label="Received in total"
          value={fmtMoney(byCur(received.byCurrency), usdOf(received.byCurrency))}
          sub={`${(received.count || 0).toLocaleString()} transfers`}
        />
      </div>
      {firsts.length > 0 && (
        <p className="text-xs text-slate-400">
          Active {fmtTime(Math.min(...firsts))} → {fmtTime(Math.max(...lasts))}
          {Object.keys(formats).length > 0 &&
            ` · mostly ${Object.entries(formats).sort((a, b) => b[1] - a[1])[0][0]}`}
        </p>
      )}
      {Object.keys(cats).length > 0 && (
        <p className="text-xs text-slate-400">
          Flagged as:{" "}
          {Object.entries(cats)
            .sort((a, b) => b[1] - a[1])
            .map(([c, n]) => `${c} (${n})`)
            .join(", ")}
        </p>
      )}
    </div>
  );
}

function PathFromOrigin({ model, id, onSelect }) {
  const path = pathToOrigin(model, id);
  if (!path || path.length < 2) return null;
  const toOrigin = path[path.length - 1] === model.origin && path[0] === id;
  return (
    <div>
      <p className="text-xs font-semibold text-slate-300 mb-2">
        {toOrigin ? "How it connects to the origin" : "How the money gets here"}
      </p>
      <div className="flex items-center flex-wrap gap-1 text-xs font-mono">
        {path.map((a, i) => (
          <React.Fragment key={a + i}>
            {i > 0 && (
              <button
                onClick={() => onSelect({ kind: "flow", id: `${path[i - 1]}>${a}` })}
                className="text-slate-500 hover:text-slate-200 px-0.5"
                title="Show this flow"
              >
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            <button
              onClick={() => onSelect({ kind: "node", id: a })}
              className={`rounded px-1.5 py-0.5 ${a === model.origin ? "text-sky-300 bg-sky-500/10" : a === id ? "text-slate-100 bg-slate-700" : "text-slate-300 bg-slate-800 hover:bg-slate-700"}`}
            >
              {shortId(a)}
            </button>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
}

function NodeDetail({ node, model, onSelect, jobId }) {
  const isOrigin = node.id === model.origin;
  const touching = [...model.flows.values()]
    .filter((f) => f.source === node.id || f.target === node.id)
    .sort((a, b) => b.maxRisk - a.maxRisk)
    .slice(0, 8);
  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <LevelPill level={node.level} />
          {isOrigin && (
            <span
              className="text-xs rounded-full px-2 py-0.5"
              style={{
                color: graphColors.origin,
                border: `1px solid ${graphColors.origin}55`,
              }}
            >
              Origin
            </span>
          )}
          {node.loopsBack && (
            <span className="text-xs text-violet-300 rounded-full px-2 py-0.5 border border-violet-400/40">
              Links back to origin
            </span>
          )}
          {model.chrono.available && !isOrigin && (
            <span
              className={`text-xs rounded-full px-2 py-0.5 border ${node.inTime ? "text-sky-300 border-sky-400/40" : "text-slate-400 border-slate-600"}`}
              title={node.inTime ? "Can have sent or received this transaction's money, judging by the timestamps" : "Its transfers in this trail happen at times that cannot carry this transaction's money"}
            >
              {node.inTime ? "On the money's path" : "Not on the money's path"}
            </span>
          )}
        </div>
        <p className="font-mono text-sm text-slate-100 mt-2 break-all select-all">
          {node.id}
        </p>
        {node.banks.size > 0 && (
          <p className="text-xs text-slate-400 mt-0.5">
            Bank {[...node.banks].join(", ")}
          </p>
        )}
      </div>
      {!isOrigin && <PathFromOrigin model={model} id={node.id} onSelect={onSelect} />}
      <p className="text-xs font-semibold text-slate-300 -mb-3">In this trail</p>
      <div className="grid grid-cols-2 gap-2">
        <Stat
          label="Sent"
          value={fmtMoney(node.sentByCur, node.sentUsd)}
          sub={`${node.sent} transactions`}
        />
        <Stat
          label="Received"
          value={fmtMoney(node.recvByCur, node.recvUsd)}
          sub={`${node.received} transactions`}
        />
        <Stat label="Highest risk" value={`${Math.round(node.maxRisk)}/100`} />
        <Stat
          label="Flagged"
          value={node.flagged}
          sub={node.selfCount ? `${node.selfCount} paid to itself` : undefined}
        />
      </div>
      <div>
        <p className="text-xs font-semibold text-slate-300 mb-2">Connections</p>
        <ul className="space-y-1">
          {touching.map((f) => {
            const outgoing = f.source === node.id;
            const other = f.self
              ? "itself"
              : shortId(outgoing ? f.target : f.source);
            return (
              <li key={f.id}>
                <button
                  onClick={() => onSelect({ kind: "flow", id: f.id })}
                  className="w-full flex items-center justify-between gap-2 rounded-md px-2 py-1.5 text-xs hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
                >
                  <span className="flex items-center gap-2 text-slate-300 min-w-0">
                    <span
                      className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                      style={{ background: levelStyle(f.level).line }}
                    />
                    <span className="truncate">
                      {outgoing ? "Sent to" : "Received from"}{" "}
                      <span className="font-mono">{other}</span>
                    </span>
                  </span>
                  <span className="text-slate-400 tabular-nums flex-shrink-0">
                    {f.count > 1 ? `×${f.count} ` : ""}
                    {fmtMoney(f.byCur, f.totalUsd)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
      <div>
        <p className="text-xs font-semibold text-slate-300 mb-2">
          Across the whole file
        </p>
        <AccountProfile account={node.id} jobId={jobId} />
      </div>
    </div>
  );
}

function FlowDetail({ flow, model, onSelect }) {
  const txs = [...flow.txs].sort(
    (a, b) => (b.riskScore || 0) - (a.riskScore || 0),
  );
  const ft = model.chrono.focusTime;
  const timed = model.chrono.available;
  return (
    <div className="space-y-5">
      <div>
        <div className="flex items-center gap-2 flex-wrap">
          <LevelPill level={flow.level} />
          {flow.focus && (
            <span
              className="text-xs rounded-full px-2 py-0.5"
              style={{ color: graphColors.origin, border: `1px solid ${graphColors.origin}55` }}
            >
              Investigated transaction
            </span>
          )}
          {flow.timeLoop ? (
            <span className="text-xs text-violet-300 rounded-full px-2 py-0.5 border border-violet-400/40">
              Round trip, in time order
            </span>
          ) : (
            flow.loop && (
              <span className="text-xs text-violet-300 rounded-full px-2 py-0.5 border border-violet-400/40">
                Links back to origin
              </span>
            )
          )}
          {timed && !flow.focus && (
            <span className={`text-xs rounded-full px-2 py-0.5 border ${flow.inTime ? "text-sky-300 border-sky-400/40" : "text-slate-400 border-slate-600"}`}>
              {flow.inTime ? "On the money's path" : "Not on the money's path"}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 mt-2 text-sm font-mono text-slate-100 flex-wrap">
          <button
            onClick={() => onSelect({ kind: "node", id: flow.source })}
            className="hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
          >
            {shortId(flow.source)}
          </button>
          <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
          {flow.self ? (
            <span className="text-slate-300 font-sans text-xs">itself</span>
          ) : (
            <button
              onClick={() => onSelect({ kind: "node", id: flow.target })}
              className="hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
            >
              {shortId(flow.target)}
            </button>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Stat
          label="Total moved"
          value={fmtMoney(flow.byCur, flow.totalUsd)}
          sub={
            flow.currencies.has("US Dollar") && flow.currencies.size === 1
              ? [...flow.currencies].join(", ")
              : `${fmtUsd(flow.totalUsd)} · ${[...flow.currencies].join(", ")}`
          }
        />
        <Stat
          label="Transactions"
          value={flow.count}
          sub={`${flow.flagged} flagged${flow.converts ? ` · ${flow.converts} converted` : ""}`}
        />
      </div>
      {timed && !flow.inTime && flow.txs[0]?.why && (
        <p className="text-xs text-slate-400 -mt-2 leading-relaxed">
          Why it is faded: {flow.txs[0].why}.
        </p>
      )}
      {Number.isFinite(flow.first) && (
        <p className="text-xs text-slate-400 -mt-2">
          {flow.last > flow.first
            ? `${fmtTime(flow.first)} → ${fmtTime(flow.last)} (${fmtDuration(flow.last - flow.first)})`
            : fmtTime(flow.first)}
          {flow.formats.size > 0 && ` · ${[...flow.formats].join(", ")}`}
        </p>
      )}
      <div>
        <p className="text-xs font-semibold text-slate-300 mb-2">
          Transactions in this flow
          {flow.count > 10 ? ` (top 10 of ${flow.count} by risk)` : ""}
        </p>
        <ul className="space-y-1">
          {txs.slice(0, 10).map((t) => (
            <li
              key={t.id}
              className="flex items-center justify-between gap-2 rounded-md bg-slate-800/40 px-2.5 py-1.5 text-xs"
            >
              <span className="min-w-0">
                <span className="block font-mono text-slate-300 truncate">
                  {t.id}
                </span>
                <span className="block text-slate-500">
                  {[t.format, fmtTime(t.timestamp)].filter(Boolean).join(", ")}
                </span>
                {timed && Number.isFinite(t.time) && (
                  <span className="block text-slate-500">
                    {t.dir === "focus"
                      ? "the investigated transaction"
                      : `${fmtDuration(t.time - ft)} ${t.time >= ft ? "after" : "before"} it${t.dir ? "" : " · not on the money's path"}`}
                  </span>
                )}
              </span>
              <span className="text-right flex-shrink-0">
                <span className="block text-slate-200 tabular-nums">
                  {fmtAmt(t.amount)} {curCode(t.currency)}
                </span>
                {t.convert && (
                  <span className="block text-slate-400 tabular-nums">
                    → {fmtAmt(t.amountReceived)} {curCode(t.receivingCurrency)}
                  </span>
                )}
                <span
                  className="block tabular-nums"
                  style={{ color: levelStyle(t.riskLevel).text }}
                >
                  {Math.round(t.riskScore || 0)}/100
                </span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default function ExplainPanel({
  model,
  focus,
  patterns,
  selected,
  onSelect,
  onClear,
  activePattern,
  onPattern,
  collapsed = false,
  onToggle,
  jobId = null,
}) {
  const sel =
    selected &&
    (selected.kind === "flow"
      ? model.flows.get(selected.id)
      : model.nodes.get(selected.id));

  // Collapsed: a slim rail that keeps the verdict visible and opens the panel again.
  if (collapsed) {
    const lv = focus ? levelStyle(focus.riskLevel) : null;
    return (
      <aside
        id="explain-panel"
        className="w-11 flex-shrink-0 border-l border-slate-800 bg-slate-900 flex flex-col items-center py-3 gap-3"
        aria-label="Explanation (collapsed)"
      >
        <button
          onClick={onToggle}
          aria-expanded="false"
          aria-controls="explain-panel"
          title="Show details  ( ] )"
          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
        >
          <PanelRightOpen className="w-4 h-4" />
        </button>
        {focus && (
          <button
            onClick={onToggle}
            title={`${focus.riskLevel} · ${Number(focus.riskScore || 0).toFixed(0)}/100${focus.fraudCategory ? ` · ${focus.fraudCategory}` : ""}`}
            className="w-8 h-8 rounded-full border-2 flex items-center justify-center text-[10px] font-bold tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
            style={{ borderColor: lv?.line, color: lv?.text }}
          >
            {Number(focus.riskScore || 0).toFixed(0)}
          </button>
        )}
        <button
          onClick={onToggle}
          className="mt-1 text-[11px] tracking-wide text-slate-500 hover:text-slate-200 [writing-mode:vertical-rl] rotate-180 focus:outline-none"
        >
          {focus?.fraudCategory && focus.fraudCategory !== "Clean"
            ? focus.fraudCategory
            : "Details"}
        </button>
      </aside>
    );
  }

  return (
    <aside
      id="explain-panel"
      className="w-80 xl:w-96 flex-shrink-0 border-l border-slate-800 bg-slate-900 overflow-y-auto relative"
      aria-label="Explanation"
    >
      {onToggle && (
        <div className="sticky top-0 z-10 flex justify-end px-3 pt-3 -mb-8 pointer-events-none">
          <button
            onClick={onToggle}
            aria-expanded="true"
            aria-controls="explain-panel"
            title="Hide details  ( ] )"
            className="pointer-events-auto p-1.5 rounded-lg bg-slate-900/90 text-slate-400 hover:text-white hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
          >
            <PanelRightClose className="w-4 h-4" />
          </button>
        </div>
      )}
      <div className="p-5 pr-12 space-y-7">
        {sel ? (
          <>
            <button
              onClick={onClear}
              className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Back to overview
            </button>
            {selected.kind === "flow" ? (
              <FlowDetail flow={sel} model={model} onSelect={onSelect} />
            ) : (
              <NodeDetail node={sel} model={model} onSelect={onSelect} jobId={jobId} />
            )}
          </>
        ) : (
          <>
            {focus && <Verdict focus={focus} model={model} />}
            {model.chrono.available && model.chrono.focusTx && (
              <Section
                title="The money's path, step by step"
                hint="In time order. Click a step to see it on the graph."
              >
                <Story
                  model={model}
                  onSelect={onSelect}
                  selectedFlow={selected?.kind === "flow" ? selected.id : null}
                />
              </Section>
            )}
            <Section
              title="What the trail shows"
              hint="Select a finding to light it up on the graph."
            >
              <Evidence
                patterns={patterns}
                active={activePattern}
                onPattern={onPattern}
              />
            </Section>
            {focus && (
              <>
                <Section
                  title="How the models scored it"
                  hint="Three detectors look at the transaction differently. The final score combines them."
                >
                  <ModelScores focus={focus} />
                </Section>
                {focus.shapValues &&
                  Object.keys(focus.shapValues).length > 0 && (
                    <Section
                      title="Signals that mattered most"
                      hint="Why this transaction scored the way it did."
                    >
                      <ShapBars shap={focus.shapValues} />
                    </Section>
                  )}
              </>
            )}
          </>
        )}
      </div>
    </aside>
  );
}
