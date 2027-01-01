// Pure helpers behind the network-graph page. No React and no Cytoscape in here, so the
// logic can be tested on its own: API response -> model -> elements + plain-language evidence.

// Colours for the money-trail graph, one palette per theme. The graph is drawn on a canvas (Cytoscape), which
// can't read CSS variables, so the current theme is looked up when a colour is needed.
const PALETTE = {
  dark: {
    origin: "#38bdf8",
    loop: "#a78bfa",
    canvas: "#0a0d14",
    dots: "#18233a",
    label: "#cbd5e1",
    edgeLabel: "#e2e8f0",
    Low: { fill: "#1b2535", line: "#5b6b84", text: "#94a3b8" },
    Medium: { fill: "#3a2f12", line: "#e0b04a", text: "#e8c06a" },
    High: { fill: "#3f2110", line: "#f0803c", text: "#f59a62" },
    Critical: { fill: "#47141a", line: "#ef4f55", text: "#f87177" },
  },
  light: {
    origin: "#0b62c4",
    loop: "#7c3aed",
    canvas: "#fbfbfc",
    dots: "#dfe3e8",
    label: "#344054",
    edgeLabel: "#1d2939",
    Low: { fill: "#f2f4f7", line: "#98a2b3", text: "#475467" },
    Medium: { fill: "#fef6e0", line: "#d4a12a", text: "#a16207" },
    High: { fill: "#fff0e6", line: "#e8590c", text: "#c2410c" },
    Critical: { fill: "#fef0ef", line: "#d92d20", text: "#b42318" },
  },
};
export const currentTheme = () =>
  typeof document !== "undefined" &&
  document.documentElement.classList.contains("light")
    ? "light"
    : "dark";
export const graphPalette = (theme = currentTheme()) =>
  PALETTE[theme] || PALETTE.dark;

// ORIGIN_COLOR / LOOP_COLOR / LEVEL keep their old names but now follow the active theme.
export const graphColors = {
  get origin() {
    return graphPalette().origin;
  },
  get loop() {
    return graphPalette().loop;
  },
};
// One ramp for risk everywhere (nodes, edges, badges, bars) so colour always means the same thing.
export const LEVEL = {
  get Low() {
    return graphPalette().Low;
  },
  get Medium() {
    return graphPalette().Medium;
  },
  get High() {
    return graphPalette().High;
  },
  get Critical() {
    return graphPalette().Critical;
  },
};
export const levelStyle = (l) => LEVEL[l] || LEVEL.Low;

// ── Money ───────────────────────────────────────────────────────────────────
// One trail often mixes currencies (Rupee, US Dollar, Euro …). Adding or comparing raw amounts across
// currencies is meaningless (186M Rupee is ~2.5M USD), so every amount also gets a USD value.
// The rates are the ones the IBM-AML dataset itself uses: measured from its USD → X conversions
// (they are near-constant in the data). They are only used to compare and size things.
const USD_PER_UNIT = {
  "US Dollar": 1,
  Euro: 1.1718,
  "UK Pound": 1.2917,
  "Swiss Franc": 1.0929,
  "Canadian Dollar": 0.758,
  "Australian Dollar": 0.7078,
  Yuan: 0.14931,
  Yen: 0.009488,
  Rupee: 0.013616,
  Ruble: 0.012853,
  "Mexican Peso": 0.047297,
  "Brazil Real": 0.1771,
  "Saudi Riyal": 0.26659,
  Shekel: 0.29612,
  Bitcoin: 11639,
};
const CODE = {
  "US Dollar": "USD",
  Euro: "EUR",
  "UK Pound": "GBP",
  "Swiss Franc": "CHF",
  "Canadian Dollar": "CAD",
  "Australian Dollar": "AUD",
  Yuan: "CNY",
  Yen: "JPY",
  Rupee: "INR",
  Ruble: "RUB",
  "Mexican Peso": "MXN",
  "Brazil Real": "BRL",
  "Saudi Riyal": "SAR",
  Shekel: "ILS",
  Bitcoin: "BTC",
};
// the 15 training currencies are stored by name ("US Dollar"), every other currency by its ISO code ("PKR")
export const curCode = (c) => CODE[c] || (/^[A-Z0-9]{2,8}$/.test(c || "") ? c : c ? String(c).slice(0, 3).toUpperCase() : "");
/**
 * USD value of an amount, or null when the currency is unknown. `usd` is the value the server stored at the
 * organization's rate when the file was analysed; the fixed table is only for older rows without one.
 */
export const toUsd = (amount, currency, usd) => {
  if (Number.isFinite(usd)) return usd;
  const r = USD_PER_UNIT[currency || "US Dollar"];
  return r == null ? null : (Number(amount) || 0) * r;
};

export function fmtAmt(n) {
  n = Number(n) || 0;
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}K`;
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}
export const fmtUsd = (n) => `≈ $${fmtAmt(n)}`;
/** "13.7K USD" for one currency, "≈ $2.4M (3 currencies)" for several. */
export function fmtMoney(byCur, usd) {
  const cs = Object.keys(byCur || {});
  if (cs.length === 1) return `${fmtAmt(byCur[cs[0]])} ${curCode(cs[0])}`;
  if (!cs.length) return "0";
  return `${fmtUsd(usd)} (${cs.length} currencies)`;
}

export function fmtTime(t) {
  const d = new Date(t);
  return isNaN(d)
    ? ""
    : d.toLocaleString(undefined, {
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });
}
/** 76 → "1 h 16 min", 2 days etc. */
export function fmtDuration(ms) {
  const m = Math.round(Math.abs(ms) / 60000);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60),
    rm = m % 60;
  if (h < 48) return rm && h < 10 ? `${h} h ${rm} min` : `${h} h`;
  return `${Math.round(h / 24)} days`;
}

export const shortId = (id) =>
  id && id.length > 12 ? `${id.slice(0, 5)}…${id.slice(-4)}` : id;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
const add = (obj, k, v) => {
  if (k) obj[k] = (obj[k] || 0) + v;
};
const pctOf = (a, b) => (b > 0 ? Math.round((a / b) * 100) : 0);

function bfs(adj, start) {
  const dist = new Map([[start, 0]]);
  const parent = new Map();
  const queue = [start];
  while (queue.length) {
    const u = queue.shift();
    for (const v of adj.get(u) || []) {
      if (!dist.has(v)) {
        dist.set(v, dist.get(u) + 1);
        parent.set(v, u);
        queue.push(v);
      }
    }
  }
  return { dist, parent };
}

/**
 * Time order. A link on the graph only means two accounts traded at SOME point; the money from the
 * focus transaction can only have moved on through transfers made AFTER it arrived, and can only
 * have come from transfers made BEFORE it left. Marks each transaction:
 *   t.dir = "focus" | "after" (could carry this money onward) | "before" (could have funded it) | null
 * and returns a time-ordered round trip back to the origin, if there is one.
 */
function chronology(txs, origin, focus) {
  const ft = focus ? new Date(focus.timestamp).getTime() : NaN;
  if (!Number.isFinite(ft)) return { available: false, timeLoop: null };
  const byTime = txs
    .filter((t) => Number.isFinite(t.time))
    .sort((a, b) => a.time - b.time);
  const focusTx = txs.find((t) => t.id === focus.transactionId);
  if (focusTx) focusTx.dir = "focus";

  // Forward: the earliest moment each account can hold the traced money. Once the money has left the
  // origin, the origin's later payments are its OTHER money — so tracing starts at the receiver
  // (unless it was a self-transfer, or the transaction itself is missing from the trail).
  const holds = new Map();
  const via = new Map(); // account -> transaction that first brought the money there
  if (focusTx && focusTx.target !== origin) {
    holds.set(focusTx.target, ft);
    via.set(focusTx.target, focusTx);
  } else holds.set(origin, ft);
  let timeLoop = null;
  for (let pass = 0; pass < 2; pass++) {
    // two passes settle same-minute transfers listed in either order
    for (const t of byTime) {
      if (t === focusTx) continue;
      const since = holds.get(t.source);
      if (since === undefined || t.time < since) continue;
      if (!t.dir) t.dir = "after";
      if (t.source === t.target) continue;
      if (t.target === origin) {
        if (!timeLoop || t.time < timeLoop.time) timeLoop = t;
        continue;
      }
      if (!holds.has(t.target) || holds.get(t.target) > t.time) {
        holds.set(t.target, t.time);
        via.set(t.target, t);
      }
    }
  }
  // Backward: the latest moment each account must already have had the money.
  const needs = new Map([[origin, ft]]);
  for (let pass = 0; pass < 2; pass++) {
    for (let i = byTime.length - 1; i >= 0; i--) {
      const t = byTime[i];
      if (t === focusTx || t.dir) continue;
      const by = needs.get(t.target);
      if (by === undefined || t.time > by) continue;
      t.dir = "before";
      if (t.source !== t.target && (needs.get(t.source) ?? -Infinity) < t.time)
        needs.set(t.source, t.time);
    }
  }

  // Plain-language reason for every transfer that cannot carry this money.
  for (const t of txs) {
    if (t.dir || !Number.isFinite(t.time)) continue;
    const gap = fmtDuration(t.time - ft);
    t.why =
      t.time < ft
        ? `Happened ${gap} before the investigated transfer, and does not lead into it`
        : t.source === origin
          ? `One of the origin's other payments (${gap} later) — this money had already left`
          : `Happened ${gap} after the investigated transfer, but this money never reached the sender`;
  }

  let loop = null;
  if (timeLoop) {
    const chain = [timeLoop];
    let x = timeLoop.source;
    for (let guard = 0; x !== origin && guard < 50; guard++) {
      const p = via.get(x);
      if (!p) break;
      chain.unshift(p);
      x = p.source;
    }
    if (x === origin)
      loop = {
        accounts: [origin, ...chain.map((t) => t.target)],
        txs: chain,
        took: timeLoop.time - ft,
      };
  }
  return { available: true, timeLoop: loop, focusTx, focusTime: ft };
}

/** API response -> accounts, aggregated flows (one per sender->receiver pair), lane columns, time order. */
export function buildModel(data) {
  const origin = data.originAccount;
  const focus = data.focus || null;
  const txs = (data.edges || [])
    .filter((e) => e.source && e.target)
    .map((e) => {
      const time = new Date(e.timestamp).getTime();
      const usd = toUsd(e.amount, e.currency, e.amountUsd);
      return {
        ...e,
        time: Number.isFinite(time) ? time : NaN,
        usd: usd ?? 0,
        convert:
          !!e.receivingCurrency &&
          !!e.currency &&
          e.receivingCurrency !== e.currency,
        dir: null,
      };
    });
  const chrono = chronology(txs, origin, focus);

  const nodes = new Map();
  const flows = new Map();
  const node = (id, bank) => {
    if (!nodes.has(id)) {
      nodes.set(id, {
        id,
        bank: bank || "",
        banks: new Set(),
        sent: 0,
        received: 0,
        sentUsd: 0,
        recvUsd: 0,
        sentByCur: {},
        recvByCur: {},
        maxRisk: 0,
        level: "Low",
        flagged: 0,
        selfCount: 0,
        col: 0,
        loopsBack: false,
        first: Infinity,
        last: -Infinity,
        inTime: false,
      });
    }
    const n = nodes.get(id);
    if (bank) {
      if (!n.bank) n.bank = bank;
      n.banks.add(bank);
    }
    return n;
  };
  node(origin, data.originBank);

  const currencies = new Set();
  for (const t of txs) {
    const key = `${t.source}>${t.target}`;
    let f = flows.get(key);
    if (!f) {
      f = {
        id: key,
        source: t.source,
        target: t.target,
        self: t.source === t.target,
        txs: [],
        count: 0,
        total: 0,
        totalUsd: 0,
        byCur: {},
        maxRisk: 0,
        level: "Low",
        flagged: 0,
        formats: new Set(),
        currencies: new Set(),
        converts: 0,
        loop: false,
        timeLoop: false,
        focus: false,
        inTime: false,
        first: Infinity,
        last: -Infinity,
      };
      flows.set(key, f);
    }
    const amt = Number(t.amount) || 0;
    f.txs.push(t);
    f.count++;
    f.total += amt;
    f.totalUsd += t.usd;
    add(f.byCur, t.currency, amt);
    if ((t.riskScore || 0) >= f.maxRisk) {
      f.maxRisk = t.riskScore || 0;
      f.level = t.riskLevel || "Low";
    }
    if (t.isFraud) f.flagged++;
    if (t.format) f.formats.add(t.format);
    if (t.convert) f.converts++;
    if (t.dir === "focus") f.focus = true;
    if (t.dir) f.inTime = true;
    if (Number.isFinite(t.time)) {
      f.first = Math.min(f.first, t.time);
      f.last = Math.max(f.last, t.time);
    }
    if (t.currency) {
      f.currencies.add(t.currency);
      currencies.add(t.currency);
    }

    const s = node(t.source, t.fromBank),
      r = node(t.target, t.toBank);
    s.sent++;
    s.sentUsd += t.usd;
    add(s.sentByCur, t.currency, amt);
    r.received++;
    const recvCur = t.receivingCurrency || t.currency;
    const recvAmt = t.receivingCurrency ? Number(t.amountReceived) || 0 : amt;
    r.recvUsd += toUsd(recvAmt, recvCur, t.receivingCurrency ? t.amountReceivedUsd : t.amountUsd) ?? t.usd;
    add(r.recvByCur, recvCur, recvAmt);
    if (s === r) s.selfCount++;
    for (const n of s === r ? [s] : [s, r]) {
      if ((t.riskScore || 0) >= n.maxRisk) {
        n.maxRisk = t.riskScore || 0;
        n.level = t.riskLevel || "Low";
      }
      if (t.isFraud) n.flagged++;
      if (t.dir) n.inTime = true;
      if (Number.isFinite(t.time)) {
        n.first = Math.min(n.first, t.time);
        n.last = Math.max(n.last, t.time);
      }
    }
  }
  const originNode = nodes.get(origin);
  if (originNode) originNode.inTime = true;

  // Lanes: how many transfers away from the origin, and on which side.
  const out = new Map(),
    inn = new Map();
  const link = (m, a, b) => {
    if (!m.has(a)) m.set(a, new Set());
    m.get(a).add(b);
  };
  for (const f of flows.values())
    if (!f.self) {
      link(out, f.source, f.target);
      link(inn, f.target, f.source);
    }
  const down = bfs(out, origin),
    up = bfs(inn, origin);

  for (const n of nodes.values()) {
    const o = down.dist.get(n.id),
      i = up.dist.get(n.id);
    if (n.id === origin) n.col = 0;
    else if (o !== undefined && (i === undefined || o <= i)) n.col = o;
    else if (i !== undefined) n.col = -i;
    else n.col = 1;
    // Reachable from the origin AND able to reach it again => the accounts link back.
    n.loopsBack = n.id !== origin && o !== undefined && i !== undefined;
  }
  for (const f of flows.values()) {
    f.loop = !f.self && down.dist.has(f.source) && up.dist.has(f.target);
  }
  if (originNode && [...flows.values()].some((f) => f.loop))
    originNode.loopsBack = true;
  if (chrono.timeLoop)
    for (const t of chrono.timeLoop.txs) {
      const f = flows.get(`${t.source}>${t.target}`);
      if (f) f.timeLoop = true;
    }

  // Shortest link-wise round trip origin -> ... -> origin (ignores time; see chrono.timeLoop for that).
  let loopPath = null;
  for (const u of inn.get(origin) || []) {
    if (!down.dist.has(u)) continue;
    if (!loopPath || down.dist.get(u) + 1 < loopPath.length - 1) {
      const back = [];
      for (let x = u; x !== origin; x = down.parent.get(x)) back.push(x);
      loopPath = [origin, ...back.reverse(), origin];
    }
  }

  const times = txs.map((t) => t.time).filter(Number.isFinite);
  return {
    origin,
    focus,
    nodes,
    flows,
    txs,
    currencies,
    banks: new Set([...nodes.values()].flatMap((n) => [...n.banks])),
    loopPath,
    chrono,
    out,
    inn,
    downParent: down.parent,
    upParent: up.parent,
    span: times.length
      ? { from: Math.min(...times), to: Math.max(...times) }
      : null,
    truncated: !!data.truncated,
    totalTransactions: data.totalTransactions || txs.length,
  };
}

/** Accounts on the shortest path between the origin and `id` (in the direction money moves). */
export function pathToOrigin(model, id) {
  if (id === model.origin) return [model.origin];
  const walk = (parent, from) => {
    if (!parent.has(from)) return null;
    const p = [from];
    for (let x = from; x !== model.origin; ) {
      x = parent.get(x);
      if (x === undefined) return null;
      p.push(x);
    }
    return p;
  };
  const fwd = walk(model.downParent, id); // id <- ... <- origin
  if (fwd) return fwd.reverse();
  return walk(model.upParent, id); // id -> ... -> origin
}

export const COL_W = 300;

/**
 * Lane layout: one column per hop. Rules that keep it readable:
 *  - round-trip accounts sit above the middle row, so the line that closes the loop does not run through the origin
 *  - in outer lanes, accounts line up with the accounts that connect them to the previous lane (fewer crossings)
 */
export function layout(model) {
  const cols = new Map();
  for (const n of model.nodes.values()) {
    if (!cols.has(n.col)) cols.set(n.col, []);
    cols.get(n.col).push(n);
  }
  const longest = Math.max(...[...cols.values()].map((l) => l.length));
  const ROW_H = longest <= 8 ? 100 : 72;
  const pos = new Map();
  const put = (n, y) => pos.set(n.id, { x: n.col * COL_W, y });
  const byRisk = (a, b) =>
    b.maxRisk - a.maxRisk ||
    Number(b.inTime) - Number(a.inTime) ||
    b.sentUsd + b.recvUsd - (a.sentUsd + a.recvUsd) ||
    (a.id < b.id ? -1 : 1);
  const centreOut = (i) => (i === 0 ? 0 : i % 2 === 1 ? (i + 1) / 2 : -i / 2); // 0, +1, -1, +2, -2 ...

  for (const n of cols.get(0) || []) put(n, 0);

  const nearerNeighbours = (n, lane) => {
    const res = [];
    for (const f of model.flows.values()) {
      if (f.self) continue;
      const other =
        f.source === n.id ? f.target : f.target === n.id ? f.source : null;
      if (other && pos.has(other) && model.nodes.get(other).col === lane)
        res.push(other);
    }
    return res;
  };

  for (const sign of [1, -1]) {
    for (let k = 1; cols.has(sign * k); k++) {
      const list = cols.get(sign * k);
      if (k === 1) {
        const loops = list.filter((n) => n.loopsBack).sort(byRisk);
        const rest = list.filter((n) => !n.loopsBack).sort(byRisk);
        const used = new Set();
        loops.forEach((n, i) => {
          put(n, -(i + 1) * ROW_H);
          used.add(-(i + 1));
        });
        let i = 0;
        for (const n of rest) {
          let row = centreOut(i++);
          while (used.has(row)) row = centreOut(i++);
          put(n, row * ROW_H);
        }
      } else {
        const want = new Map(
          list.map((n) => {
            const nb = nearerNeighbours(n, sign * (k - 1));
            return [
              n.id,
              nb.length
                ? nb.reduce((t, id) => t + pos.get(id).y, 0) / nb.length
                : 0,
            ];
          }),
        );
        list.sort((a, b) => want.get(a.id) - want.get(b.id) || byRisk(a, b));
        let last = -Infinity;
        const ys = list.map(
          (n) => (last = Math.max(want.get(n.id), last + ROW_H)),
        );
        const shift =
          list.reduce((t, n) => t + want.get(n.id), 0) / list.length -
          ys.reduce((t, y) => t + y, 0) / ys.length;
        list.forEach((n, i) => put(n, ys[i] + shift));
      }
    }
  }
  for (const n of model.nodes.values()) if (!pos.has(n.id)) put(n, 0);
  return { pos };
}

/** Lane headings (drawn as an overlay by the page so they stay readable at any zoom). */
export function lanes(model) {
  const cols = [...new Set([...model.nodes.values()].map((n) => n.col))].sort(
    (a, b) => a - b,
  );
  return cols.map((col) => ({
    col,
    label:
      col === 0
        ? "Origin account"
        : col < 0
          ? `Money in, ${plural(-col, "hop")} back`
          : `Money out, ${plural(col, "hop")} on`,
  }));
}

/** Edge label: native amount when the flow uses one currency, USD estimate when it mixes several. */
export function flowLabel(f) {
  const cs = Object.keys(f.byCur);
  const amt =
    cs.length === 1
      ? `${fmtAmt(f.byCur[cs[0]])} ${curCode(cs[0])}`
      : fmtUsd(f.totalUsd);
  return f.count > 1 ? `×${f.count}  ${amt}` : amt;
}

/** Model -> Cytoscape elements (nodes with positions, one edge per flow). Sizes use USD values. */
export function toElements(model) {
  const { pos } = layout(model);
  const timed = model.chrono.available;
  const money = [...model.nodes.values()].map((n) => n.sentUsd + n.recvUsd);
  const lg = (v) => Math.log10(v + 1);
  const mMax = Math.max(...money.map(lg), 1),
    mMin = Math.min(...money.map(lg), 0);
  const norm = (v, lo, hi) => (hi - lo < 1e-9 ? 0.5 : (lg(v) - lo) / (hi - lo));

  const els = [];
  for (const n of model.nodes.values()) {
    const isOrigin = n.id === model.origin;
    const size = Math.round(30 + 26 * norm(n.sentUsd + n.recvUsd, mMin, mMax));
    els.push({
      group: "nodes",
      position: pos.get(n.id),
      data: {
        id: n.id,
        label: n.id,
        level: n.level,
        size: isOrigin ? Math.max(size, 54) : size,
        origin: isOrigin,
        loop: n.loopsBack,
        flagged: n.flagged > 0,
        stale: timed && !n.inTime,
      },
    });
  }

  const totals = [...model.flows.values()].map((f) => f.totalUsd);
  const eMax = Math.max(...totals.map(lg), 1),
    eMin = Math.min(...totals.map(lg), 0);
  for (const f of model.flows.values()) {
    els.push({
      group: "edges",
      data: {
        id: f.id,
        source: f.source,
        target: f.target,
        level: f.level,
        flagged: f.flagged > 0,
        loop: f.loop,
        timeLoop: f.timeLoop,
        self: f.self,
        focus: f.focus,
        stale: timed && !f.inTime,
        width: +(1.6 + 5.4 * norm(f.totalUsd, eMin, eMax)).toFixed(2),
        label: flowLabel(f),
      },
    });
  }
  return els;
}

/**
 * Plain-language findings, each tied to the nodes/flows that prove it so the page can highlight them.
 * Only claims what the data in the graph shows; wording says "can" where it is an interpretation.
 */
export function detectPatterns(model) {
  const { origin, flows, nodes, chrono, focus } = model;
  const list = [];
  const flowIdsOf = (pred) => [...flows.values()].filter(pred).map((f) => f.id);
  const fkey = (t) => `${t.source}>${t.target}`;
  const money = (amt, cur) => `${fmtAmt(amt)} ${curCode(cur)}`.trim();
  const focusTx = chrono.focusTx;

  // 1. What the receiver did with the money right after (the most telling evidence for one transaction)
  if (focusTx && focusTx.source !== focusTx.target) {
    const r = focusTx.target;
    const next = model.txs
      .filter(
        (t) =>
          t.source === r &&
          t !== focusTx &&
          Number.isFinite(t.time) &&
          t.time >= focusTx.time &&
          t.time - focusTx.time <= 72 * 3.6e6,
      )
      .sort((a, b) => a.time - b.time);
    const movedUsd = next.reduce((s, t) => s + t.usd, 0);
    if (next.length && focusTx.usd > 0 && movedUsd >= 0.5 * focusTx.usd) {
      const share = Math.min(pctOf(movedUsd, focusTx.usd), 999);
      const first = next[0];
      const toSelf = next.every((t) => t.source === t.target);
      const conv = next.filter((t) => t.convert);
      const convText = conv.length
        ? ` and converted it to ${[...new Set(conv.map((t) => t.receivingCurrency))].join(", ")}`
        : "";
      list.push({
        id: "relay",
        tone: first.time - focusTx.time <= 24 * 3.6e6 ? "danger" : "warn",
        title: `Receiver moved ${share}% of it on within ${fmtDuration(next[next.length - 1].time - focusTx.time)}`,
        detail: `${shortId(r)} received ${money(focusTx.amount, focusTx.currency)} and ${toSelf ? "re-booked it to its own account" : `sent it on in ${plural(next.length, "transfer")}`}${convText}, starting ${fmtDuration(first.time - focusTx.time)} later. Money that leaves almost as soon as it arrives is the typical behaviour of a mule or pass-through account.`,
        nodes: [focusTx.source, r, ...next.map((t) => t.target)],
        flows: [fkey(focusTx), ...next.map(fkey)],
      });
    }
  }

  // 2. Money that comes back to where it started
  if (chrono.timeLoop) {
    const L = chrono.timeLoop;
    list.push({
      id: "roundtrip",
      tone: "danger",
      title: `Money returns to the origin in ${plural(L.txs.length, "transfer")}, in time order`,
      detail: `${L.accounts.map(shortId).join(" → ")}, back within ${fmtDuration(L.took)}. Each transfer happens after the previous one, so the same funds can really have gone round. Round trips hide the source of funds — a classic layering step.`,
      nodes: L.accounts,
      flows: L.txs.map(fkey),
    });
  } else if (model.loopPath) {
    const ids = model.loopPath;
    list.push({
      id: "roundtrip",
      tone: chrono.available ? "info" : "danger",
      title: `Accounts link back to the origin in ${plural(ids.length - 1, "transfer")}`,
      detail: `${ids.map(shortId).join(" → ")}.${chrono.available ? " The transfers are not in time order, so this is a relationship between the accounts rather than proof that the same money went round." : " Round trips make the source of funds harder to follow, which is a classic layering step."}`,
      nodes: ids,
      flows: ids
        .slice(0, -1)
        .map((a, i) => `${a}>${ids[i + 1]}`)
        .filter((k) => flows.has(k)),
    });
  }

  // 3. Currency conversion and mixing
  const conv = model.txs.filter((t) => t.convert);
  if (conv.length || model.currencies.size > 1) {
    const pairs = [
      ...new Set(
        conv.map((t) => `${curCode(t.currency)}→${curCode(t.receivingCurrency)}`),
      ),
    ];
    list.push({
      id: "fx",
      tone: conv.some((t) => t.dir === "after" || t.dir === "focus")
        ? "warn"
        : "info",
      title: conv.length
        ? `Currency is converted in ${plural(conv.length, "transfer")}`
        : `The trail mixes ${model.currencies.size} currencies`,
      detail: `${conv.length ? `${pairs.slice(0, 4).join(", ")}. ` : ""}Money in this trail moves in ${[...model.currencies].map(curCode).join(", ")}. Switching currencies breaks the paper trail across systems. Sizes on the graph use USD values (dataset exchange rates) so they can be compared.`,
      nodes: [...new Set(conv.flatMap((t) => [t.source, t.target]))],
      flows: [...new Set(conv.map(fkey))],
    });
  }

  // 4. Exactly the same amount sent repeatedly on one link
  const repeats = [];
  for (const f of flows.values()) {
    const seen = {};
    for (const t of f.txs) {
      const k = `${Number(t.amount).toFixed(2)}|${t.currency}`;
      seen[k] = (seen[k] || 0) + 1;
    }
    const [k, n] = Object.entries(seen).sort((a, b) => b[1] - a[1])[0] || [];
    if (n >= 2) repeats.push({ f, n, amt: Number(k.split("|")[0]), cur: k.split("|")[1] });
  }
  if (repeats.length) {
    repeats.sort((a, b) => b.n - a.n);
    const top = repeats[0];
    list.push({
      id: "repeat",
      tone: repeats.some((r) => r.n >= 3) ? "warn" : "info",
      title: `The exact same amount is repeated on ${plural(repeats.length, "link")}`,
      detail: `For example ${shortId(top.f.source)} → ${top.f.self ? "itself" : shortId(top.f.target)}: ${money(top.amt, top.cur)} ×${top.n}. Identical repeated amounts suggest scheduled or structured payments; the model counts this as a risk signal ("repeated identical amount").`,
      nodes: [...new Set(repeats.flatMap((r) => [r.f.source, r.f.target]))],
      flows: repeats.map((r) => r.f.id),
    });
  }

  // 5. Paying yourself (Reinvestment self-transfers are routine in this data, so they are left out)
  const selfTx = model.txs.filter(
    (t) => t.source === t.target && t.format !== "Reinvestment",
  );
  if (selfTx.length) {
    const accs = [...new Set(selfTx.map((t) => t.source))];
    const usd = selfTx.reduce((s, t) => s + t.usd, 0);
    list.push({
      id: "self",
      tone: accs.includes(origin) ? "warn" : "info",
      title:
        accs.length === 1
          ? `${shortId(accs[0])} paid itself ${plural(selfTx.length, "time")}`
          : `${plural(accs.length, "account")} paid themselves ${plural(selfTx.length, "time")}`,
      detail: `${fmtUsd(usd)} moved between an account and itself${selfTx.some((t) => t.convert) ? ", partly as currency conversions" : ""}. This creates activity without sending money to anyone else (routine "Reinvestment" self-transfers are not counted).`,
      nodes: accs,
      flows: [...new Set(selfTx.map(fkey))],
    });
  }

  // 6. Spreading out / gathering in, around the origin and at any hub
  const recvs = [...(model.out.get(origin) || [])];
  if (recvs.length >= 3)
    list.push({
      id: "fanout",
      tone: "warn",
      title: `Origin sends money to ${recvs.length} different accounts`,
      detail:
        "Splitting a sum across many recipients can keep each payment small and less noticeable.",
      nodes: [origin, ...recvs],
      flows: recvs.map((r) => `${origin}>${r}`),
    });
  const sends = [...(model.inn.get(origin) || [])];
  if (sends.length >= 3)
    list.push({
      id: "fanin",
      tone: "warn",
      title: `Origin receives money from ${sends.length} different accounts`,
      detail:
        "Many accounts paying into one can mean funds are being collected before they are moved on.",
      nodes: [origin, ...sends],
      flows: sends.map((s) => `${s}>${origin}`),
    });
  const hubs = [...nodes.values()]
    .filter((n) => n.id !== origin)
    .map((n) => ({
      n,
      deg: (model.out.get(n.id)?.size || 0) + (model.inn.get(n.id)?.size || 0),
    }))
    .filter((h) => h.deg >= 4)
    .sort((a, b) => b.deg - a.deg);
  if (hubs.length) {
    const h = hubs[0].n;
    list.push({
      id: "hub",
      tone: "info",
      title: `${shortId(h.id)} is a hub with ${hubs[0].deg} counterparties`,
      detail:
        "Hubs connect many accounts in the trail; check whether this is a known business (e.g. a payment processor) or a collection point.",
      nodes: [h.id, ...(model.out.get(h.id) || []), ...(model.inn.get(h.id) || [])],
      flows: flowIdsOf((f) => !f.self && (f.source === h.id || f.target === h.id)),
    });
  }

  // 7. Relaying money (USD values, so it also works across currencies)
  let inUsd = 0,
    outUsd = 0;
  for (const f of flows.values()) {
    if (f.self) continue;
    if (f.target === origin) inUsd += f.totalUsd;
    if (f.source === origin) outUsd += f.totalUsd;
  }
  if (
    inUsd > 0 &&
    outUsd > 0 &&
    Math.min(inUsd, outUsd) / Math.max(inUsd, outUsd) >= 0.8
  )
    list.push({
      id: "passthru",
      tone: "warn",
      title: "Origin passes on most of what it receives",
      detail: `${fmtUsd(inUsd)} came in and ${fmtUsd(outUsd)} went out. Accounts that mainly relay money are typical of mule accounts.`,
      nodes: [origin],
      flows: flowIdsOf(
        (f) => !f.self && (f.source === origin || f.target === origin),
      ),
    });

  // 8. Fast activity around the origin
  const times = model.txs
    .filter((t) => t.source === origin || t.target === origin)
    .map((t) => t.time)
    .filter(Number.isFinite);
  if (times.length >= 5) {
    const hours = (Math.max(...times) - Math.min(...times)) / 3.6e6;
    if (hours <= 24)
      list.push({
        id: "burst",
        tone: "info",
        title: `${times.length} transactions in ${hours < 1 ? "under an hour" : `${Math.ceil(hours)} hours`}`,
        detail:
          "The model tracks how many payments an account makes in the last hour and day, so bursts raise the score.",
        nodes: [origin],
        flows: flowIdsOf((f) => f.source === origin || f.target === origin),
      });
  }

  // 9. Several banks (counted on the transfers that can carry this money, when time order is known)
  const bankTx = model.txs.filter((t) => !chrono.available || t.dir);
  const banks = new Set(bankTx.flatMap((t) => [t.fromBank, t.toBank]).filter(Boolean));
  if (banks.size >= 3)
    list.push({
      id: "banks",
      tone: "info",
      title: `Money passes through ${banks.size} banks`,
      detail:
        "Each extra bank is another institution that only sees part of the chain, which makes the whole trail harder to reconstruct.",
      nodes: [...new Set(bankTx.flatMap((t) => [t.source, t.target]))],
      flows: [...new Set(bankTx.filter((t) => t.fromBank !== t.toBank).map(fkey))],
    });

  // 10. Bitcoin
  const btc = flowIdsOf((f) => f.formats.has("Bitcoin"));
  if (btc.length)
    list.push({
      id: "btc",
      tone: "warn",
      title: "Includes Bitcoin payments",
      detail:
        "Crypto payments are harder to tie to a person. The engine gives high-risk Bitcoin transfers their own category.",
      nodes: [],
      flows: btc,
    });

  // 11. Other risky accounts in the trail (risk from transfers OTHER than the one being investigated)
  const riskyIds = new Set();
  for (const t of model.txs) {
    if (t === focusTx || !(t.riskLevel === "Critical" || t.riskLevel === "High")) continue;
    for (const a of [t.source, t.target]) if (a !== origin) riskyIds.add(a);
  }
  const risky = [...riskyIds].map((id) => nodes.get(id)).filter(Boolean);
  if (risky.length)
    list.push({
      id: "neighbours",
      tone: "warn",
      title: `${plural(risky.length, "other account")} in this trail ${risky.length === 1 ? "has" : "have"} high-risk transfers of ${risky.length === 1 ? "its" : "their"} own`,
      detail:
        "Besides the transaction being investigated, these accounts were involved in other High/Critical transfers. Risk tends to cluster, so they are worth checking too.",
      nodes: risky.map((n) => n.id),
      flows: [
        ...new Set(
          model.txs
            .filter((t) => t !== focusTx && (t.riskLevel === "Critical" || t.riskLevel === "High"))
            .map(fkey),
        ),
      ],
    });

  // 12. How much of the drawing is actually connected in time to this transaction
  if (chrono.available && focus) {
    const stale = model.txs.filter((t) => !t.dir).length;
    if (stale > 0)
      list.push({
        id: "timeorder",
        tone: "info",
        title: `${plural(stale, "transfer")} ${stale === 1 ? "is" : "are"} not on this money's path`,
        detail: `They involve the same accounts, but their timing means they cannot carry this transaction's money: they happened before it, after it had already left, or are the origin's other payments. "Money path" view hides them; "All links" shows them faded.`,
        nodes: [],
        flows: flowIdsOf((f) => !f.inTime),
      });
  }

  const order = { danger: 0, warn: 1, info: 2 };
  return list.sort((a, b) => order[a.tone] - order[b.tone]);
}

/**
 * The money's path told as numbered steps in time order: what funded the origin just before,
 * the investigated transfer, and what happened to the money afterwards. Each step can be clicked.
 */
export function moneyStory(model, limit = 8) {
  const { chrono, origin } = model;
  if (!chrono.available || !chrono.focusTx) return [];
  const ft = chrono.focusTime;
  const steps = model.txs
    .filter((t) => t.dir && Number.isFinite(t.time))
    .sort((a, b) => a.time - b.time || (a.dir === "focus" ? 1 : -1));
  // keep the investigated transfer plus the nearest steps around it
  const fi = steps.findIndex((t) => t.dir === "focus");
  const before = steps.slice(0, fi).slice(-Math.floor((limit - 1) / 2));
  const after = steps.slice(fi + 1).slice(0, limit - 1 - before.length);
  const amt = (a, c) => `${fmtAmt(a)} ${curCode(c)}`.trim();
  return [...before, steps[fi], ...after].map((t) => {
    const self = t.source === t.target;
    const recv =
      t.convert && t.amountReceived != null
        ? ` (arrives as ${amt(t.amountReceived, t.receivingCurrency)})`
        : "";
    let text;
    if (self)
      text = t.convert
        ? `${shortId(t.source)} converts ${amt(t.amount, t.currency)} into ${curCode(t.receivingCurrency)}${recv} on its own account`
        : `${shortId(t.source)} moves ${amt(t.amount, t.currency)} to itself`;
    else
      text = `${shortId(t.source)}${t.source === origin ? " (origin)" : ""} sends ${amt(t.amount, t.currency)} to ${shortId(t.target)}${recv}`;
    return {
      id: t.id,
      flow: `${t.source}>${t.target}`,
      dir: t.dir,
      when:
        t.dir === "focus"
          ? fmtTime(t.time)
          : Math.abs(t.time - ft) < 60000
            ? "same minute"
            : `${fmtDuration(t.time - ft)} ${t.time >= ft ? "later" : "earlier"}`,
      text,
      detail: [t.format, `${t.riskLevel || "Low"} ${Math.round(t.riskScore || 0)}/100`]
        .filter(Boolean)
        .join(" · "),
      level: t.riskLevel || "Low",
    };
  });
}

/** Everything touching an account or a flow, for hover/selection highlighting. */
export function neighbourhood(model, sel) {
  if (!sel) return null;
  const nodeIds = new Set(),
    flowIds = new Set();
  if (sel.kind === "flow") {
    const f = model.flows.get(sel.id);
    if (f) {
      flowIds.add(f.id);
      nodeIds.add(f.source);
      nodeIds.add(f.target);
    }
  } else {
    nodeIds.add(sel.id);
    for (const f of model.flows.values()) {
      if (f.source === sel.id || f.target === sel.id) {
        flowIds.add(f.id);
        nodeIds.add(f.source);
        nodeIds.add(f.target);
      }
    }
    // also light up the route that connects it to the origin
    const path = pathToOrigin(model, sel.id) || [];
    path.forEach((id, i) => {
      nodeIds.add(id);
      if (i) {
        const k = `${path[i - 1]}>${id}`;
        if (model.flows.has(k)) flowIds.add(k);
      }
    });
  }
  return { nodes: [...nodeIds], flows: [...flowIds] };
}

/** Rows for the trail CSV export. */
export function trailRows(model) {
  return [...model.txs]
    .sort((a, b) => (a.time || 0) - (b.time || 0))
    .map((t) => ({
      transactionId: t.id,
      timestamp: Number.isFinite(t.time) ? new Date(t.time).toISOString() : "",
      fromAccount: t.source,
      fromBank: t.fromBank || "",
      toAccount: t.target,
      toBank: t.toBank || "",
      amountPaid: t.amount,
      paymentCurrency: t.currency || "",
      amountReceived: t.amountReceived ?? "",
      receivingCurrency: t.receivingCurrency || "",
      usdEstimate: Math.round(t.usd * 100) / 100,
      paymentFormat: t.format || "",
      riskScore: t.riskScore,
      riskLevel: t.riskLevel,
      fraudCategory: t.fraudCategory || "",
      hop: t.hop,
      timeOrder: t.dir || "unrelated",
    }));
}

// Plain-language names for the model's engineered features (ai-engine/features.py).
const SHAP_LABELS = {
  Log_Amount_Paid: "Size of the amount sent",
  Log_Amount_Recv: "Size of the amount received",
  Log_Amount_Ratio: "Gap between amount sent and received",
  Is_Round_Amount: "Amount is a round number",
  Hour: "Hour of the day",
  DayOfWeek: "Day of the week",
  Is_Night: "Sent at night (10pm to 5am)",
  Is_Self_Transfer: "Sender and receiver are the same account",
  Is_Cross_Bank: "Money moves between banks",
  Is_Cross_Currency: "Currency changes on the way",
  Payment_Format_enc: "Payment method",
  Payment_Currency_enc: "Currency paid",
  Receiving_Currency_enc: "Currency received",
  S_out_n: "How many payments the sender made before",
  S_amt_vs_avg: "Amount compared with the sender's usual",
  S_dt_prev: "Time since the sender's last payment",
  Pair_n: "Earlier payments between this same pair",
  S_uniq_recv: "Different accounts the sender has paid",
  S_new_recv_rate: "How often the sender pays new accounts",
  S_same_hour: "Sender's other payments this hour",
  S_same_day: "Sender's other payments today",
  S_same_amt: "Sender repeating the same amount",
  R_in_n: "How many payments the receiver got before",
  R_dt_prev: "Time since the receiver's last payment",
  R_uniq_send: "Different accounts that paid the receiver",
  R_same_hour: "Receiver's other payments this hour",
  R_same_day: "Receiver's other payments today",
  R_amt_vs_avg: "Amount compared with the receiver's usual",
  S_prior_in_n: "Payments the sender received earlier",
  S_prior_in_amt: "Money the sender received earlier",
  S_passthru: "Sender passes on more than it received",
  R_prior_out_n: "Payments the receiver sent earlier",
  R_prior_out_amt: "Money the receiver sent earlier",
  R_prior_in_amt: "Money the receiver received earlier",
  R_out_in_ratio: "Receiver passes on what it receives",
};
export function shapLabel(key) {
  if (SHAP_LABELS[key]) return SHAP_LABELS[key];
  const s = key
    .replace(/_enc$/, "")
    .replace(/^Log_/, "")
    .replace(/_/g, " ")
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}
