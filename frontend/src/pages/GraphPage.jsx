import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
} from "react";
import { useParams, useNavigate, useSearchParams } from "react-router-dom";
import cytoscape from "cytoscape";
import {
  ChevronLeft,
  Loader2,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Download,
  AlertTriangle,
  HelpCircle,
  X,
  FileDown,
  ChevronUp,
  ChevronDown,
} from "lucide-react";
import { graphAPI } from "../utils/api";
import ExplainPanel from "../components/ExplainPanel";
import { useTheme } from "../utils/theme";
import { useCan } from "../utils/permissions";
import { saveBlob } from "../utils/api";
import {
  buildModel,
  toElements,
  lanes as laneList,
  detectPatterns,
  neighbourhood,
  fmtAmt,
  fmtUsd,
  fmtMoney,
  fmtTime,
  fmtDuration,
  flowLabel,
  curCode,
  shortId,
  trailRows,
  COL_W,
  LEVEL,
  graphPalette,
  graphColors,
} from "../utils/graphModel";

const MONO = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";

// Visual encoding (also explained in the legend):
//   node fill/border = highest risk level it touches   node size  = money moved through it
//   line width       = money moved                      double ring = origin account
//   violet dashed + diamond = accounts that link back to the origin (solid violet = in time order)
//   blue glow on a line      = the transaction being investigated
//   faded                    = out of time order: cannot carry this transaction's money
// Cytoscape draws on a canvas, so the stylesheet is built from the active theme's palette.
const makeStyle = (P) => [
  {
    selector: "node",
    style: {
      width: "data(size)",
      height: "data(size)",
      "background-color": P.Low.fill,
      "border-color": P.Low.line,
      "border-width": 2,
      label: "data(label)",
      color: P.label,
      "font-size": 12,
      "font-family": MONO,
      "text-valign": "bottom",
      "text-margin-y": 6,
      "text-background-color": P.canvas,
      "text-background-opacity": 0.85,
      "text-background-padding": 2,
      "text-background-shape": "roundrectangle",
      "min-zoomed-font-size": 7,
    },
  },
  ...["Low", "Medium", "High", "Critical"]
    .map((k) => [k, P[k]])
    .map(([k, v]) => ({
      selector: `node[level = "${k}"]`,
      style: { "background-color": v.fill, "border-color": v.line },
    })),
  {
    selector: "node[?loop]",
    style: {
      shape: "round-diamond",
      "border-color": P.loop,
      "border-width": 3,
    },
  },
  {
    selector: "node[?origin]",
    style: {
      shape: "ellipse",
      "border-style": "double",
      "border-width": 6,
      "border-color": P.origin,
      "underlay-color": P.origin,
      "underlay-opacity": 0.14,
      "underlay-padding": 10,
      "underlay-shape": "ellipse",
      "min-zoomed-font-size": 0,
    },
  },
  {
    selector: "edge",
    style: {
      width: "data(width)",
      "line-color": P.Low.line,
      "target-arrow-color": P.Low.line,
      "target-arrow-shape": "triangle",
      "arrow-scale": 0.9,
      "curve-style": "bezier",
      opacity: 0.75,
      label: "",
      color: P.edgeLabel,
      "font-size": 10,
      "text-rotation": "autorotate",
      "text-background-color": P.canvas,
      "text-background-opacity": 0.9,
      "text-background-padding": 2,
      "text-background-shape": "roundrectangle",
    },
  },
  ...["Medium", "High", "Critical"].map((k) => ({
    selector: `edge[level = "${k}"]`,
    style: { "line-color": P[k].line, "target-arrow-color": P[k].line },
  })),
  {
    selector: "edge[?loop]",
    style: {
      "line-color": P.loop,
      "target-arrow-color": P.loop,
      "line-style": "dashed",
    },
  },
  {
    selector: "edge[?timeLoop]",
    style: { "line-style": "solid", opacity: 0.95 },
  },
  {
    selector: "edge[?focus]",
    style: {
      "underlay-color": P.origin,
      "underlay-opacity": 0.35,
      "underlay-padding": 5,
      opacity: 1,
      label: "data(label)",
      "z-index": 10,
    },
  },
  { selector: "node[?stale]", style: { opacity: 0.5 } },
  { selector: "edge[?stale]", style: { opacity: 0.35, "line-style": "dotted" } },
  {
    selector: "edge[?self]",
    style: {
      "loop-direction": "-45deg",
      "loop-sweep": "-50deg",
      "control-point-step-size": 60,
      "text-rotation": "none",
      "text-margin-y": -12,
    },
  },
  { selector: "edge.labeled", style: { label: "data(label)" } },
  { selector: ".faded", style: { opacity: 0.1, "text-opacity": 0.1 } },
  { selector: "edge.hl", style: { opacity: 1, label: "data(label)" } },
  { selector: "node.hl", style: { opacity: 1, "min-zoomed-font-size": 0 } },
  {
    selector: ".sel",
    style: {
      "overlay-color": P.origin,
      "overlay-opacity": 0.22,
      "overlay-padding": 7,
    },
  },
  { selector: ".hidden", style: { display: "none" } },
];

function Segmented({ label, value, options, onChange }) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          aria-pressed={value === o.value}
          title={o.title}
          className={`px-2.5 py-1 text-xs rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400
            ${value === o.value ? "bg-slate-700 text-white font-medium shadow-sm" : "text-slate-400 hover:text-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

const PANEL_KEY = "dg.graph.panel.collapsed";

const IconBtn = ({ onClick, label, children }) => (
  <button
    onClick={onClick}
    aria-label={label}
    title={label}
    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
  >
    {children}
  </button>
);

function Legend({ open, setOpen }) {
  if (!open)
    return (
      <button
        onClick={() => setOpen(true)}
        className="absolute bottom-4 left-4 flex items-center gap-1.5 rounded-lg bg-slate-800/90 border border-slate-700 px-3 py-1.5 text-xs text-slate-300 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <HelpCircle className="w-3.5 h-3.5" /> How to read this
      </button>
    );
  const row = "flex items-center gap-3 text-xs text-slate-300";
  return (
    <div className="absolute bottom-4 left-4 w-64 rounded-xl bg-slate-900/95 border border-slate-700 p-3.5 space-y-2.5 shadow-xl">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-slate-100">How to read this</p>
        <button
          onClick={() => setOpen(false)}
          aria-label="Hide legend"
          className="text-slate-400 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
      <div className={row}>
        <span className="flex gap-1 w-14 flex-shrink-0">
          {["Low", "Medium", "High", "Critical"].map((k) => (
            <span
              key={k}
              className="w-2.5 h-2.5 rounded-full"
              style={{
                background: LEVEL[k].fill,
                border: `2px solid ${LEVEL[k].line}`,
              }}
            />
          ))}
        </span>
        Colour is the highest risk an account touches
      </div>
      <div className={row}>
        <span className="w-14 flex-shrink-0 flex items-end gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-slate-600" />
          <span className="w-4 h-4 rounded-full bg-slate-600" />
        </span>
        Bigger means more money moved
      </div>
      <div className={row}>
        <span className="w-14 flex-shrink-0 flex flex-col gap-1">
          <span className="h-px bg-slate-400" />
          <span className="h-[3px] bg-slate-400" />
        </span>
        Thicker line means more money
      </div>
      <div className={row}>
        <span className="w-14 flex-shrink-0">
          <span
            className="block w-4 h-4 rounded-full"
            style={{ border: `4px double ${graphColors.origin}` }}
          />
        </span>
        Origin account of this trail
      </div>
      <div className={row}>
        <span className="w-14 flex-shrink-0 flex items-center gap-1.5">
          <span
            className="w-3 h-3 rotate-45 rounded-sm"
            style={{ border: `2px solid ${graphColors.loop}` }}
          />
          <span
            className="w-5 border-t-2 border-dashed"
            style={{ borderColor: graphColors.loop }}
          />
        </span>
        Links back to the origin (solid = in time order)
      </div>
      <div className={row}>
        <span className="w-14 flex-shrink-0">
          <span
            className="block h-[3px] w-10 rounded"
            style={{
              background: graphColors.origin,
              boxShadow: `0 0 0 3px ${graphColors.origin}55`,
            }}
          />
        </span>
        The transaction being investigated
      </div>
      <div className={row}>
        <span className="w-14 flex-shrink-0">
          <span className="block w-10 border-t-2 border-dotted border-slate-500 opacity-60" />
        </span>
        Faded: not on this money's path (timing doesn't fit)
      </div>
      <p className="text-xs text-slate-500 leading-relaxed pt-2 border-t border-slate-800">
        Read left to right: who sent money in, the origin, then who received it.
        Sizes use USD values so different currencies compare fairly. Click
        anything to see why it matters.
      </p>
    </div>
  );
}

/**
 * Every transaction of the trail on one time axis (x = time, y = risk score). Makes the order of events
 * visible: what came in before the investigated transaction and what moved on after it.
 */
function Timeline({ model, open, setOpen, selected, followMoney, onSelect }) {
  const [hover, setHover] = useState(null);
  const W = 1000,
    H = 92,
    PADX = 16,
    TOP = 10,
    BOT = 22;
  const { from, to } = model.span;
  const range = Math.max(to - from, 60000);
  const x = (t) => PADX + ((t - from) / range) * (W - 2 * PADX);
  const y = (r) => TOP + (1 - Math.min(Math.max(r || 0, 0), 100) / 100) * (H - TOP - BOT);
  const ft = model.chrono.focusTime;
  const timed = model.chrono.available;
  const pts = model.txs
    .filter((t) => Number.isFinite(t.time))
    .filter((t) => !(followMoney && timed && !t.dir));
  const selFlow = selected?.kind === "flow" ? selected.id : null;
  const selNode = selected?.kind === "node" ? selected.id : null;
  const ticks = [from, from + range / 2, to];

  return (
    <div className="border-t border-slate-800 bg-slate-950/60">
      <button
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="w-full flex items-center justify-between px-4 py-1.5 text-xs text-slate-400 hover:text-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400"
      >
        <span>
          <b className="text-slate-200 font-semibold">Timeline</b> · each dot is
          a transaction (higher = riskier)
          {timed && " · blue line = investigated transfer · faded = not on the money's path"}
        </span>
        {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
      </button>
      {open && (
        <div className="relative px-2 pb-1">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-[92px]" preserveAspectRatio="none" role="img" aria-label="Transactions of this trail over time">
            {[0, 50, 100].map((r) => (
              <line key={r} x1={PADX} x2={W - PADX} y1={y(r)} y2={y(r)} stroke="var(--chart-grid, #1e293b)" strokeWidth="1" vectorEffect="non-scaling-stroke" />
            ))}
            {timed && Number.isFinite(ft) && (
              <>
                <rect x={x(ft)} y={TOP} width={Math.max(W - PADX - x(ft), 0)} height={H - TOP - BOT} fill={graphColors.origin} opacity="0.05" />
                <line x1={x(ft)} x2={x(ft)} y1={TOP - 4} y2={H - BOT + 4} stroke={graphColors.origin} strokeWidth="2" vectorEffect="non-scaling-stroke" />
              </>
            )}
            {pts.map((t) => {
              const key = `${t.source}>${t.target}`;
              const on = selFlow === key || (selNode && (t.source === selNode || t.target === selNode));
              const stale = timed && !t.dir;
              const st = LEVEL[t.riskLevel] || LEVEL.Low;
              return (
                <circle
                  key={t.id}
                  cx={x(t.time)}
                  cy={y(t.riskScore)}
                  r={t.dir === "focus" ? 6 : on ? 5 : 3.5}
                  fill={st.line}
                  stroke={t.dir === "focus" ? graphColors.origin : on ? "var(--fg)" : "none"}
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                  opacity={stale && !on ? 0.3 : 1}
                  style={{ cursor: "pointer" }}
                  onMouseEnter={(e) => setHover({ t, cx: e.clientX })}
                  onMouseLeave={() => setHover(null)}
                  onClick={() => onSelect(key)}
                />
              );
            })}
          </svg>
          <div className="flex justify-between px-2 -mt-4 text-[10px] text-slate-500 pointer-events-none">
            {ticks.map((t, i) => (
              <span key={i}>{fmtTime(t)}</span>
            ))}
          </div>
          {hover && (
            <div className="absolute bottom-full mb-1 left-1/2 -translate-x-1/2 rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 shadow-xl text-xs whitespace-nowrap pointer-events-none z-20">
              <p className="font-mono text-slate-100">{hover.t.id}</p>
              <p className="text-slate-300">
                {shortId(hover.t.source)} → {hover.t.source === hover.t.target ? "itself" : shortId(hover.t.target)} ·{" "}
                {fmtAmt(hover.t.amount)} {curCode(hover.t.currency)}
                {hover.t.convert ? ` → ${fmtAmt(hover.t.amountReceived)} ${curCode(hover.t.receivingCurrency)}` : ""}
              </p>
              <p className="text-slate-400">
                {fmtTime(hover.t.time)} · {hover.t.riskLevel} {Math.round(hover.t.riskScore || 0)}/100
                {timed && Number.isFinite(ft) && hover.t.dir !== "focus"
                  ? ` · ${fmtDuration(hover.t.time - ft)} ${hover.t.time >= ft ? "after" : "before"}`
                  : ""}
                {hover.t.dir === "focus" ? " · investigated transaction" : ""}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function GraphPage() {
  const [theme] = useTheme(); // re-render + restyle the canvas when the theme changes
  const { transactionId } = useParams();
  const [searchParams] = useSearchParams();
  const jobId = searchParams.get("jobId");
  const navigate = useNavigate();

  const [hops, setHops] = useState(3);
  const [direction, setDirection] = useState("both");
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState(null);
  const [selected, setSelected] = useState(null);
  const [activePattern, setActivePattern] = useState(null);
  const [showAmounts, setShowAmounts] = useState(null); // null = decide automatically from graph size
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  // "path" = only the transfers that can carry this money (default, easiest to read); "all" = every link
  const [view, setView] = useState("path");
  const [timelineOpen, setTimelineOpen] = useState(true);
  const canExport = useCan("data:export");
  const [legendOpen, setLegendOpen] = useState(true);
  // Right-hand details panel can be hidden to give the graph the full width (remembered per browser).
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) === "1";
    } catch {
      return false;
    }
  });
  const togglePanel = useCallback(() => setPanelCollapsed((c) => !c), []);
  const firstPanelRender = useRef(true);
  useEffect(() => {
    try {
      localStorage.setItem(PANEL_KEY, panelCollapsed ? "1" : "0");
    } catch {
      /* storage blocked — just don't remember */
    }
    if (firstPanelRender.current) {
      firstPanelRender.current = false;
      return;
    }
    // the canvas just got wider/narrower: re-measure and fit the trail into the new space
    const t = setTimeout(() => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.resize();
      cy.animate({ fit: { eles: cy.elements(), padding: 70 }, duration: 250 });
    }, 30);
    return () => clearTimeout(t);
  }, [panelCollapsed]);
  // "]" toggles the panel (the left sidebar uses "[")
  useEffect(() => {
    const onKey = (e) => {
      const el = e.target;
      const typing =
        el &&
        (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
      if (e.key === "]" && !typing && !e.ctrlKey && !e.metaKey && !e.altKey)
        togglePanel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [togglePanel]);
  // Clicking an account or flow on the graph shows its details, so open the panel for it.
  useEffect(() => {
    if (selected) setPanelCollapsed(false);
  }, [selected]);
  const [tip, setTip] = useState(null);

  const boxRef = useRef(null),
    cyRef = useRef(null),
    tipRef = useRef(null),
    laneRef = useRef(null);
  const modelRef = useRef(null),
    activeSet = useRef(null);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setSelected(null);
    setActivePattern(null);
    setNotice(null);
    graphAPI
      .getTransactionGraph(transactionId, hops, jobId, direction)
      .then((res) => alive && setData(res.data))
      .catch((err) => {
        if (!alive) return;
        setNotice(
          err.response?.data?.error || "The server could not be reached.",
        );
        setData(demoGraph(transactionId, hops));
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [transactionId, hops, direction, jobId]);

  const model = useMemo(() => (data ? buildModel(data) : null), [data]);
  const elements = useMemo(() => (model ? toElements(model) : []), [model]);
  const patterns = useMemo(() => (model ? detectPatterns(model) : []), [model]);
  const lanes = useMemo(() => (model ? laneList(model) : []), [model]);
  modelRef.current = model;

  // Fade everything except the given ids (null = show everything normally).
  const paint = useCallback((ids) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements().removeClass("faded hl");
      if (!ids) return;
      cy.elements().forEach((el) =>
        el.addClass(ids.has(el.id()) ? "hl" : "faded"),
      );
    });
  }, []);

  // Lane headings follow pan/zoom horizontally but stay pinned to the top, so they are always readable.
  // Zoomed out, the full headings would overlap: switch to short ones, or hide them when lanes are too close.
  const visibleCols = useRef(null);
  const syncLanes = useCallback(() => {
    const cy = cyRef.current,
      box = laneRef.current;
    if (!cy || !box) return;
    const x0 = cy.pan().x,
      z = cy.zoom();
    const gap = COL_W * z;
    box.childNodes.forEach((el) => {
      const col = Number(el.dataset.col);
      el.style.transform = `translateX(calc(${x0 + col * gap}px - 50%))`;
      const long = gap >= 190;
      if (el.children.length === 2) {
        el.children[0].style.display = long ? "" : "none";
        el.children[1].style.display = long ? "none" : "";
      }
      const shown = gap >= 56 && (!visibleCols.current || visibleCols.current.has(col));
      el.style.opacity = shown ? "1" : "0";
    });
  }, []);

  useEffect(() => {
    cyRef.current?.style(makeStyle(graphPalette(theme)));
  }, [theme]);

  // Create the Cytoscape instance once.
  useEffect(() => {
    const cy = cytoscape({
      container: boxRef.current,
      style: makeStyle(graphPalette()),
      minZoom: 0.15,
      maxZoom: 2.5,
      wheelSensitivity: 0.25,
      boxSelectionEnabled: false,
    });
    cyRef.current = cy;
    const place = (e) => {
      if (tipRef.current && e.originalEvent) {
        tipRef.current.style.left = `${e.originalEvent.clientX + 14}px`;
        tipRef.current.style.top = `${e.originalEvent.clientY + 14}px`;
      }
    };
    cy.on("tap", "node", (e) => {
      setActivePattern(null);
      setSelected({ kind: "node", id: e.target.id() });
    });
    cy.on("tap", "edge", (e) => {
      setActivePattern(null);
      setSelected({ kind: "flow", id: e.target.id() });
    });
    cy.on("tap", (e) => {
      if (e.target === cy) {
        setSelected(null);
        setActivePattern(null);
      }
    });
    cy.on("mouseover", "node", (e) => {
      const n = e.target;
      paint(new Set(n.closedNeighborhood().map((x) => x.id())));
      const m = modelRef.current?.nodes.get(n.id());
      if (m) {
        place(e);
        setTip([
          `${m.id}${m.bank ? `  ·  bank ${m.bank}` : ""}`,
          `${m.level} risk, highest ${Math.round(m.maxRisk)}/100${m.flagged ? `, ${m.flagged} flagged` : ""}`,
          `Sent ${fmtMoney(m.sentByCur, m.sentUsd)}`,
          `Received ${fmtMoney(m.recvByCur, m.recvUsd)}`,
          ...(Number.isFinite(m.first)
            ? [`Active ${fmtTime(m.first)}${m.last > m.first ? ` → ${fmtTime(m.last)}` : ""}`]
            : []),
          ...(modelRef.current.chrono.available && !m.inTime
            ? ["Not on this money's path: its transfers happen at the wrong time to carry it"]
            : []),
        ]);
      }
    });
    cy.on("mouseover", "edge", (e) => {
      const ed = e.target;
      paint(new Set([ed.id(), ed.source().id(), ed.target().id()]));
      const f = modelRef.current?.flows.get(ed.id());
      if (f) {
        place(e);
        setTip([
          f.focus
            ? "The transaction being investigated"
            : f.self
              ? "Account paying itself"
              : `${shortId(f.source)} → ${shortId(f.target)}`,
          `${f.count} ${f.count === 1 ? "transaction" : "transactions"}: ${flowLabel(f).replace(/^×\d+\s+/, "")}${Object.keys(f.byCur).length === 1 && f.currencies.has("US Dollar") ? "" : `  (${fmtUsd(f.totalUsd)})`}`,
          `Highest risk ${Math.round(f.maxRisk)}/100${f.flagged ? `, ${f.flagged} flagged` : ""}`,
          ...(f.converts ? [`${f.converts} with currency conversion`] : []),
          ...(Number.isFinite(f.first)
            ? [f.last > f.first ? `${fmtTime(f.first)} → ${fmtTime(f.last)}` : fmtTime(f.first)]
            : []),
          ...(modelRef.current.chrono.available && !f.inTime && f.txs[0]?.why
            ? [`Not on this money's path — ${f.txs[0].why.charAt(0).toLowerCase()}${f.txs[0].why.slice(1)}`]
            : []),
        ]);
      }
    });
    cy.on("mouseout", "node, edge", () => {
      paint(activeSet.current);
      setTip(null);
    });
    cy.on("mousemove", "node, edge", place);
    cy.on("render", syncLanes);
    const ro = new ResizeObserver(() => cy.resize());
    ro.observe(boxRef.current);
    return () => {
      ro.disconnect();
      cy.destroy();
      cyRef.current = null;
    };
  }, [paint, syncLanes]);

  // New data: swap elements, keep the pre-computed lane positions, frame the result.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    setTip(null); // the element under the cursor is about to be replaced, so its mouseout will never fire
    cy.batch(() => {
      cy.elements().remove();
      cy.add(elements);
    });
    cy.layout({ name: "preset" }).run();
    cy.fit(undefined, 70);
    if (cy.zoom() > 1.25) {
      cy.zoom(1.25);
      cy.center();
    }
    visibleCols.current = null;
    syncLanes();
  }, [elements, syncLanes]);

  // Selection / evidence highlighting.
  useEffect(() => {
    const cy = cyRef.current;
    if (!cy || !model) return;
    let set = null;
    if (activePattern) {
      const p = patterns.find((x) => x.id === activePattern);
      if (p) set = new Set([...p.nodes, ...p.flows]);
    } else if (selected) {
      const nb = neighbourhood(model, selected);
      if (nb) set = new Set([...nb.nodes, ...nb.flows]);
    }
    activeSet.current = set;
    paint(set);
    if (activePattern && set && set.size > 1) {
      const eles = cy.elements().filter((el) => set.has(el.id()));
      if (eles.length)
        cy.animate({ fit: { eles, padding: 130 }, duration: 350 });
    }
    cy.elements().removeClass("sel");
    if (selected) cy.getElementById(selected.id).addClass("sel");
  }, [model, patterns, selected, activePattern, elements, paint]);

  // On busy graphs the legend would cover nodes, so start it collapsed (once).
  const legendSeen = useRef(false);
  useEffect(() => {
    if (model && !legendSeen.current) {
      legendSeen.current = true;
      if (model.nodes.size > 12) setLegendOpen(false);
    }
  }, [model]);

  const timedView = !!model?.chrono.available && model.txs.some((t) => t.dir);
  const followMoney = timedView && view === "path";
  const visibleFlowCount = model
    ? followMoney
      ? [...model.flows.values()].filter((f) => f.inTime).length
      : model.flows.size
    : 0;
  const amountsOn = showAmounts ?? visibleFlowCount <= 24;
  useEffect(() => {
    cyRef.current?.edges().toggleClass("labeled", amountsOn);
  }, [amountsOn, elements]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    setTip(null);
    cy.batch(() => {
      cy.elements().removeClass("hidden");
      if (!flaggedOnly && !followMoney) return;
      cy.edges().forEach((e) => {
        if (
          (flaggedOnly && !(e.data("flagged") || e.data("loop") || e.data("focus"))) ||
          (followMoney && e.data("stale"))
        )
          e.addClass("hidden");
      });
      // an account stays if it is the origin or still has a visible line
      cy.nodes().forEach((n) => {
        if (n.data("origin")) return;
        if (flaggedOnly && !followMoney && (n.data("flagged") || n.data("loop"))) return;
        if (n.connectedEdges().not(".hidden").length === 0) n.addClass("hidden");
      });
    });
    const shown = cy.elements().not(".hidden");
    visibleCols.current = new Set(
      shown.nodes().map((n) => Math.round(n.position("x") / COL_W)),
    );
    cy.stop();
    cy.animate({
      fit: { eles: shown, padding: 90 },
      duration: 300,
      complete: () => {
        // a 2-account path would otherwise be blown up to giant size
        if (cy.zoom() > 1.3) {
          cy.zoom(1.3);
          cy.center(shown);
        }
        syncLanes();
      },
    });
    syncLanes();
  }, [flaggedOnly, followMoney, elements, syncLanes]);

  const clearFinding = (id) => {
    setSelected(null);
    setActivePattern(id);
    if (!id)
      cyRef.current?.animate({
        fit: { eles: cyRef.current.elements(), padding: 70 },
        duration: 300,
      });
  };
  const zoomBy = (f) => {
    const cy = cyRef.current;
    if (cy)
      cy.zoom({
        level: cy.zoom() * f,
        renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 },
      });
  };
  const exportPng = () => {
    const cy = cyRef.current;
    if (!cy) return;
    const a = document.createElement("a");
    a.href = cy.png({ full: true, scale: 2, bg: graphPalette().canvas });
    a.download = `deepguard-trail-${transactionId}.png`;
    a.click();
  };

  const exportCsv = () => {
    if (!model) return;
    const rows = trailRows(model);
    const cols = Object.keys(rows[0] || { transactionId: "" });
    const cell = (v) => {
      let x = v == null ? "" : String(v);
      if (/^[=+\-@\t\r]/.test(x) && Number.isNaN(Number(x))) x = `'${x}`; // formula injection
      return /[",\n\r]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x;
    };
    const csv = [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
    saveBlob(new Blob([csv], { type: "text/csv" }), `deepguard-trail-${transactionId}.csv`);
  };

  const reach = model
    ? Math.max(0, ...[...model.nodes.values()].map((n) => Math.abs(n.col)))
    : 0;
  const trailEnds = model && data && !model.truncated && data.depth > reach;
  const flaggedCount = model ? model.txs.filter((t) => t.isFraud).length : 0;
  const timed = !!model?.chrono.available;
  const inTimeTx = model ? model.txs.filter((t) => t.dir) : [];
  // value carried onward in time order (the investigated transfer + what moved on after it)
  const onwardUsd = model
    ? model.txs
        .filter((t) => (t.dir === "focus" || t.dir === "after") && t.source !== t.target)
        .reduce((s, t) => s + t.usd, 0)
    : 0;
  const dirText = {
    both: "in both directions",
    in: "back towards the senders",
    out: "forward to the receivers",
  }[direction];

  return (
    <div className="flex flex-col h-full">
      <header className="px-4 sm:px-6 py-3 border-b border-slate-800/80 bg-slate-950/40 flex items-center justify-between gap-4 flex-wrap">
        <div className="flex items-center gap-3 min-w-0">
          <IconBtn onClick={() => navigate(-1)} label="Go back">
            <ChevronLeft className="w-4 h-4" />
          </IconBtn>
          <div className="min-w-0">
            <h1 className="font-bold text-white text-base tracking-tight">
              Money trail
            </h1>
            <p className="text-xs text-slate-400 font-mono truncate">
              {transactionId}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          <Segmented
            label="Direction"
            value={direction}
            onChange={setDirection}
            options={[
              {
                value: "in",
                label: "Money in",
                title: "Follow who sent money to the origin account",
              },
              {
                value: "both",
                label: "Both ways",
                title: "Follow money in and out",
              },
              {
                value: "out",
                label: "Money out",
                title: "Follow where the origin account sent money",
              },
            ]}
          />
          <div className="flex items-center gap-2">
            <span
              className="text-xs text-slate-400"
              title="How many transfers away from the origin account to follow"
            >
              Hops
            </span>
            <Segmented
              label="Hops"
              value={hops}
              onChange={setHops}
              options={[1, 2, 3, 4, 5].map((n) => ({
                value: n,
                label: String(n),
              }))}
            />
          </div>
          <button
            onClick={() => setShowAmounts(!amountsOn)}
            aria-pressed={amountsOn}
            className={`px-2.5 py-1.5 text-xs rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${amountsOn ? "bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40 font-medium" : "bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"}`}
          >
            Amounts
          </button>
          {timedView && (
            <Segmented
              label="What to show"
              value={view}
              onChange={setView}
              options={[
                {
                  value: "path",
                  label: "Money path",
                  title: "Only the transfers that can carry this transaction's money: what funded it just before, and where it went after",
                },
                {
                  value: "all",
                  label: "All links",
                  title: "Every transfer between these accounts; the ones that cannot carry this money are faded",
                },
              ]}
            />
          )}
          <button
            onClick={() => setFlaggedOnly((v) => !v)}
            aria-pressed={flaggedOnly}
            className={`px-2.5 py-1.5 text-xs rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${flaggedOnly ? "bg-sky-500/15 text-sky-200 ring-1 ring-sky-500/40 font-medium" : "bg-slate-900 border border-slate-800 text-slate-300 hover:text-white"}`}
          >
            Flagged only
          </button>
          <div className="flex items-center gap-1">
            <IconBtn onClick={() => zoomBy(1.25)} label="Zoom in">
              <ZoomIn className="w-3.5 h-3.5" />
            </IconBtn>
            <IconBtn onClick={() => zoomBy(0.8)} label="Zoom out">
              <ZoomOut className="w-3.5 h-3.5" />
            </IconBtn>
            <IconBtn
              onClick={() => cyRef.current?.fit(undefined, 70)}
              label="Fit to screen"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </IconBtn>
            <IconBtn onClick={exportPng} label="Download as image">
              <Download className="w-3.5 h-3.5" />
            </IconBtn>
            {canExport && (
              <IconBtn onClick={exportCsv} label="Download trail transactions (CSV)">
                <FileDown className="w-3.5 h-3.5" />
              </IconBtn>
            )}
          </div>
        </div>
      </header>

      {model && (
        <div className="px-4 py-2 border-b border-slate-800 flex items-center gap-x-6 gap-y-1 flex-wrap text-xs text-slate-400">
          <span>
            <b className="text-slate-100 tabular-nums">{model.nodes.size}</b>{" "}
            {model.nodes.size === 1 ? "account" : "accounts"}
          </span>
          <span>
            <b className="text-slate-100 tabular-nums">{model.txs.length}</b>{" "}
            {model.txs.length === 1 ? "transaction" : "transactions"} in{" "}
            <b className="text-slate-100 tabular-nums">{model.flows.size}</b>{" "}
            {model.flows.size === 1 ? "flow" : "flows"}
          </span>
          <span>
            <b
              className="tabular-nums"
              style={{
                color: flaggedCount ? LEVEL.Critical.text : "var(--fg)",
              }}
            >
              {flaggedCount}
            </b>{" "}
            flagged
          </span>
          {timed && onwardUsd > 0 && (
            <span title="USD estimate (dataset exchange rates) of the investigated transfer plus the transfers that moved money on after it. Self-transfers excluded.">
              <b className="text-slate-100 tabular-nums">{fmtUsd(onwardUsd)}</b>{" "}
              followed onward
            </span>
          )}
          {model.currencies.size > 1 && (
            <span>
              <b className="text-slate-100 tabular-nums">{model.currencies.size}</b>{" "}
              currencies ({[...model.currencies].map(curCode).join(", ")})
            </span>
          )}
          {model.span && model.span.to > model.span.from && (
            <span>
              over <b className="text-slate-100">{fmtDuration(model.span.to - model.span.from)}</b>
            </span>
          )}
          {timed && (
            <span title="Transfers that could carry this transaction's money: funding it before, or moving it on after">
              <b className="text-slate-100 tabular-nums">{inTimeTx.length}</b> of{" "}
              {model.txs.length} on the money's path
              {followMoney && model.txs.length > inTimeTx.length && (
                <button
                  onClick={() => setView("all")}
                  className="ml-1.5 text-sky-300 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 rounded"
                >
                  show all
                </button>
              )}
            </span>
          )}
          <span>
            Following up to {hops} {hops === 1 ? "transfer" : "transfers"} from
            the origin {dirText}.
            {trailEnds &&
              (reach === 0
                ? " No other accounts are connected, so changing the depth will not change this graph."
                : ` This trail ends after ${reach} ${reach === 1 ? "hop" : "hops"}, so a larger depth adds nothing.`)}
            {model.truncated &&
              ` Showing the ${model.txs.length} nearest and riskiest of ${model.totalTransactions} transactions.`}
          </span>
        </div>
      )}
      {notice && (
        <div
          role="status"
          className="px-4 py-2 bg-amber-500/10 border-b border-amber-500/30 text-xs text-amber-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" /> Showing
          example data, not your results. {notice}
        </div>
      )}

      <div className="flex-1 flex min-h-0">
        <div className="flex-1 flex flex-col min-w-0">
        <div
          className="flex-1 relative min-w-0"
          style={{
            background: graphPalette(theme).canvas,
            backgroundImage: `radial-gradient(${graphPalette(theme).dots} 1px, transparent 1px)`,
            backgroundSize: "24px 24px",
          }}
        >
          <div ref={boxRef} className="absolute inset-0" />
          <div
            ref={laneRef}
            className="absolute inset-x-0 top-0 h-9 pointer-events-none overflow-hidden"
            aria-hidden="true"
          >
            {lanes.map((l) => (
              <span
                key={l.col}
                data-col={l.col}
                className="absolute top-2 left-0 whitespace-nowrap rounded-md bg-slate-900/80 px-2.5 py-1 text-xs text-slate-300"
              >
                <span>{l.label}</span>
                <span style={{ display: "none" }}>
                  {l.col === 0 ? "Origin" : l.col < 0 ? `In ${-l.col}` : `Out ${l.col}`}
                </span>
              </span>
            ))}
          </div>
          {loading && (
            <div
              className="absolute inset-0 flex items-center justify-center bg-slate-950/50"
              role="status"
            >
              <div className="text-center">
                <Loader2 className="w-8 h-8 text-sky-400 animate-spin mx-auto mb-2" />
                <p className="text-slate-300 text-sm">
                  Tracing the money trail…
                </p>
              </div>
            </div>
          )}
          <div
            ref={tipRef}
            className="fixed z-50 pointer-events-none rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 shadow-xl"
            style={{ maxWidth: 260, display: tip ? "block" : "none" }}
          >
            {tip?.map((l, i) => (
              <p
                key={i}
                className={`text-xs ${i === 0 ? "font-mono font-semibold text-slate-100" : "text-slate-300 mt-0.5"}`}
              >
                {l}
              </p>
            ))}
          </div>
          <Legend open={legendOpen} setOpen={setLegendOpen} />
        </div>
        {model && model.span && (
          <Timeline
            model={model}
            open={timelineOpen}
            setOpen={setTimelineOpen}
            selected={selected}
            followMoney={followMoney}
            onSelect={(id) => {
              setActivePattern(null);
              setSelected({ kind: "flow", id });
            }}
          />
        )}
        </div>

        {model && (
          <ExplainPanel
            model={model}
            focus={data.focus}
            patterns={patterns}
            selected={selected}
            onSelect={setSelected}
            onClear={() => setSelected(null)}
            activePattern={activePattern}
            onPattern={clearFinding}
            collapsed={panelCollapsed}
            onToggle={togglePanel}
            jobId={notice ? null : jobId || data.focus?.jobId}
          />
        )}
      </div>
    </div>
  );
}

// Example trail shown only when the API is unreachable (clearly labelled in the page).
function demoGraph(txId, hops) {
  const A = "8001A2C40",
    B = "8003B7E10",
    C = "8009D4F20";
  const t = (
    id,
    s,
    r,
    amount,
    riskScore,
    riskLevel,
    format = "Wire",
    fraudCategory = "Clean",
    min = 0,
    hop = 1,
  ) => ({
    id,
    source: s,
    target: r,
    amount,
    riskScore,
    riskLevel,
    isFraud: riskScore >= 70,
    format,
    currency: "US Dollar",
    fraudCategory,
    fromBank: "First Bank",
    toBank: "Metro Bank",
    timestamp: new Date(Date.UTC(2022, 8, 1, 10, min)).toISOString(),
    hop,
  });
  const edges = [
    t(txId, A, B, 120000, 92, "Critical", "Wire", "Circular Transaction", 0, 0),
    t("d2", B, C, 115000, 85, "Critical", "Wire", "Suspicious Layering", 12, 2),
    t(
      "d3",
      C,
      A,
      110000,
      90,
      "Critical",
      "Bitcoin",
      "Cryptocurrency Laundering",
      25,
      3,
    ),
    t("d4", A, A, 5000, 62, "Medium", "Cheque", "Unusual Transfer Volume", 31),
    t("d5", A, A, 5000, 64, "Medium", "Cheque", "Unusual Transfer Volume", 33),
    ...["D", "E", "F", "G"].map((x, i) =>
      t(
        `d${6 + i}`,
        A,
        `800${x}5C0${i}1`,
        8000 * (i + 1),
        18 + i * 4,
        "Low",
        "ACH",
        "Clean",
        40 + i,
      ),
    ),
    t("d10", "H0007F3A1", A, 30000, 22, "Low", "ACH", "Clean", 3),
  ];
  return {
    originAccount: A,
    originBank: "First Bank",
    depth: hops,
    direction: "both",
    totalTransactions: edges.length,
    truncated: false,
    edges,
    focus: {
      transactionId: txId,
      account: A,
      toAccount: B,
      amountPaid: 120000,
      paymentCurrency: "US Dollar",
      paymentFormat: "Wire",
      timestamp: edges[0].timestamp,
      riskScore: 92,
      riskLevel: "Critical",
      fraudCategory: "Circular Transaction",
      isolationForestScore: 81,
      autoencoderScore: 88,
      gnnScore: null,
      shapValues: {
        Log_Amount_Paid: 0.31,
        S_passthru: 0.18,
        Is_Round_Amount: 0.12,
        S_uniq_recv: 0.09,
        Is_Cross_Bank: 0.06,
        R_out_in_ratio: 0.05,
      },
    },
  };
}
