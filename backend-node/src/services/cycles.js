/**
 * Money that travels in a circle: A → B → C → … → A.
 *
 * findCycles(edges, options) → { hits: [edge index], cycles, truncated }
 *   edges: [{ from, to, t (ms), usd (number | null) }]
 *
 * A circle counts only when it could really be the same money going round:
 *   • the payments follow each other in time, all within `windowMs` of the first one;
 *   • every payment is about as large as the one before it (± `tolerance`, compared in USD because launderers switch
 *     currency on the way; a currency without a known rate is not compared);
 *   • no account appears twice, and at least 3 and at most `maxAccounts` accounts take part
 *     (two accounts, A → B → A, are the ROUND_TRIP rule).
 */
const MAX_STEPS_PER_START = 20000; // busy accounts: stop looking from one payment after this many steps

function findCycles(edges, { windowMs, maxAccounts, tolerance, maxSteps = MAX_STEPS_PER_START }) {
  // accounts → 0..n-1
  const ids = new Map();
  const idOf = (a) => {
    let i = ids.get(a);
    if (i === undefined) ids.set(a, (i = ids.size));
    return i;
  };
  const m = edges.length;
  const from = new Int32Array(m);
  const to = new Int32Array(m);
  for (let i = 0; i < m; i++) {
    from[i] = idOf(edges[i].from);
    to[i] = idOf(edges[i].to);
  }
  const comp = components(ids.size, from, to);

  // outgoing payments of every account, in time order; payments that cannot be part of any circle are left out
  const kept = [];
  for (let i = 0; i < m; i++) if (from[i] !== to[i] && comp[from[i]] === comp[to[i]]) kept.push(i);
  kept.sort((a, b) => edges[a].t - edges[b].t || a - b);
  const out = new Map();
  for (const i of kept) {
    const list = out.get(from[i]);
    if (list) list.push(i);
    else out.set(from[i], [i]);
  }
  const firstAt = (list, t) => {
    let lo = 0;
    let hi = list.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (edges[list[mid]].t < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const similar = (a, b) => a == null || b == null || (b >= a * (1 - tolerance) && b <= a * (1 + tolerance));

  const hit = new Uint8Array(m);
  let cycles = 0;
  let truncated = 0;
  const onPath = new Uint8Array(ids.size);
  const path = [];
  for (const s of kept) {
    const home = from[s];
    const end = edges[s].t + windowMs;
    let steps = 0;
    const walk = (e) => {
      const at = to[e];
      path.push(e);
      onPath[at] = 1;
      const list = out.get(at);
      if (list) {
        for (let k = firstAt(list, edges[e].t); k < list.length; k++) {
          const n = list[k];
          if (edges[n].t > end) break;
          if (++steps > maxSteps) break;
          if (!similar(edges[e].usd, edges[n].usd)) continue;
          if (to[n] === home) {
            if (path.length >= 2) {
              cycles++;
              for (const p of path) hit[p] = 1;
              hit[n] = 1;
            }
          } else if (!onPath[to[n]] && path.length + 1 < maxAccounts) walk(n);
        }
      }
      onPath[at] = 0;
      path.pop();
    };
    onPath[home] = 1;
    walk(s);
    onPath[home] = 0;
    if (steps > maxSteps) truncated++;
  }
  const hits = [];
  for (let i = 0; i < m; i++) if (hit[i]) hits.push(i);
  return { hits, cycles, truncated };
}

/** Strongly connected component of every account (iterative Tarjan): only payments inside one can close a circle. */
function components(n, from, to) {
  const head = new Int32Array(n).fill(-1);
  const next = new Int32Array(from.length);
  for (let i = 0; i < from.length; i++) {
    next[i] = head[from[i]];
    head[from[i]] = i;
  }
  const index = new Int32Array(n).fill(-1);
  const low = new Int32Array(n);
  const comp = new Int32Array(n).fill(-1);
  const cursor = Int32Array.from(head);
  const stack = [];
  const calls = [];
  let counter = 0;
  let comps = 0;
  for (let root = 0; root < n; root++) {
    if (index[root] !== -1) continue;
    calls.push(root);
    while (calls.length) {
      const v = calls[calls.length - 1];
      if (index[v] === -1) {
        index[v] = low[v] = counter++;
        stack.push(v);
      }
      let deeper = false;
      while (cursor[v] !== -1) {
        const w = to[cursor[v]];
        cursor[v] = next[cursor[v]];
        if (index[w] === -1) {
          calls.push(w);
          deeper = true;
          break;
        }
        if (comp[w] === -1) low[v] = Math.min(low[v], index[w]);
      }
      if (deeper) continue;
      calls.pop();
      if (low[v] === index[v]) {
        let w;
        do {
          w = stack.pop();
          comp[w] = comps;
        } while (w !== v);
        comps++;
      }
      if (calls.length) {
        const p = calls[calls.length - 1];
        low[p] = Math.min(low[p], low[v]);
      }
    }
  }
  return comp;
}

module.exports = { findCycles };
